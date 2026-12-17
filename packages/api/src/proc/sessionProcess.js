const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const _ = require('lodash');
const childProcessChecker = require('../utility/childProcessChecker');
const {
  setupGracefulShutdown,
  gracefulExit,
  isCloseMessage,
  isShuttingDown,
} = require('../utility/gracefulChildShutdown');
const { splitQuery } = require('dbgate-query-splitter');

const { jsldir } = require('../utility/directories');
const requireEngineDriver = require('../utility/requireEngineDriver');
const { decryptConnection } = require('../utility/crypting');
const { connectUtility } = require('../utility/connectUtility');
const { handleProcessCommunication } = require('../utility/processComm');
const { getLogger, extractIntSettingsValue, extractBoolSettingsValue, extractErrorMessage } = require('dbgate-tools');
const { changeSetToSql } = require('dbgate-datalib');
const { scriptToSql } = require('dbgate-sqltree');
const { handleQueryStream, QueryStreamTableWriter, allowExecuteCustomScript } = require('../utility/handleQueryStream');

const logger = getLogger('sessionProcess');

// Background browser tabs may run timers only once per minute.
const SESSION_PING_TIMEOUT_MS = 2 * 60 * 1000;

let dbhan;
let storedConnection;
let afterConnectCallbacks = [];
// let currentHandlers = [];
let lastPing = null;
let lastActivity = null;
let currentProfiler = null;
let executingScripts = 0;

async function handleConnect(connection) {
  storedConnection = connection;

  const driver = requireEngineDriver(storedConnection);
  dbhan = await connectUtility(driver, storedConnection, 'app');
  for (const [resolve] of afterConnectCallbacks) {
    resolve();
  }
  afterConnectCallbacks = [];
}

// function handleCancel() {
//   for (const handler of currentHandlers) {
//     if (handler.stream) handler.stream.cancel();
//   }
// }

function waitConnected() {
  if (dbhan) return Promise.resolve();
  return new Promise((resolve, reject) => {
    afterConnectCallbacks.push([resolve, reject]);
  });
}

async function handleStartProfiler({ jslid }) {
  lastActivity = new Date().getTime();

  await waitConnected();
  const driver = requireEngineDriver(storedConnection);

  if (!allowExecuteCustomScript(storedConnection, driver)) {
    process.send({ msgtype: 'done' });
    return;
  }

  const writer = new QueryStreamTableWriter();
  writer.initializeFromReader(jslid);

  currentProfiler = await driver.startProfiler(dbhan, {
    row: data => writer.rowFromReader(data),
  });
  currentProfiler.writer = writer;
}

async function handleStopProfiler({ jslid }) {
  lastActivity = new Date().getTime();

  const driver = requireEngineDriver(storedConnection);
  currentProfiler.writer.close();
  driver.stopProfiler(dbhan, currentProfiler);
  currentProfiler = null;
}

async function handleSetIsolationLevel({ level }) {
  lastActivity = new Date().getTime();

  await waitConnected();
  const driver = requireEngineDriver(storedConnection);

  if (!driver.setTransactionIsolationLevel) {
    process.send({ msgtype: 'done', skipFinishedMessage: true });
    return;
  }

  if (driver.isolationLevels && level && !driver.isolationLevels.includes(level)) {
    process.send({
      msgtype: 'info',
      info: {
        message: `Isolation level "${level}" is not supported by this driver. Supported levels: ${driver.isolationLevels.join(', ')}`,
        severity: 'error',
      },
    });
    process.send({ msgtype: 'done', skipFinishedMessage: true });
    return;
  }

  executingScripts++;
  try {
    await driver.setTransactionIsolationLevel(dbhan, level);
    process.send({ msgtype: 'done', controlCommand: 'setIsolationLevel' });
  } finally {
    executingScripts--;
  }
}

