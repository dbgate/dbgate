const { getLogger, extractErrorLogData } = require('dbgate-tools');

const logger = getLogger('childProcessChecked');

let counter = 0;

/**
 * Pings the parent process; when the IPC channel is gone (parent died / app quit), exits.
 * @param {() => Promise<void> | void} [onParentDied] optional cleanup (e.g. close the DB connection) run before exit
 * @param {{ proc?: NodeJS.Process, timeoutMs?: number }} [options]
 */
function childProcessChecker(onParentDied, { proc = process, timeoutMs = 5000 } = {}) {
  const interval = setInterval(() => {
    try {
      proc.send({ msgtype: 'ping', counter: counter++ });
    } catch (err) {
      // This will come once parent dies.
      // One way can be to check for error code ERR_IPC_CHANNEL_CLOSED
      //     and call process.exit()
      clearInterval(interval);
      logger.error(extractErrorLogData(err), 'DBGM-00163 parent died');
      if (!onParentDied) {
        proc.exit(1);
        return;
      }
      const timer = setTimeout(() => proc.exit(1), timeoutMs);
      timer.unref?.();
      Promise.resolve()
        .then(onParentDied)
        .catch(e => logger.error(extractErrorLogData(e), 'DBGM-00000 Error closing connection after parent died'))
        .finally(() => proc.exit(1));
    }
  }, 1000);
  return interval;
}

module.exports = childProcessChecker;
