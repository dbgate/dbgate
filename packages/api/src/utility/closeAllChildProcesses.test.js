// Regression tests for issue #1643 - WAL file not checkpointed or removed after DbGate closes the connection.
//
// On Windows (job object with KILL_ON_JOB_CLOSE) and in Docker (API is PID 1) forked children are killed the
// moment the API / Electron process exits, so they never see 'disconnect' and never close their connections.
// Before exiting, the parent asks every database / server / session child to close and waits for them
// (at most ~4 s, then the survivors are killed).

const { EventEmitter } = require('events');

jest.mock('../controllers/databaseConnections', () => ({ opened: [] }));
jest.mock('../controllers/serverConnections', () => ({ opened: [] }));
jest.mock('../controllers/sessions', () => ({ opened: [] }));

// reloaded before each test (module state: shutdown flag, closes in progress)
let databaseConnections;
let serverConnections;
let sessions;

// the spec suggests utility/closeChildProcess.js, a small module of its own is allowed as well
function loadCloseAllChildProcesses() {
  const candidates = ['./closeChildProcess', './closeAllChildProcesses'];
  for (const name of candidates) {
    let mod;
    try {
      mod = require(name);
    } catch (err) {
      if (err.code == 'MODULE_NOT_FOUND' && err.message.includes(name.slice(2))) continue;
      throw err;
    }
    if (typeof mod?.closeAllChildProcesses == 'function') return mod.closeAllChildProcesses;
    if (name == './closeAllChildProcesses' && typeof mod == 'function') return mod;
  }
  throw new Error(
    'closeAllChildProcesses is not exported from utility/closeChildProcess or utility/closeAllChildProcesses'
  );
}

function createSubprocess() {
  const subprocess = new EventEmitter();
  subprocess.send = jest.fn();
  subprocess.kill = jest.fn();
  subprocess.exitCode = null;
  subprocess.signalCode = null;
  subprocess.connected = true;
  return subprocess;
}

function markExited(subprocess, code = 0) {
  subprocess.exitCode = code;
  subprocess.connected = false;
  subprocess.emit('exit', code, null);
  subprocess.emit('close', code, null);
}

// true when the promise has settled (resolved or rejected) after pending callbacks ran
async function isSettled(promise) {
  let settled = false;
  Promise.resolve(promise).then(
    () => (settled = true),
    () => (settled = true)
  );
  for (let i = 0; i < 20; i++) await Promise.resolve();
  return settled;
}

let closeAllChildProcesses;
let dbSubprocess;
let serverSubprocess;
let sessionSubprocess;

function openAll() {
  dbSubprocess = createSubprocess();
  serverSubprocess = createSubprocess();
  sessionSubprocess = createSubprocess();
  databaseConnections.opened = [{ conid: 'c1', database: 'db1', subprocess: dbSubprocess }];
  serverConnections.opened = [{ conid: 'c1', subprocess: serverSubprocess }];
  sessions.opened = [{ sesid: 's1', conid: 'c1', database: 'db1', subprocess: sessionSubprocess }];
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetModules();
  databaseConnections = require('../controllers/databaseConnections');
  serverConnections = require('../controllers/serverConnections');
  sessions = require('../controllers/sessions');
  databaseConnections.opened = [];
  serverConnections.opened = [];
  sessions.opened = [];
  closeAllChildProcesses = loadCloseAllChildProcesses();
});

afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

