// Regression test for issue #1643 - WAL file not checkpointed or removed after DbGate closes the connection.
//
// A child process notices that the API (web server / Electron main process) died only when the next ping
// fails. It used to call process.exit(1) right away, so the database connection was never closed and
// SQLite left its committed changes in the -wal file. It must exit through gracefulExit(1) instead.

let exitSpy;
let originalSend;
let hadSend;
let connectedDescriptor;

function setConnected(value) {
  Object.defineProperty(process, 'connected', { value, configurable: true, writable: true, enumerable: true });
}

// lets pending promise callbacks run while fake timers are installed
async function flush(ms = 0) {
  await jest.advanceTimersByTimeAsync(ms);
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

// modules are reset before each test, so the checker and the shutdown helper share fresh state
function loadModules() {
  return {
    gracefulChildShutdown: require('./gracefulChildShutdown'),
    childProcessChecker: require('./childProcessChecker'),
  };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetModules();
  exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => {});
  hadSend = Object.prototype.hasOwnProperty.call(process, 'send');
  originalSend = process.send;
  connectedDescriptor = Object.getOwnPropertyDescriptor(process, 'connected');
  setConnected(true);
  // don't register real signal handlers in the Jest process
  for (const method of ['on', 'once', 'addListener', 'prependListener', 'prependOnceListener']) {
    const original = process[method];
    jest.spyOn(process, method).mockImplementation(function (event, handler) {
      if (['SIGTERM', 'SIGINT', 'disconnect'].includes(event)) return process;
      return original.call(process, event, handler);
    });
  }
});

afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
  if (hadSend) process.send = originalSend;
  else delete process.send;
  if (connectedDescriptor) Object.defineProperty(process, 'connected', connectedDescriptor);
  else delete process.connected;
});

describe('childProcessChecker', () => {
  test('keeps running while the parent answers', async () => {
    const { gracefulChildShutdown, childProcessChecker } = loadModules();
    const closeFn = jest.fn(async () => {});
    gracefulChildShutdown.setupGracefulShutdown(closeFn);
    process.send = jest.fn(() => true);

    childProcessChecker();
    await flush(3500);

    expect(process.send).toHaveBeenCalledWith(expect.objectContaining({ msgtype: 'ping' }));
    expect(closeFn).not.toHaveBeenCalled();
    expect(exitSpy).not.toHaveBeenCalled();
  });

  // AC 6
  test('a failing process.send closes the connection and exits with code 1', async () => {
    const { gracefulChildShutdown, childProcessChecker } = loadModules();
    const closeFn = jest.fn(async () => {});
    gracefulChildShutdown.setupGracefulShutdown(closeFn);
    process.send = jest.fn(() => {
      const err = new Error('Channel closed');
      // @ts-ignore
      err.code = 'ERR_IPC_CHANNEL_CLOSED';
      throw err;
    });

    childProcessChecker();
    await flush(1000);
    await flush(100);

    expect(closeFn).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalled();
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(closeFn.mock.invocationCallOrder[0]).toBeLessThan(exitSpy.mock.invocationCallOrder[0]);

    // further failing pings while shutting down do not close the connection again
    await flush(3000);
    expect(closeFn).toHaveBeenCalledTimes(1);
  });

  test('a disconnected IPC channel at ping time closes the connection and exits with code 1 without sending', async () => {
    const { gracefulChildShutdown, childProcessChecker } = loadModules();
    const closeFn = jest.fn(async () => {});
    gracefulChildShutdown.setupGracefulShutdown(closeFn);
    process.send = jest.fn(() => true);
    setConnected(false);

    childProcessChecker();
    await flush(1000);
    await flush(100);

    expect(process.send).not.toHaveBeenCalled();
    expect(closeFn).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(closeFn.mock.invocationCallOrder[0]).toBeLessThan(exitSpy.mock.invocationCallOrder[0]);
  });

  test('does not ping the parent once shutdown has started', async () => {
    const { gracefulChildShutdown, childProcessChecker } = loadModules();
    const closeFn = jest.fn(() => new Promise(() => {})); // closing takes a while
    gracefulChildShutdown.setupGracefulShutdown(closeFn, { timeoutMs: 60000 });
    process.send = jest.fn(() => true);

    gracefulChildShutdown.gracefulExit(0);
    childProcessChecker();
    await flush(3500);

    expect(process.send).not.toHaveBeenCalled();
    expect(closeFn).toHaveBeenCalledTimes(1);
  });
});
