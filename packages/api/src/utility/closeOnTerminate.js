const { getLogger, extractErrorLogData } = require('dbgate-tools');

const logger = getLogger('closeOnTerminate');

/**
 * Installs SIGTERM/SIGINT handlers in a connection child process, so the database connection is
 * closed cleanly before the process exits. Without it, the parent's subprocess.kill() ends the process
 * abruptly and drivers like SQLite (WAL mode) never get to checkpoint and remove the -wal / -shm files.
 * @param {() => Promise<void> | void} closeFn closes the connection; must tolerate "not connected yet"
 * @param {{ proc?: NodeJS.Process, timeoutMs?: number }} [options]
 */
function closeOnTerminate(closeFn, { proc = process, timeoutMs = 5000 } = {}) {
  let terminating = false;

  const handler = signal => {
    if (terminating) return;
    terminating = true;
    const timer = setTimeout(() => proc.exit(0), timeoutMs);
    timer.unref?.();
    Promise.resolve()
      .then(closeFn)
      .catch(err => logger.error(extractErrorLogData(err), `DBGM-00000 Error closing connection on ${signal}`))
      .finally(() => proc.exit(0));
  };

  proc.on('SIGTERM', handler);
  proc.on('SIGINT', handler);
}

module.exports = closeOnTerminate;
