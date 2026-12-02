// Tests for childProcessChecker (issue #1643): when the parent dies (app quit), the child must
// close its database connection before exiting, otherwise SQLite WAL files are left behind.

jest.mock(
  'dbgate-tools',
  () => ({
    getLogger: () => ({ error: jest.fn(), info: jest.fn() }),
    extractErrorLogData: err => ({ err }),
  }),
  { virtual: true }
);

const childProcessChecker = require('./childProcessChecker');

const flush = () => new Promise(resolve => setImmediate(resolve));

function deadParentProc(order) {
  return {
    send: jest.fn(() => {
      throw new Error('channel closed');
    }),
    exit: jest.fn(code => order.push(`exit:${code}`)),
  };
}

describe('childProcessChecker', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test('closes connection before exit when parent died', async () => {
    const order = [];
    const proc = deadParentProc(order);
    childProcessChecker(async () => order.push('close'), { proc });

    jest.advanceTimersByTime(1000);
    jest.useRealTimers();
    await flush();

    expect(order).toEqual(['close', 'exit:1']);
  });

  test('still exits when close fails', async () => {
    const order = [];
    const proc = deadParentProc(order);
    childProcessChecker(
      async () => {
        throw new Error('boom');
      },
      { proc }
    );

    jest.advanceTimersByTime(1000);
    jest.useRealTimers();
    await flush();

    expect(proc.exit).toHaveBeenCalledWith(1);
  });

  test('exits after timeout when close hangs', () => {
    const order = [];
    const proc = deadParentProc(order);
    childProcessChecker(() => new Promise(() => {}), { proc, timeoutMs: 100 });

    jest.advanceTimersByTime(1000);
    jest.advanceTimersByTime(101);

    expect(proc.exit).toHaveBeenCalledWith(1);
  });

  test('exits immediately without callback', () => {
    const proc = deadParentProc([]);
    childProcessChecker(undefined, { proc });
    jest.advanceTimersByTime(1000);
    expect(proc.exit).toHaveBeenCalledWith(1);
  });

  test('does nothing while parent alive', () => {
    const proc = { send: jest.fn(), exit: jest.fn() };
    const close = jest.fn();
    const interval = childProcessChecker(close, { proc });
    jest.advanceTimersByTime(3000);
    clearInterval(interval);
    expect(proc.exit).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });
});