async function handleExecuteControlCommand({ command }) {
  lastActivity = new Date().getTime();

  await waitConnected();
  const driver = requireEngineDriver(storedConnection);

  if (command == 'commitTransaction' && !allowExecuteCustomScript(storedConnection, driver)) {
    process.send({
      msgtype: 'info',
      info: {
        message: 'Connection is read-only',
        severity: 'error',
      },
    });
    process.send({ msgtype: 'done', skipFinishedMessage: true });
    return;
    //process.send({ msgtype: 'error', error: e.message });
  }

  executingScripts++;
  try {
    const dmp = driver.createDumper();
    switch (command) {
      case 'commitTransaction':
        await dmp.commitTransaction();
        break;
      case 'rollbackTransaction':
        await dmp.rollbackTransaction();
        break;
      case 'beginTransaction':
        await dmp.beginTransaction();
        break;
    }
    await driver.query(dbhan, dmp.s, { discardResult: true });
    process.send({ msgtype: 'done', controlCommand: command });
  } finally {
    executingScripts--;
  }
}

async function handleExecuteQuery({ sql, autoCommit, autoDetectCharts, limitRows, frontMatter, dbinfo }) {
  lastActivity = new Date().getTime();

  await waitConnected();
  const driver = requireEngineDriver(storedConnection);

  if (!allowExecuteCustomScript(storedConnection, driver)) {
    process.send({
      msgtype: 'info',
      info: {
        message: 'Connection is read-only',
        severity: 'error',
      },
    });
    process.send({ msgtype: 'done', skipFinishedMessage: true });
    return;
    //process.send({ msgtype: 'error', error: e.message });
  }

  executingScripts++;
  try {
    const queryStreamInfoHolder = {
      resultIndex: 0,
      canceled: false,
    };
    for (const sqlItem of splitQuery(sql, {
      ...driver.getQuerySplitterOptions('stream'),
      returnRichInfo: true,
    })) {
      await handleQueryStream(
        dbhan,
        driver,
        queryStreamInfoHolder,
        sqlItem,
        undefined,
        limitRows,
        frontMatter,
        autoDetectCharts,
        dbinfo
      );
      // const handler = new StreamHandler(resultIndex);
      // const stream = await driver.stream(systemConnection, sqlItem, handler);
      // handler.stream = stream;
      // resultIndex = handler.resultIndex;

      if (queryStreamInfoHolder.canceled) {
        break;
      }
    }
    process.send({ msgtype: 'done', autoCommit });
  } finally {
    executingScripts--;
  }
}

function validateQueryResultChangeSet(driver, changeSet) {
  if (!driver.databaseEngineTypes?.includes('sql') || !driver.supportsEditableQueryResults) {
    throw new Error('DBGM-00405 Editable query results are not supported by this driver');
  }
  if (changeSet?.inserts?.length > 0 || changeSet?.deletes?.length > 0) {
    throw new Error('DBGM-00406 Query result saving supports UPDATE operations only');
  }
  for (const update of changeSet?.updates || []) {
    if (!update.pureName) {
      throw new Error('DBGM-00407 Query result update is missing target table');
    }
    if (_.isEmpty(update.fields)) {
      throw new Error('DBGM-00408 Query result update is missing changed fields');
    }
    if (_.isEmpty(update.condition)) {
      throw new Error('DBGM-00409 Query result update is missing row condition');
    }
    if (Object.values(update.condition).some(value => value === null || value === undefined)) {
      throw new Error('DBGM-00410 Query result update has incomplete row condition');
    }
  }
}

async function handleSaveQueryResultData({ msgid, changeSet, sql, autoCommit }) {
  lastActivity = new Date().getTime();

  await waitConnected();
  const driver = requireEngineDriver(storedConnection);
  try {
    if (!allowExecuteCustomScript(storedConnection, driver)) {
      throw new Error('DBGM-00411 Connection is read-only');
    }
    validateQueryResultChangeSet(driver, changeSet);
    if (!sql) {
      const script = changeSetToSql({ ...changeSet, inserts: [], deletes: [] }, null, driver.dialect);
      if (script.some(command => command.commandType != 'update')) {
        throw new Error('DBGM-00412 Query result saving supports UPDATE operations only');
      }
      sql = scriptToSql(driver, script);
    }
    if (sql) {
      executingScripts++;
      try {
        await driver.script(dbhan, sql, { useTransaction: false });
        if (autoCommit) {
          const dmp = driver.createDumper();
          dmp.commitTransaction();
          await driver.query(dbhan, dmp.s, { discardResult: true });
        }
      } finally {
        executingScripts--;
      }
    }
    process.send({ msgtype: 'response', msgid, result: { state: 'ok' } });
  } catch (err) {
    process.send({
      msgtype: 'response',
      msgid,
      errorMessage: extractErrorMessage(err, 'DBGM-00413 Error saving query result data'),
    });
  }
}

