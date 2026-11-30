// Regression test for issue #1643 - WAL file not checkpointed or removed after DbGate closes the connection.
//
// When a query returns more rows than the session's rows limit, the query stream handler cancels the query and
// ends the session process. It called process.exit(0) directly, so the session's driver connection was never
// closed. It must exit through gracefulExit(0), which runs the registered close callback (driver.close) first.

const os = require('os');
const path = require('path');
const fs = require('fs');

const mockJslDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbgate-querystream-test-'));

jest.mock('./directories', () => ({ jsldir: () => mockJslDir }));
jest.mock('./checkLicense', () => ({ isProApp: () => false }));

let exitSpy;
let hadSend;
let originalSend;

// lets pending promise callbacks run while fake timers are installed
async function flush(ms = 0) {
  await jest.advanceTimersByTimeAsync(ms);
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

// waits for real I/O (the result file is written with a real write stream)
async function waitFor(condition, timeoutMs = 5000) {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) return;
    await new Promise(resolve => setImmediate(resolve));
  }
}

function loadModules() {
  // modules are reset before each test, so the shutdown state (gracefulExit runs only once) is fresh
  return {
    gracefulChildShutdown: require('./gracefulChildShutdown'),
    handleQueryStream: require('./handleQueryStream').handleQueryStream,
  };
}

beforeEach(() => {
  jest.resetModules();
  exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => {});
  hadSend = Object.prototype.hasOwnProperty.call(process, 'send');
  originalSend = process.send;
  process.send = jest.fn(() => true);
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
  jest.useRealTimers();
  jest.restoreAllMocks();
  if (hadSend) process.send = originalSend;
  else delete process.send;
});

afterAll(() => {
  fs.rmSync(mockJslDir, { recursive: true, force: true });
});

const sqlItem = { text: 'SELECT * FROM big_table', start: { line: 0 } };
const columns = [{ columnName: 'id' }];

describe('handleQueryStream rows limit overflow', () => {
  test('before the result writer is ready, exits through gracefulExit (close callback runs first)', async () => {
    jest.useFakeTimers();
    const { gracefulChildShutdown, handleQueryStream } = loadModules();
    const closeFn = jest.fn(async () => {});
    gracefulChildShutdown.setupGracefulShutdown(closeFn);

    const driver = {
      stream: jest.fn((dbhan, sql, handler) => {
        // all rows arrive synchronously, before the recordset writer is prepared
        handler.recordset(columns);
        for (let id = 1; id <= 5; id++) handler.row({ id });
      }),
    };

    handleQueryStream({}, driver, { resultIndex: 0, canceled: false }, sqlItem, 'ses1', 2);
    await flush(100);

    expect(process.send).toHaveBeenCalledWith(
      expect.objectContaining({ msgtype: 'info', info: expect.objectContaining({ severity: 'error' }) })
    );
    expect(closeFn).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(0);
    expect(closeFn.mock.invocationCallOrder[0]).toBeLessThan(exitSpy.mock.invocationCallOrder[0]);
  });

  test('after the result writer is ready, closes the writer and exits through gracefulExit', async () => {
    const { gracefulChildShutdown, handleQueryStream } = loadModules();
    const closeFn = jest.fn(async () => {});
    gracefulChildShutdown.setupGracefulShutdown(closeFn);

    let streamHandler;
    const driver = {
      stream: jest.fn((dbhan, sql, handler) => {
        streamHandler = handler;
        handler.recordset(columns);
      }),
    };
    const queryStreamInfoHolder = { resultIndex: 0, canceled: false };

    handleQueryStream({}, driver, queryStreamInfoHolder, sqlItem, 'ses1', 2);
    // the recordset writer is created asynchronously
    await waitFor(() => !!streamHandler?.currentWriter);
    expect(streamHandler.currentWriter).toBeTruthy();

    for (let id = 1; id <= 5; id++) streamHandler.row({ id });
    await waitFor(() => exitSpy.mock.calls.length > 0);

    expect(queryStreamInfoHolder.canceled).toBe(true);
    expect(closeFn).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(0);
    expect(closeFn.mock.invocationCallOrder[0]).toBeLessThan(exitSpy.mock.invocationCallOrder[0]);
  });
});
