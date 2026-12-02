const { getLogger, extractErrorLogData } = require('dbgate-tools');

const logger = getLogger('gracefulChildShutdown');

const DEFAULT_TIMEOUT_MS = 3000;

let closeCallback = null;
let closeTimeoutMs = DEFAULT_TIMEOUT_MS;
let exitPromise = null;

function isCloseMessage(message) {
  return message?.msgtype == 'close';
}

async function runCloseCallback() {
  if (!closeCallback) return;
  let timer = null;
  try {
    const timeout = new Promise(resolve => {
      timer = setTimeout(() => {
        logger.warn(`DBGM-00000 Closing connection did not finish within ${closeTimeoutMs} ms, exiting anyway`);
        resolve();
      }, closeTimeoutMs);
    });
    // Promise.resolve().then() - also catches synchronous throw of closeCallback
    const closing = Promise.resolve()
      .then(() => closeCallback())
      .catch(err => {
        logger.error(extractErrorLogData(err), 'DBGM-00000 Error closing connection before exit');
      });
    await Promise.race([closing, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Returns true, when gracefulExit was already called (the process is closing its connection and exiting). */
function isShuttingDown() {
  return !!exitPromise;
}

/**
 * Closes the registered connection (once, max. timeoutMs) and exits the process.
 * Repeated calls return the same promise and do not close the connection again.
 */
function gracefulExit(code = 0) {
  if (!exitPromise) {
    exitPromise = (async () => {
      await runCloseCallback();
      process.exit(code);
    })();
  }
  return exitPromise;
}

/**
 * Registers callback closing connection(s) held by this child process and installs handlers,
 * which close the connection before the process exits (SIGTERM, SIGINT, IPC channel closed).
 */
function setupGracefulShutdown(closeFn, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  closeCallback = closeFn;
  closeTimeoutMs = timeoutMs;

  process.on('SIGTERM', () => gracefulExit(0));
  process.on('SIGINT', () => gracefulExit(0));
  process.on('disconnect', () => gracefulExit(0));
}

module.exports = {
  setupGracefulShutdown,
  gracefulExit,
  isShuttingDown,
  isCloseMessage,
};
