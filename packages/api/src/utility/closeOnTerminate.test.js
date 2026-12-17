// Tests for closeOnTerminate (issue #1643): the connection child process must close its
// database connection on SIGTERM, otherwise SQLite WAL files are never checkpointed.

jest.mock(
  'dbgate-tools',
  () => ({
    getLogger: () => ({ error: jest.fn(), info: jest.fn() }),
    extractErrorLogData: err => ({ err }),
  }),
  { virtual: true }
);

const { EventEmitter } = require('events');
const closeOnTerminate = require('./closeOnTerminate');

function fakeProc() {
  const proc = new EventEmitter();
  proc.exit = jest.fn();
  return proc;
}

const flush = () => new Promise(resolve => setImmediate(resolve));

describe('closeOnTerminate', () => {
  test('closes connection on SIGTERM before exiting', async () => {
    const proc = fakeProc();
    const order = [];
    proc.exit.mockImplementation(() => order.push('exit'));
    closeOnTerminate(async () => order.push('close'), { proc });

    proc.emit('SIGTERM');
    await flush();

    expect(order).toEqual(['close', 'exit']);
    expect(proc.exit).toHaveBeenCalledWith(0);
  });

  test('closes only once when several signals arrive', async () => {
    const proc = fakeProc();
    const close = jest.fn();
    closeOnTerminate(close, { proc });

    proc.emit('SIGTERM');
    proc.emit('SIGINT');
    await flush();

    expect(close).toHaveBeenCalledTimes(1);
  });

  test('still exits when close fails', async () => {
    const proc = fakeProc();
    closeOnTerminate(
      async () => {
        throw new Error('boom');
      },
      { proc }
    );

    proc.emit('SIGTERM');
    await flush();

    expect(proc.exit).toHaveBeenCalledWith(0);
  });

  test('exits after timeout when close hangs', async () => {
    jest.useFakeTimers();
    try {
      const proc = fakeProc();
      closeOnTerminate(() => new Promise(() => {}), { proc, timeoutMs: 100 });

      proc.emit('SIGTERM');
      jest.advanceTimersByTime(101);

      expect(proc.exit).toHaveBeenCalledWith(0);
    } finally {
      jest.useRealTimers();
    }
  });
});