async function handleExecuteReader({ jslid, sql, fileName }) {
  lastActivity = new Date().getTime();

  await waitConnected();

  const driver = requireEngineDriver(storedConnection);

  if (fileName) {
    sql = fs.readFileSync(fileName, 'utf-8');
  } else {
    if (!allowExecuteCustomScript(storedConnection, driver)) {
      process.send({ msgtype: 'done' });
      return;
    }
  }

  const writer = new QueryStreamTableWriter();
  writer.initializeFromReader(jslid);

  const reader = await driver.readQuery(dbhan, sql);

  let isFinished = false;
  const finishReader = () => {
    if (isFinished) return;
    isFinished = true;
    writer.close().then(() => {
      process.send({ msgtype: 'done' });
    });
  };

  reader.on('data', data => {
    if (isFinished) return;
    writer.rowFromReader(data);
  });
  reader.on('error', err => {
    process.send({
      msgtype: 'info',
      info: {
        message: extractErrorMessage(err),
        severity: 'error',
        time: new Date(),
      },
    });
    finishReader();
  });
  reader.on('end', finishReader);
}

function handlePing() {
  lastPing = new Date().getTime();
}

const messageHandlers = {
  connect: handleConnect,
  executeQuery: handleExecuteQuery,
  executeControlCommand: handleExecuteControlCommand,
  setIsolationLevel: handleSetIsolationLevel,
  executeReader: handleExecuteReader,
  saveQueryResultData: handleSaveQueryResultData,
  startProfiler: handleStartProfiler,
  stopProfiler: handleStopProfiler,
  ping: handlePing,
  // cancel: handleCancel,
};

async function handleMessage({ msgtype, ...other }) {
  const handler = messageHandlers[msgtype];
  await handler(other);
}

async function closeConnection() {
  if (!dbhan || !storedConnection) return;
  const driver = requireEngineDriver(storedConnection);
  await driver.close(dbhan);
}

function start() {
  setupGracefulShutdown(closeConnection);
  childProcessChecker();

  lastPing = new Date().getTime();

  setInterval(async () => {
    const time = new Date().getTime();
    if (time - lastPing > SESSION_PING_TIMEOUT_MS) {
      logger.info('DBGM-00045 Session not alive, exiting');
      await gracefulExit(0);
    }

    const useSessionTimeout =
      storedConnection && storedConnection.globalSettings
        ? extractBoolSettingsValue(storedConnection.globalSettings, 'session.autoClose', true)
        : false;
    const sessionTimeout =
      storedConnection && storedConnection.globalSettings
        ? extractIntSettingsValue(storedConnection.globalSettings, 'session.autoCloseTimeout', 15, 1, 120)
        : 15;
    if (
      useSessionTimeout &&
      time - lastActivity > sessionTimeout * 60 * 1000 &&
      !currentProfiler &&
      executingScripts == 0
    ) {
      logger.info('DBGM-00046 Session not active, exiting');
      await gracefulExit(0);
    }
  }, 10 * 1000);

  process.on('message', async message => {
    if (isCloseMessage(message)) {
      await gracefulExit(0);
      return;
    }
    if (handleProcessCommunication(message)) return;
    // connection is being closed, ignore further requests
    if (isShuttingDown()) return;
    try {
      await handleMessage(message);
    } catch (e) {
      process.send({
        msgtype: 'info',
        info: {
          message: e.message,
          severity: 'error',
        },
      });
      //process.send({ msgtype: 'error', error: e.message });
    }
  });
}

module.exports = { start };
