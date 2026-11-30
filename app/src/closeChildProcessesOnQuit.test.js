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
});