// AC 12
describe('closeAllChildProcesses', () => {
  test('resolves immediately when no subprocess is opened', async () => {
    const promise = closeAllChildProcesses();

    expect(await isSettled(promise)).toBe(true);
    await promise; // rejects would fail the test
  });

  test('sends close to every opened database, server and session subprocess', async () => {
    openAll();

    closeAllChildProcesses();

    for (const subprocess of [dbSubprocess, serverSubprocess, sessionSubprocess]) {
      expect(subprocess.send).toHaveBeenCalledWith({ msgtype: 'close' });
      expect(subprocess.kill).not.toHaveBeenCalled();
    }
  });

  test('resolves once all subprocesses have exited, without killing them', async () => {
    openAll();

    const promise = closeAllChildProcesses();
    jest.advanceTimersByTime(500);
    markExited(dbSubprocess);
    markExited(serverSubprocess);
    expect(await isSettled(promise)).toBe(false);

    markExited(sessionSubprocess);
    expect(await isSettled(promise)).toBe(true);

    jest.advanceTimersByTime(10000);
    for (const subprocess of [dbSubprocess, serverSubprocess, sessionSubprocess]) {
      expect(subprocess.kill).not.toHaveBeenCalled();
    }
  });

  test('after the timeout kills the survivors and resolves', async () => {
    openAll();

    const promise = closeAllChildProcesses();
    markExited(dbSubprocess);
    jest.advanceTimersByTime(3999);
    expect(await isSettled(promise)).toBe(false);
    expect(serverSubprocess.kill).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);
    expect(await isSettled(promise)).toBe(true);
    expect(dbSubprocess.kill).not.toHaveBeenCalled();
    expect(serverSubprocess.kill).toHaveBeenCalledWith('SIGKILL');
    expect(sessionSubprocess.kill).toHaveBeenCalledWith('SIGKILL');
  });

  test('waits at most about 5 s in total', async () => {
    openAll();
    for (const subprocess of [dbSubprocess, serverSubprocess, sessionSubprocess]) {
      subprocess.kill.mockImplementation(() => {}); // the kill does not make it exit
    }

    const promise = closeAllChildProcesses();
    jest.advanceTimersByTime(5000);

    expect(await isSettled(promise)).toBe(true);
  });

  test('never rejects, even when send and kill throw', async () => {
    openAll();
    dbSubprocess.send.mockImplementation(() => {
      throw new Error('Channel closed');
    });
    dbSubprocess.kill.mockImplementation(() => {
      throw new Error('kill failed');
    });
    serverSubprocess.kill.mockImplementation(() => {
      throw new Error('kill failed');
    });
    markExited(sessionSubprocess);

    const promise = closeAllChildProcesses();
    jest.advanceTimersByTime(5000);

    await promise; // rejects would fail the test
  });

  test('ignores entries without a subprocess (eg. REST connections)', async () => {
    databaseConnections.opened = [{ conid: 'rest', database: 'db1', isApiConnection: true }];

    const promise = closeAllChildProcesses();

    expect(await isSettled(promise)).toBe(true);
  });

  // eg. the user closed a connection just before quitting: its entry is already removed from "opened"
  test('also waits for a subprocess whose close started before (no longer in opened)', async () => {
    const mod = require('./closeChildProcess');
    const closeChildProcess = typeof mod == 'function' ? mod : mod.closeChildProcess;
    const closingSubprocess = createSubprocess();
    closeChildProcess(closingSubprocess);
    expect(closingSubprocess.send).toHaveBeenCalledWith({ msgtype: 'close' });

    const promise = closeAllChildProcesses();
    jest.advanceTimersByTime(1000);
    expect(await isSettled(promise)).toBe(false);

    markExited(closingSubprocess);
    expect(await isSettled(promise)).toBe(true);
    expect(closingSubprocess.kill).not.toHaveBeenCalled();
  });

  test('a subprocess whose close started before is awaited at most until its kill timeout', async () => {
    const mod = require('./closeChildProcess');
    const closeChildProcess = typeof mod == 'function' ? mod : mod.closeChildProcess;
    const closingSubprocess = createSubprocess();
    closeChildProcess(closingSubprocess);

    const promise = closeAllChildProcesses();
    jest.advanceTimersByTime(5000);

    expect(await isSettled(promise)).toBe(true);
    expect(closingSubprocess.kill).toHaveBeenCalledWith('SIGKILL');
  });

  test('does not wait for a subprocess whose earlier close has already finished', async () => {
    const mod = require('./closeChildProcess');
    const closeChildProcess = typeof mod == 'function' ? mod : mod.closeChildProcess;
    const closedSubprocess = createSubprocess();
    closeChildProcess(closedSubprocess);
    markExited(closedSubprocess);

    expect(await isSettled(closeAllChildProcesses())).toBe(true);
  });

  test('waits for an opened child whose IPC channel is already closed until it exits', async () => {
    openAll();
    serverSubprocess.connected = false; // closing itself in its 'disconnect' handler

    const promise = closeAllChildProcesses();
    markExited(dbSubprocess);
    markExited(sessionSubprocess);
    jest.advanceTimersByTime(1000);
    expect(await isSettled(promise)).toBe(false);
    expect(serverSubprocess.kill).not.toHaveBeenCalled();

    markExited(serverSubprocess);
    expect(await isSettled(promise)).toBe(true);
    expect(serverSubprocess.kill).not.toHaveBeenCalled();
  });

  test('waits for a child with a closed IPC channel whose close started before', async () => {
    const mod = require('./closeChildProcess');
    const closeChildProcess = typeof mod == 'function' ? mod : mod.closeChildProcess;
    const closingSubprocess = createSubprocess();
    closingSubprocess.connected = false;
    closeChildProcess(closingSubprocess);

    const promise = closeAllChildProcesses();
    jest.advanceTimersByTime(1000);
    expect(await isSettled(promise)).toBe(false);

    markExited(closingSubprocess);
    expect(await isSettled(promise)).toBe(true);
  });
});
