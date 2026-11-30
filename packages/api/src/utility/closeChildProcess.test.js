// Regression tests for issue #1643 - WAL file not checkpointed or removed after DbGate closes the connection.
//
// Closing a database / server connection or a query session used to call subprocess.kill(). The child
// died without closing its driver connection (on Windows kill() is a hard terminate anyway), so SQLite in
// WAL mode never checkpointed. closeChildProcess asks the child to close itself ({ msgtype: 'close' }) and
// kills it only if it is still alive after a timeout.

const { EventEmitter } = require('events');

function loadCloseChildProcess() {
  const mod = require('./closeChildProcess');
  return typeof mod == 'function' ? mod : mod.closeChildProcess;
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

let closeChildProcess;

beforeEach(() => {
  jest.useFakeTimers();
  closeChildProcess = loadCloseChildProcess();
});

afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('closeChildProcess', () => {
  test('is exported as a function', () => {
    expect(typeof closeChildProcess).toBe('function');
  });

  // AC 7
  test('sends { msgtype: "close" } and does not kill the subprocess immediately', () => {
    const subprocess = createSubprocess();

    closeChildProcess(subprocess);

    expect(subprocess.send).toHaveBeenCalledTimes(1);
    expect(subprocess.send).toHaveBeenCalledWith({ msgtype: 'close' });
    expect(subprocess.kill).not.toHaveBeenCalled();
  });

  // AC 7
  test('kills the subprocess after 3000 ms if it has not exited', () => {
    const subprocess = createSubprocess();

    closeChildProcess(subprocess);
    jest.advanceTimersByTime(2999);
    expect(subprocess.kill).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);
    expect(subprocess.kill).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(10000);
    expect(subprocess.kill).toHaveBeenCalledTimes(1);
  });

  // AC 7
  test('does not kill the subprocess if it exited in the meantime', () => {
    const subprocess = createSubprocess();

    closeChildProcess(subprocess);
    jest.advanceTimersByTime(1000);
    markExited(subprocess, 0);
    jest.advanceTimersByTime(10000);

    expect(subprocess.kill).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  // children handle SIGTERM gracefully (they close the connection first), so a child that did not react to the
  // close message would not be forced to exit by a plain kill()
  test('the delayed kill uses SIGKILL', () => {
    const subprocess = createSubprocess();

    closeChildProcess(subprocess);
    jest.advanceTimersByTime(3000);

    expect(subprocess.kill).toHaveBeenCalledTimes(1);
    expect(subprocess.kill).toHaveBeenCalledWith('SIGKILL');
  });

  test('kills immediately when the IPC channel is already disconnected', () => {
    const subprocess = createSubprocess();
    subprocess.connected = false;

    expect(() => closeChildProcess(subprocess)).not.toThrow();
    expect(subprocess.kill).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(10000);
    expect(subprocess.kill).toHaveBeenCalledTimes(1);
  });

  test('the kill timeout can be changed', () => {
    const subprocess = createSubprocess();

    closeChildProcess(subprocess, 500);
    jest.advanceTimersByTime(499);
    expect(subprocess.kill).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(subprocess.kill).toHaveBeenCalledTimes(1);
  });

  test('the kill timer does not keep the API process alive', () => {
    const subprocess = createSubprocess();
    const unrefSpies = [];
    const originalSetTimeout = global.setTimeout;
    jest.spyOn(global, 'setTimeout').mockImplementation((...args) => {
      const timer = originalSetTimeout(...args);
      if (timer && typeof timer.unref == 'function') unrefSpies.push(jest.spyOn(timer, 'unref'));
      return timer;
    });

    closeChildProcess(subprocess);

    expect(global.setTimeout).toHaveBeenCalled();
    expect(unrefSpies.some(spy => spy.mock.calls.length > 0)).toBe(true);
  });

  // AC 8
  test('kills immediately when send throws (the IPC channel is already closed)', () => {
    const subprocess = createSubprocess();
    subprocess.send.mockImplementation(() => {
      throw new Error('Channel closed');
    });

    expect(() => closeChildProcess(subprocess)).not.toThrow();
    expect(subprocess.kill).toHaveBeenCalledTimes(1);

    // no second kill from a leaked timer
    jest.advanceTimersByTime(10000);
    expect(subprocess.kill).toHaveBeenCalledTimes(1);
  });

  // AC 8
  test('never throws, even when both send and kill throw', () => {
    const subprocess = createSubprocess();
    subprocess.send.mockImplementation(() => {
      throw new Error('Channel closed');
    });
    subprocess.kill.mockImplementation(() => {
      throw new Error('kill failed');
    });

    expect(() => closeChildProcess(subprocess)).not.toThrow();
    expect(() => jest.advanceTimersByTime(10000)).not.toThrow();
  });

  // AC 8
  test('does not throw when the delayed kill throws', () => {
    const subprocess = createSubprocess();
    subprocess.kill.mockImplementation(() => {
      throw new Error('kill failed');
    });

    expect(() => closeChildProcess(subprocess)).not.toThrow();
    expect(() => jest.advanceTimersByTime(3000)).not.toThrow();
    expect(subprocess.kill).toHaveBeenCalledTimes(1);
  });
});
