const { getLogger, extractErrorLogData } = require('dbgate-tools');

const logger = getLogger('closeChildProcess');

const DEFAULT_TIMEOUT_MS = 4000;

// set by closeAllChildProcesses - API process is exiting, no new child processes may be started
let parentShuttingDown = false;
// closeChildProcess calls waiting for the process exit (their processes are already removed from controllers)
const closingProcesses = new Set();

/** Returns true, when the API process is exiting (closeAllChildProcesses was called). */
function isParentShuttingDown() {
  return parentShuttingDown;
}

/** Throws, when the API process is exiting - called before a new child process is started. */
function ensureParentNotShuttingDown() {
  if (parentShuttingDown) {
    throw new Error('DBGM-00000 DbGate is shutting down, cannot open a new connection');
  }
}

function hasExited(subprocess) {
  return subprocess.exitCode != null || subprocess.signalCode != null;
}

function killSubprocess(subprocess, signal = undefined) {
  try {
    if (signal) subprocess.kill(signal);
    else subprocess.kill();
  } catch (err) {
    logger.error(extractErrorLogData(err, { pid: subprocess.pid }), 'DBGM-00000 Error killing child process');
  }
}

/**
 * Asks child process to close its connection and exit ({ msgtype: 'close' }).
 * Kills the child process (SIGKILL), if it is still alive after timeoutMs.
 * Never throws, returns promise (never rejects), which is resolved when the process exited or was killed.
 * @returns {Promise<void>}
 */
function closeChildProcess(subprocess, timeoutMs = DEFAULT_TIMEOUT_MS) {
  if (!subprocess || hasExited(subprocess)) return Promise.resolve();
  if (subprocess.connected !== false) {
    try {
      subprocess.send({ msgtype: 'close' });
    } catch (err) {
      // IPC channel is already closed
      logger.warn(
        extractErrorLogData(err, { pid: subprocess.pid }),
        'DBGM-00000 Error sending close message to child process, killing it'
      );
      killSubprocess(subprocess);
      return Promise.resolve();
    }
  }
  // else IPC channel is already closed (send would only emit an error), but the process is alive -
  // it is closing its connection (disconnect handler), wait for its exit as after the close message

  const promise = new Promise(resolve => {
    const timer = setTimeout(() => {
      subprocess.removeListener('exit', handleExit);
      if (!hasExited(subprocess)) {
        logger.warn(
          { pid: subprocess.pid },
          `DBGM-00000 Child process did not exit within ${timeoutMs} ms, killing it`
        );
        // child process handles SIGTERM by closing its connection, which could be blocked by a running query
        killSubprocess(subprocess, 'SIGKILL');
      }
      resolve();
    }, timeoutMs);
    if (timer && typeof timer.unref == 'function') timer.unref();

    function handleExit() {
      clearTimeout(timer);
      resolve();
    }
    subprocess.once('exit', handleExit);
  });
  closingProcesses.add(promise);
  promise.then(() => closingProcesses.delete(promise));
  return promise;
}

/**
 * Closes all child processes holding DB connections (database connections, server connections, query sessions).
 * Called before the API process exits, so that the child processes could close their connections.
 * Resolves when all of them exited, or after timeoutMs (survivors are killed). Never rejects.
 * With preventNewProcesses (default), no new child processes could be started afterwards (API is exiting).
 * @returns {Promise<void>}
 */
async function closeAllChildProcesses(timeoutMs = DEFAULT_TIMEOUT_MS, { preventNewProcesses = true } = {}) {
  if (preventNewProcesses) parentShuttingDown = true;
  const subprocesses = [];
  try {
    // required lazily - controllers require this module
    for (const controller of [
      require('../controllers/databaseConnections'),
      require('../controllers/serverConnections'),
      require('../controllers/sessions'),
    ]) {
      for (const opened of controller.opened || []) {
        if (!opened || opened.isApiConnection || !opened.subprocess) continue;
        if (preventNewProcesses) {
          // API is exiting - don't report status changes of the closed processes (clients would try to reconnect)
          opened.disconnected = true;
          opened.killed = true;
        }
        if (!subprocesses.includes(opened.subprocess)) subprocesses.push(opened.subprocess);
      }
    }
  } catch (err) {
    logger.error(extractErrorLogData(err), 'DBGM-00000 Error listing child processes to close');
  }

  // processes, whose closing started before (they are no longer in opened)
  const alreadyClosing = [...closingProcesses];
  if (subprocesses.length == 0 && alreadyClosing.length == 0) return;

  logger.info(
    { count: subprocesses.length, alreadyClosing: alreadyClosing.length },
    'DBGM-00000 Closing child processes'
  );

  let capTimer = null;
  const cap = new Promise(resolve => {
    // closeChildProcess resolves after timeoutMs at latest, this is only a safety net
    capTimer = setTimeout(resolve, timeoutMs + 500);
    if (capTimer && typeof capTimer.unref == 'function') capTimer.unref();
  });
  try {
    await Promise.race([
      Promise.all([...subprocesses.map(x => closeChildProcess(x, timeoutMs)), ...alreadyClosing]),
      cap,
    ]);
  } catch (err) {
    logger.error(extractErrorLogData(err), 'DBGM-00000 Error closing child processes');
  } finally {
    clearTimeout(capTimer);
  }
}

module.exports = closeChildProcess;
module.exports.closeChildProcess = closeChildProcess;
module.exports.closeAllChildProcesses = closeAllChildProcesses;
module.exports.isParentShuttingDown = isParentShuttingDown;
module.exports.ensureParentNotShuttingDown = ensureParentNotShuttingDown;
