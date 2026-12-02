// Regression tests for issue #1643 - WAL file not checkpointed or removed after DbGate closes the connection.
//
// In the Electron app the API runs in the main process. On Windows its children (DB connections, query
// sessions) are killed together with it, before they could close their connections. On the first
// before-quit the app therefore asks them to close, waits (at most ~5 s), and quits again.
//
// app/ has no test runner of its own; run with the Jest of the monorepo:
//   node_modules/.bin/jest --rootDir app src/closeChildProcessesOnQuit.test.js

const { EventEmitter } = require('events');
const closeChildProcessesOnQuit = require('./closeChildProcessesOnQuit');

// lets pending promise callbacks run while fake timers are installed
async function flush(ms = 0) {
  await jest.advanceTimersByTimeAsync(ms);
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

function deferred() {
  let resolve;
  const promise = new Promise(res => (resolve = res));
  return { promise, resolve };
}

function createApp() {
  const app = new EventEmitter();
  // like Electron: quit() emits before-quit, and quits unless a handler called preventDefault()
  app.quitted = false;
  app.quit = jest.fn(() => {
    const event = { defaultPrevented: false, preventDefault: jest.fn(() => (event.defaultPrevented = true)) };
    app.emit('before-quit', event);
    if (!event.defaultPrevented) app.quitted = true;
    return event;
  });
  return app;
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

// AC 14
describe('closeChildProcessesOnQuit', () => {
  test('the first before-quit is prevented until child processes are closed, then the app quits', async () => {
    const app = createApp();
    const closed = deferred();
    const closeAll = jest.fn(() => closed.promise);
    closeChildProcessesOnQuit(app, () => closeAll);

    const firstEvent = app.quit();
    expect(firstEvent.preventDefault).toHaveBeenCalled();
    await flush(100);
    expect(closeAll).toHaveBeenCalledTimes(1);
    expect(app.quitted).toBe(false);

    closed.resolve();
    await flush();

    expect(app.quitted).toBe(true);
    expect(app.quit).toHaveBeenCalledTimes(2);
    expect(closeAll).toHaveBeenCalledTimes(1);
  });

  test('a second before-quit after closing passes through', async () => {
    const app = createApp();
    const closeAll = jest.fn(async () => {});
    closeChildProcessesOnQuit(app, () => closeAll);

    app.quit();
    await flush();
    expect(app.quitted).toBe(true);

    app.quitted = false;
    const event = app.quit();
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(app.quitted).toBe(true);
    expect(closeAll).toHaveBeenCalledTimes(1);
  });

  test('before-quit while closing does not start closing again and does not loop', async () => {
    const app = createApp();
    const closed = deferred();
    const closeAll = jest.fn(() => closed.promise);
    closeChildProcessesOnQuit(app, () => closeAll);

    app.quit();
    await flush(100);
    const secondEvent = app.quit(); // eg. the user presses Cmd+Q again
    expect(secondEvent.preventDefault).toHaveBeenCalled();
    await flush(100);

    closed.resolve();
    await flush();

    expect(closeAll).toHaveBeenCalledTimes(1);
    expect(app.quitted).toBe(true);
    expect(app.quit.mock.calls.length).toBeLessThanOrEqual(3);
  });

  test('quits after at most about 5 s when closing the child processes hangs', async () => {
    const app = createApp();
    closeChildProcessesOnQuit(app, () => () => new Promise(() => {}));

    app.quit();
    await flush(4000);
    expect(app.quitted).toBe(false);

    await flush(1500);
    expect(app.quitted).toBe(true);
  });

  test('quits when closing the child processes fails', async () => {
    const app = createApp();
    closeChildProcessesOnQuit(app, () => async () => {
      throw new Error('close failed');
    });

    app.quit();
    await flush();

    expect(app.quitted).toBe(true);
  });

  test('quits when the API was never loaded (no closeAllChildProcesses yet)', async () => {
    const app = createApp();
    closeChildProcessesOnQuit(app, () => undefined);

    app.quit();
    await flush();

    expect(app.quitted).toBe(true);
  });

  // applyUpdate closes the child processes directly (closeChildProcesses()) before quitAndInstall
  test('a before-quit during a direct close is not swallowed: the app quits after the close finished', async () => {
    const app = createApp();
    const closed = deferred();
    const closeAll = jest.fn(() => closed.promise);
    const closer = closeChildProcessesOnQuit(app, () => closeAll);

    closer.closeChildProcesses();
    await flush(100);
    const event = app.quit();
    expect(event.preventDefault).toHaveBeenCalled();
    expect(app.quitted).toBe(false);

    closed.resolve();
    await flush();

    expect(app.quitted).toBe(true);
    expect(closeAll).toHaveBeenCalledTimes(1);
  });

  test('after a direct close that did not quit the app, a later before-quit closes again', async () => {
    const app = createApp();
    const closeAll = jest.fn(async () => {});
    const closer = closeChildProcessesOnQuit(app, () => closeAll);

    await closer.closeChildProcesses();
    await flush();
    expect(closeAll).toHaveBeenCalledTimes(1);
    expect(app.quitted).toBe(false);

    // eg. the update could not be installed and the user keeps working, opening new connections
    const event = app.quit();
    expect(event.preventDefault).toHaveBeenCalled();
    await flush();

    expect(closeAll).toHaveBeenCalledTimes(2);
    expect(app.quitted).toBe(true);
  });

  // applyUpdate closes with { preventNewProcesses: false } (the update might not quit the app), so children started
  // meanwhile must be closed again before quitting
  test('a before-quit during the applyUpdate close waits for it, closes again with default options, then quits', async () => {
    const app = createApp();
    const firstClose = deferred();
    const secondClose = deferred();
    const closeAll = jest
      .fn()
      .mockImplementationOnce(() => firstClose.promise)
      .mockImplementationOnce(() => secondClose.promise);
    const closer = closeChildProcessesOnQuit(app, () => closeAll);

    closer.closeChildProcesses({ preventNewProcesses: false });
    await flush(100);
    expect(closeAll).toHaveBeenCalledTimes(1);
    expect(closeAll.mock.calls[0]).toContainEqual({ preventNewProcesses: false });

    const event = app.quit();
    expect(event.preventDefault).toHaveBeenCalled();
    await flush(100);
    expect(closeAll).toHaveBeenCalledTimes(1);

    firstClose.resolve();
    await flush(100);
    expect(closeAll).toHaveBeenCalledTimes(2);
    expect(closeAll.mock.calls[1].some(arg => arg?.preventNewProcesses === false)).toBe(false);
    expect(app.quitted).toBe(false);

    secondClose.resolve();
    await flush();
    expect(app.quitted).toBe(true);
    expect(closeAll).toHaveBeenCalledTimes(2);
  });

  test('the before-quit wait is capped at about 5 s when the second close hangs', async () => {
    const app = createApp();
    const firstClose = deferred();
    const closeAll = jest
      .fn()
      .mockImplementationOnce(() => firstClose.promise)
      .mockImplementation(() => new Promise(() => {}));
    const closer = closeChildProcessesOnQuit(app, () => closeAll);

    closer.closeChildProcesses({ preventNewProcesses: false });
    await flush(100);
    app.quit();
    await flush(1000);
    firstClose.resolve();
    await flush(100);
    expect(closeAll).toHaveBeenCalledTimes(2);

    // 4.8 s since before-quit
    await flush(3700);
    expect(app.quitted).toBe(false);

    await flush(500);
    expect(app.quitted).toBe(true);
  });
});
