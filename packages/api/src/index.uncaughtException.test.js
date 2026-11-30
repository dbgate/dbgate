// Regression test for issue #1643 - WAL file not checkpointed or removed after DbGate closes the connection.
//
// When the API exits, a child process that still sends a message gets EPIPE, which is an uncaught exception.
// The handler in src/index.js called process.exit(1), so the child's database connection was never closed.
// In a child process (--start-process) it must exit through gracefulExit(1), which closes the connection first.
// The API process itself (no --start-process) keeps exiting right away.

jest.mock('./utility/envFileSecrets', () => ({
  resolveEnvFileSecrets: () => ({ errors: [], loaded: [], skipped: [] }),
}));
jest.mock('./shell/index', () => ({}));
jest.mock('./proc', () => ({ fakeProcess: { start: jest.fn() } }));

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

  test('in the API process exits with code 1 right away', () => {
    loadIndex(null);
    expect(processHandlers.uncaughtException?.length).toBeGreaterThan(0);

    emitUncaughtException(new Error('boom'));

    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(1);
  });
});
