const { getLogger, extractErrorLogData } = require('dbgate-tools');

const { gracefulExit, isShuttingDown } = require('./gracefulChildShutdown');

const logger = getLogger('childProcessChecked');

let counter = 0;

function childProcessChecker() {
  setInterval(() => {
    // connection is being closed, process exits soon
    if (isShuttingDown()) return;
    // IPC channel closed (parent died) - process.send would not throw, but emit an error
    if (process.connected === false) {
      logger.error('DBGM-00163 parent died');
      gracefulExit(1);
      return;
    }
    try {
      process.send({ msgtype: 'ping', counter: counter++ });
    } catch (err) {
      // This will come once parent dies.
      // One way can be to check for error code ERR_IPC_CHANNEL_CLOSED
      //     and call process.exit()
      logger.error(extractErrorLogData(err), 'DBGM-00163 parent died');
      gracefulExit(1);
    }
  }, 1000);
}

module.exports = childProcessChecker;
