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
  // 4 s, so the child's own 3 s close timeout always runs first
  test('kills the subprocess with SIGKILL after 4000 ms if it has not exited', () => {
    const subprocess = createSubprocess();

    closeChildProcess(subprocess);
    jest.advanceTimersByTime(3999);
    expect(subprocess.kill).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);
    expect(subprocess.kill).toHaveBeenCalledTimes(1);
    expect(subprocess.kill).toHaveBeenCalledWith('SIGKILL');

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
    jest.advanceTimersByTime(4000);

    expect(subprocess.kill).toHaveBeenCalledTimes(1);
    expect(subprocess.kill).toHaveBeenCalledWith('SIGKILL');
  });

  // the child noticed the closed IPC channel and is closing its connection in its 'disconnect' handler
  test('a live child with a closed IPC channel is not killed immediately, but with SIGKILL after 4000 ms', () => {
    const subprocess = createSubprocess();
    subprocess.connected = false;

    expect(() => closeChildProcess(subprocess)).not.toThrow();
    expect(subprocess.send).not.toHaveBeenCalled();
    expect(subprocess.kill).not.toHaveBeenCalled();

    jest.advanceTimersByTime(3999);
    expect(subprocess.kill).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(subprocess.kill).toHaveBeenCalledTimes(1);
    expect(subprocess.kill).toHaveBeenCalledWith('SIGKILL');
  });

  test('a live child with a closed IPC channel that exits in time is not killed', () => {
    const subprocess = createSubprocess();
    subprocess.connected = false;

    closeChildProcess(subprocess);
    jest.advanceTimersByTime(1000);
    markExited(subprocess);
    jest.advanceTimersByTime(10000);

    expect(subprocess.kill).not.toHaveBeenCalled();
  });

  test('a dead child with a closed IPC channel is neither sent to nor killed', () => {
    const subprocess = createSubprocess();
    subprocess.connected = false;
    subprocess.exitCode = 1;

    closeChildProcess(subprocess);
    jest.advanceTimersByTime(10000);

    expect(subprocess.send).not.toHaveBeenCalled();
    expect(subprocess.kill).not.toHaveBeenCalled();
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
    expect(() => jest.advanceTimersByTime(4000)).not.toThrow();
    expect(subprocess.kill).toHaveBeenCalledTimes(1);
  });
});

// closeChildProcess returns a promise, so the API can wait for its children before it exits
describe('closeChildProcess promise', () => {
  test('is pending while the subprocess runs and resolves when it exits', async () => {
    const subprocess = createSubprocess();

    const promise = closeChildProcess(subprocess);
    expect(promise).toBeInstanceOf(Promise);
    jest.advanceTimersByTime(1000);
    expect(await isSettled(promise)).toBe(false);

    markExited(subprocess, 0);
    await expect(promise).resolves.toBeUndefined();
    expect(subprocess.kill).not.toHaveBeenCalled();
  });

  test('resolves after the delayed SIGKILL when the subprocess does not exit', async () => {
    const subprocess = createSubprocess();

    const promise = closeChildProcess(subprocess);
    jest.advanceTimersByTime(3999);
    expect(await isSettled(promise)).toBe(false);

    jest.advanceTimersByTime(1);
    // a real kill would emit 'exit'; the promise must not depend on it
    expect(await isSettled(promise)).toBe(true);
    expect(subprocess.kill).toHaveBeenCalledWith('SIGKILL');
  });

  test('resolves when the subprocess exits after the SIGKILL', async () => {
    const subprocess = createSubprocess();
    subprocess.kill.mockImplementation(signal => {
      subprocess.signalCode = signal;
      subprocess.emit('exit', null, signal);
    });

    const promise = closeChildProcess(subprocess);
    jest.advanceTimersByTime(4000);

    expect(await isSettled(promise)).toBe(true);
  });

  test('resolves when send throws and the subprocess is killed immediately', async () => {
    const subprocess = createSubprocess();
    subprocess.send.mockImplementation(() => {
      throw new Error('Channel closed');
    });

    const promise = closeChildProcess(subprocess);

    expect(await isSettled(promise)).toBe(true);
    await expect(promise).resolves.toBeUndefined();
  });

  test('for a live child with a closed IPC channel resolves on exit', async () => {
    const subprocess = createSubprocess();
    subprocess.connected = false;

    const promise = closeChildProcess(subprocess);
    jest.advanceTimersByTime(1000);
    expect(await isSettled(promise)).toBe(false);

    markExited(subprocess);
    expect(await isSettled(promise)).toBe(true);
  });

  test('for a live child with a closed IPC channel resolves after the SIGKILL', async () => {
    const subprocess = createSubprocess();
    subprocess.connected = false;

    const promise = closeChildProcess(subprocess);
    jest.advanceTimersByTime(4000);

    expect(await isSettled(promise)).toBe(true);
    expect(subprocess.kill).toHaveBeenCalledWith('SIGKILL');
  });

  test('for a dead child with a closed IPC channel resolves immediately without kill', async () => {
    const subprocess = createSubprocess();
    subprocess.connected = false;
    subprocess.signalCode = 'SIGTERM';

    expect(await isSettled(closeChildProcess(subprocess))).toBe(true);
    expect(subprocess.kill).not.toHaveBeenCalled();
  });

  test('resolves immediately for a subprocess that has already exited', async () => {
    const subprocess = createSubprocess();
    subprocess.exitCode = 0;

    expect(await isSettled(closeChildProcess(subprocess))).toBe(true);
    expect(subprocess.kill).not.toHaveBeenCalled();
  });

  test('never rejects, even when send and kill throw', async () => {
    const subprocess = createSubprocess();
    subprocess.send.mockImplementation(() => {
      throw new Error('Channel closed');
    });
    subprocess.kill.mockImplementation(() => {
      throw new Error('kill failed');
    });

    await expect(closeChildProcess(subprocess)).resolves.toBeUndefined();
  });
});
