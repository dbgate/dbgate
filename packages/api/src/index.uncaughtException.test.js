// Regression test for issue #1643 - WAL file not checkpointed or removed after DbGate closes the connection.
//
// When the API exits, a child process that still sends a message gets EPIPE, which is an uncaught exception.
// The handler in src/index.js called process.exit(1), so the child's database connection was never closed.
// In a child process (--start-process) it must exit through gracefulExit(1), which closes the connection first.
// The API process itself (no --start-process) first asks its children to close (closeAllChildProcesses), at most
// ~4.5 s, as they would otherwise be killed with it (Windows job object, Docker PID 1).

jest.mock('./utility/envFileSecrets', () => ({
  resolveEnvFileSecrets: () => ({ errors: [], loaded: [], skipped: [] }),
}));
jest.mock('./shell/index', () => ({}));
jest.mock('./proc', () => ({ fakeProcess: { start: jest.fn() } }));
jest.mock('./utility/closeChildProcess', () => {
  const closeChildProcess = jest.fn(async () => {});
  closeChildProcess.closeChildProcess = closeChildProcess;
  closeChildProcess.closeAllChildProcesses = jest.fn(async () => {});
  closeChildProcess.isParentShuttingDown = jest.fn(() => false);
  closeChildProcess.ensureParentNotShuttingDown = jest.fn();
  return closeChildProcess;
});

function deferred() {
  let resolve;
  const promise = new Promise(res => (resolve = res));
  return { promise, resolve };
}

let exitSpy;
let processHandlers;

// lets pending promise callbacks run while fake timers are installed
async function flush(ms = 0) {
  await jest.advanceTimersByTimeAsync(ms);
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

function loadIndex(startProcess) {
  jest.doMock('./utility/processArgs', () => ({
    ...jest.requireActual('./utility/processArgs'),
    startProcess,
    listenApi: false,
  }));
  require('./index');
  return {
    gracefulChildShutdown: require('./utility/gracefulChildShutdown'),
    proc: require('./proc'),
    closeAllChildProcesses: require('./utility/closeChildProcess').closeAllChildProcesses,
  };
}

function emitUncaughtException(err) {
  for (const handler of processHandlers.uncaughtException || []) handler(err);
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetModules();
  exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => {});
  processHandlers = {};
  // capture the handlers instead of registering them in the Jest process
  for (const method of ['on', 'once', 'addListener', 'prependListener', 'prependOnceListener']) {
    const original = process[method];
    jest.spyOn(process, method).mockImplementation(function (event, handler) {
      if (['uncaughtException', 'SIGTERM', 'SIGINT', 'disconnect'].includes(event)) {
        if (!processHandlers[event]) processHandlers[event] = [];
        processHandlers[event].push(handler);
        return process;
      }
      return original.call(process, event, handler);
    });
  }
});

afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
  jest.dontMock('./utility/processArgs');
  delete global.DBGATE_PACKAGES;
});

describe('uncaughtException handler of src/index.js', () => {
  test('in a child process closes the connection (gracefulExit) and exits with code 1', async () => {
    const { gracefulChildShutdown, proc } = loadIndex('fakeProcess');
    expect(proc.fakeProcess.start).toHaveBeenCalled();
    const closeFn = jest.fn(async () => {});
    gracefulChildShutdown.setupGracefulShutdown(closeFn);
    expect(processHandlers.uncaughtException?.length).toBeGreaterThan(0);

    emitUncaughtException(Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }));
    await flush(100);

    expect(closeFn).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(closeFn.mock.invocationCallOrder[0]).toBeLessThan(exitSpy.mock.invocationCallOrder[0]);
  });

  test('in the API process waits for closeAllChildProcesses, then exits with code 1', async () => {
    const { closeAllChildProcesses } = loadIndex(null);
    const childrenClosed = deferred();
    closeAllChildProcesses.mockImplementation(() => childrenClosed.promise);
    expect(processHandlers.uncaughtException?.length).toBeGreaterThan(0);

    emitUncaughtException(new Error('boom'));
    await flush(1000);
    expect(closeAllChildProcesses).toHaveBeenCalledTimes(1);
    expect(exitSpy).not.toHaveBeenCalled();

    childrenClosed.resolve();
    await flush();
    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(closeAllChildProcesses.mock.invocationCallOrder[0]).toBeLessThan(exitSpy.mock.invocationCallOrder[0]);
  });

  test('in the API process exits with code 1 after about 4.5 s when closing the children hangs', async () => {
    const { closeAllChildProcesses } = loadIndex(null);
    closeAllChildProcesses.mockImplementation(() => new Promise(() => {}));

    emitUncaughtException(new Error('boom'));
    // the children get 4 s to close before they are killed
    await flush(4000);
    expect(exitSpy).not.toHaveBeenCalled();

    await flush(1000);
    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  test('in the API process a second exception during the wait does not close the children again', async () => {
    const { closeAllChildProcesses } = loadIndex(null);
    const childrenClosed = deferred();
    closeAllChildProcesses.mockImplementation(() => childrenClosed.promise);

    emitUncaughtException(new Error('boom'));
    await flush(100);
    emitUncaughtException(new Error('another boom'));
    await flush(100);
    expect(closeAllChildProcesses).toHaveBeenCalledTimes(1);
    expect(exitSpy).not.toHaveBeenCalled();

    childrenClosed.resolve();
    await flush(6000);
    expect(closeAllChildProcesses).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(1);
  });
});
