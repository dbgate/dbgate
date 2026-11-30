// Regression tests for issue #1643 - WAL file not checkpointed or removed after DbGate closes the connection.
//
// Child processes holding a driver connection (databaseConnectionProcess, serverConnectionProcess,
// sessionProcess, ...) used to die without calling driver.close(dbhan) - on SIGTERM (subprocess.kill()),
// when the IPC channel to the API closed, or when the parent died. For SQLite in WAL mode the last close is
// what checkpoints the WAL into the main file, so committed data stayed only in "app.db-wal".
//
// utility/gracefulChildShutdown registers one process-wide close callback and makes every exit path run it
// (once, with a timeout) before process.exit.

const SHUTDOWN_EVENTS = ['SIGTERM', 'SIGINT', 'disconnect'];

let exitSpy;
let processHandlers;
let processListenerSpies;

// Captures handlers registered for the shutdown events instead of really registering them,
// so the Jest process itself is not affected. Other events are passed through.
function captureProcessHandlers() {
  processHandlers = {};
  processListenerSpies = [];
  for (const method of ['on', 'once', 'addListener', 'prependListener', 'prependOnceListener']) {
    const original = process[method];
    const spy = jest.spyOn(process, method).mockImplementation(function (event, handler) {
      if (SHUTDOWN_EVENTS.includes(event)) {
        if (!processHandlers[event]) processHandlers[event] = [];
        processHandlers[event].push(handler);
        return process;
      }
      return original.call(process, event, handler);
    });
    processListenerSpies.push(spy);
  }
}

function emitCaptured(event, ...args) {
  for (const handler of processHandlers[event] || []) {
    handler(...args);
  }
}

function loadModule({ logger } = {}) {
  let mod;
  jest.isolateModules(() => {
    if (logger) {
      jest.doMock('dbgate-tools', () => ({
        ...jest.requireActual('dbgate-tools'),
        getLogger: () => logger,
      }));
    }
    mod = require('./gracefulChildShutdown');
  });
  return mod;
}

function createLogger() {
  return {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    fatal: jest.fn(),
    trace: jest.fn(),
  };
}

// lets pending promise callbacks run while fake timers are installed
async function flush(ms = 0) {
  await jest.advanceTimersByTimeAsync(ms);
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetModules();
  exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => {});
  captureProcessHandlers();
});

afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
  jest.dontMock('dbgate-tools');
});

