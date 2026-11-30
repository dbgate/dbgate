// Regression tests for issue #1643 - WAL file not checkpointed or removed after DbGate closes the connection.
//
// The connection child processes had no way to close their driver connection on request: the API killed
// them, so driver.close(dbhan) never ran and SQLite in WAL mode left committed changes in the -wal file.
// Each process now handles the IPC message { msgtype: 'close' } by closing its dbhan and exiting.

jest.mock('../utility/childProcessChecker', () => jest.fn());
jest.mock('../utility/requireEngineDriver', () => jest.fn(() => mockDriver));
jest.mock('../utility/connectUtility', () => ({
  connectUtility: jest.fn(async () => mockDbhan),
}));
jest.mock('../utility/processComm', () => ({ handleProcessCommunication: jest.fn(() => false) }));

let mockDriver;
let mockDbhan;

const CAPTURED_EVENTS = ['message', 'SIGTERM', 'SIGINT', 'disconnect'];

let exitSpy;
let processHandlers;
let hadSend;
let originalSend;

function captureProcessHandlers() {
  processHandlers = {};
  for (const method of ['on', 'once', 'addListener', 'prependListener', 'prependOnceListener']) {
    const original = process[method];
    jest.spyOn(process, method).mockImplementation(function (event, handler) {
      if (CAPTURED_EVENTS.includes(event)) {
        if (!processHandlers[event]) processHandlers[event] = [];
        processHandlers[event].push(handler);
        return process;
      }
      return original.call(process, event, handler);
    });
  }
}

async function emitCaptured(event, ...args) {
  await Promise.all((processHandlers[event] || []).map(handler => handler(...args)));
}

function sendMessage(message) {
  // not awaited: a close handler may wait for process.exit, which is mocked
  emitCaptured('message', message).catch(() => {});
}

// lets pending promise callbacks run while fake timers are installed
async function flush(ms = 0) {
  await jest.advanceTimersByTimeAsync(ms);
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

function startProcess(moduleName) {
  // modules are reset before each test, so each test gets fresh module-level state (dbhan, ...)
  const mod = require(`./${moduleName}`);
  mod.start();
  return mod;
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetModules();
  mockDbhan = { client: {}, database: 'db1' };
  mockDriver = {
    engine: 'fake@dbgate-plugin-fake',
    getVersion: jest.fn(async () => ({ version: '1.0' })),
    listDatabases: jest.fn(async () => []),
    analyseFull: jest.fn(async () => ({ tables: [] })),
    analyseIncremental: jest.fn(async () => null),
    close: jest.fn(async () => {}),
  };
  exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => {});
  hadSend = Object.prototype.hasOwnProperty.call(process, 'send');
  originalSend = process.send;
  process.send = jest.fn(() => true);
  captureProcessHandlers();
});

afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
  if (hadSend) process.send = originalSend;
  else delete process.send;
});

const processes = [
  {
    name: 'databaseConnectionProcess',
    connectMessage: {
      msgtype: 'connect',
      // useSeparateSchemas skips loading the structure
      connection: { engine: 'fake@dbgate-plugin-fake', database: 'db1', useSeparateSchemas: true },
      structure: null,
      globalSettings: {},
    },
  },
  {
    name: 'serverConnectionProcess',
    connectMessage: { msgtype: 'connect', engine: 'fake@dbgate-plugin-fake', globalSettings: {} },
  },
  {
    name: 'sessionProcess',
    connectMessage: { msgtype: 'connect', engine: 'fake@dbgate-plugin-fake', database: 'db1', globalSettings: {} },
  },
];

// AC 10
describe.each(processes)('$name', ({ name, connectMessage }) => {
  test('registers a message handler', () => {
    startProcess(name);
    expect(processHandlers.message?.length).toBeGreaterThan(0);
  });

  test('handles { msgtype: "close" } by closing its dbhan via driver.close and exiting', async () => {
    const { connectUtility } = require('../utility/connectUtility');
    startProcess(name);

    sendMessage(connectMessage);
    await flush();
    expect(connectUtility).toHaveBeenCalled();
    expect(mockDriver.close).not.toHaveBeenCalled();

    sendMessage({ msgtype: 'close' });
    await flush(100);

    expect(mockDriver.close).toHaveBeenCalledTimes(1);
    expect(mockDriver.close).toHaveBeenCalledWith(mockDbhan);
    expect(exitSpy).toHaveBeenCalledWith(0);
    expect(mockDriver.close.mock.invocationCallOrder[0]).toBeLessThan(exitSpy.mock.invocationCallOrder[0]);
  });

  test('waits for driver.close before exiting', async () => {
    let resolveClose;
    mockDriver.close.mockImplementation(() => new Promise(resolve => (resolveClose = resolve)));
    startProcess(name);

    sendMessage(connectMessage);
    await flush();
    sendMessage({ msgtype: 'close' });
    await flush(100);

    expect(mockDriver.close).toHaveBeenCalledTimes(1);
    expect(exitSpy).not.toHaveBeenCalled();

    resolveClose();
    await flush();
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  test('a close message before the connection is established exits without failing', async () => {
    startProcess(name);

    sendMessage({ msgtype: 'close' });
    await flush(100);

    expect(exitSpy).toHaveBeenCalledWith(0);
    expect(mockDriver.close).not.toHaveBeenCalledWith(undefined);
  });

  test('SIGTERM closes the dbhan before exiting', async () => {
    startProcess(name);

    sendMessage(connectMessage);
    await flush();
    await emitCaptured('SIGTERM', 'SIGTERM').catch(() => {});
    await flush(100);

    expect(mockDriver.close).toHaveBeenCalledWith(mockDbhan);
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  test('closing the IPC channel (API exited) closes the dbhan before exiting', async () => {
    startProcess(name);

    sendMessage(connectMessage);
    await flush();
    await emitCaptured('disconnect').catch(() => {});
    await flush(100);

    expect(mockDriver.close).toHaveBeenCalledWith(mockDbhan);
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  test('close message + SIGTERM + disconnect close the dbhan exactly once', async () => {
    startProcess(name);

    sendMessage(connectMessage);
    await flush();
    sendMessage({ msgtype: 'close' });
    emitCaptured('SIGTERM', 'SIGTERM').catch(() => {});
    emitCaptured('disconnect').catch(() => {});
    await flush(100);

    expect(mockDriver.close).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledTimes(1);
  });
});