describe('gracefulExit', () => {
  // AC 1
  test('calls the registered close callback once and then process.exit with the given code', async () => {
    const { setupGracefulShutdown, gracefulExit } = loadModule();
    const closeFn = jest.fn(async () => {});
    setupGracefulShutdown(closeFn);

    const promise = gracefulExit(5);
    await flush();
    await promise;

    expect(closeFn).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(5);
    expect(closeFn.mock.invocationCallOrder[0]).toBeLessThan(exitSpy.mock.invocationCallOrder[0]);
  });

  test('waits for an async close callback before exiting', async () => {
    const { setupGracefulShutdown, gracefulExit } = loadModule();
    let resolveClose;
    const closeFn = jest.fn(() => new Promise(resolve => (resolveClose = resolve)));
    setupGracefulShutdown(closeFn);

    gracefulExit(0);
    await flush(100);
    expect(closeFn).toHaveBeenCalledTimes(1);
    expect(exitSpy).not.toHaveBeenCalled();

    resolveClose();
    await flush();
    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  test('works with a synchronous close callback (SQLite close returns a non-promise)', async () => {
    const { setupGracefulShutdown, gracefulExit } = loadModule();
    const closeFn = jest.fn(() => undefined);
    setupGracefulShutdown(closeFn);

    gracefulExit(0);
    await flush();

    expect(closeFn).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  test('without a registered close callback it just exits', async () => {
    const { gracefulExit } = loadModule();

    gracefulExit(1);
    await flush();

    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  // AC 2
  test('repeated and concurrent calls invoke the close callback and process.exit only once', async () => {
    const { setupGracefulShutdown, gracefulExit } = loadModule();
    let resolveClose;
    const closeFn = jest.fn(() => new Promise(resolve => (resolveClose = resolve)));
    setupGracefulShutdown(closeFn);

    const p1 = gracefulExit(0);
    const p2 = gracefulExit(0);
    await flush();
    const p3 = gracefulExit(1);
    resolveClose();
    await flush();
    await Promise.all([p1, p2, p3]);

    gracefulExit(0);
    await flush();

    expect(closeFn).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  // AC 2
  test('SIGTERM + disconnect + gracefulExit arriving together close the connection exactly once', async () => {
    const { setupGracefulShutdown, gracefulExit } = loadModule();
    let resolveClose;
    const closeFn = jest.fn(() => new Promise(resolve => (resolveClose = resolve)));
    setupGracefulShutdown(closeFn);

    gracefulExit(0); // e.g. the { msgtype: 'close' } IPC message
    emitCaptured('SIGTERM', 'SIGTERM');
    emitCaptured('disconnect');
    emitCaptured('SIGINT', 'SIGINT');
    await flush();
    resolveClose();
    await flush();
    emitCaptured('SIGTERM', 'SIGTERM');
    await flush();

    expect(closeFn).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledTimes(1);
  });

  // AC 3
  test('when the close callback rejects, the error is logged and process.exit is still called', async () => {
    const logger = createLogger();
    const { setupGracefulShutdown, gracefulExit } = loadModule({ logger });
    const closeFn = jest.fn(async () => {
      throw new Error('close failed');
    });
    setupGracefulShutdown(closeFn);

    const promise = gracefulExit(2);
    await flush();
    await expect(promise).resolves.toBeUndefined();

    expect(closeFn).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalled();
    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(2);
  });

  test('when the close callback throws synchronously, process.exit is still called', async () => {
    const { setupGracefulShutdown, gracefulExit } = loadModule({ logger: createLogger() });
    const closeFn = jest.fn(() => {
      throw new Error('close failed');
    });
    setupGracefulShutdown(closeFn);

    gracefulExit(0);
    await flush();

    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  // AC 4
  test('when the close callback does not settle, process.exit is called after 3000 ms', async () => {
    const { setupGracefulShutdown, gracefulExit } = loadModule({ logger: createLogger() });
    const closeFn = jest.fn(() => new Promise(() => {}));
    setupGracefulShutdown(closeFn);

    gracefulExit(0);
    await flush(2999);
    expect(closeFn).toHaveBeenCalledTimes(1);
    expect(exitSpy).not.toHaveBeenCalled();

    await flush(1);
    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  test('the timeout can be changed with the timeoutMs option', async () => {
    const { setupGracefulShutdown, gracefulExit } = loadModule({ logger: createLogger() });
    setupGracefulShutdown(() => new Promise(() => {}), { timeoutMs: 500 });

    gracefulExit(3);
    await flush(499);
    expect(exitSpy).not.toHaveBeenCalled();

    await flush(1);
    expect(exitSpy).toHaveBeenCalledWith(3);
  });
});

describe('setupGracefulShutdown', () => {
  // AC 5
  test('registers handlers for SIGTERM, SIGINT and disconnect', () => {
    const { setupGracefulShutdown } = loadModule();
    setupGracefulShutdown(() => {});

    for (const event of SHUTDOWN_EVENTS) {
      expect(processHandlers[event]).toBeDefined();
      expect(processHandlers[event].length).toBeGreaterThan(0);
    }
  });

  // AC 5
  test.each([
    ['SIGTERM', ['SIGTERM']],
    ['SIGINT', ['SIGINT']],
    ['disconnect', []],
  ])('%s closes the connection and exits with code 0', async (event, args) => {
    const { setupGracefulShutdown } = loadModule();
    const closeFn = jest.fn(async () => {});
    setupGracefulShutdown(closeFn);

    emitCaptured(event, ...args);
    await flush();

    expect(closeFn).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(0);
    expect(closeFn.mock.invocationCallOrder[0]).toBeLessThan(exitSpy.mock.invocationCallOrder[0]);
  });
});
