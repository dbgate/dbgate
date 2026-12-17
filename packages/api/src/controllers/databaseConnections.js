const connections = require('./connections');
const runners = require('./runners');
const archive = require('./archive');
const socket = require('../utility/socket');
const { fork } = require('child_process');
const {
  DatabaseAnalyser,
  computeDbDiffRows,
  getCreateObjectScript,
  getAlterDatabaseScript,
  generateDbPairingId,
  matchPairedObjects,
  extendDatabaseInfo,
  modelCompareDbDiffOptions,
  getLogger,
  extractErrorLogData,
  filterStructureBySchema,
  isCompositeDbName,
  serializeJsTypesForJsonStringify,
} = require('dbgate-tools');
const { html, parse } = require('diff2html');
const AsyncLock = require('async-lock');
const { handleProcessCommunication } = require('../utility/processComm');
const config = require('./config');
const fs = require('fs-extra');
const exportDbModel = require('../utility/exportDbModel');
const { archivedir, resolveArchiveFolder, uploadsdir } = require('../utility/directories');
const path = require('path');
const importDbModel = require('../utility/importDbModel');
const requireEngineDriver = require('../utility/requireEngineDriver');
const generateDeploySql = require('../shell/generateDeploySql');
const { createTwoFilesPatch } = require('diff');
const diff2htmlPage = require('../utility/diff2htmlPage');
const processArgs = require('../utility/processArgs');
const {
  testConnectionPermission,
  hasPermission,
  loadPermissionsFromRequest,
  loadTablePermissionsFromRequest,
  getTablePermissionRole,
  loadDatabasePermissionsFromRequest,
  getDatabasePermissionRole,
  getTablePermissionRoleLevelIndex,
  testDatabaseRolePermission,
  testStandardPermission,
} = require('../utility/hasPermission');
const { MissingCredentialsError } = require('../utility/exceptions');
const pipeForkLogs = require('../utility/pipeForkLogs');
const crypto = require('crypto');
const loadModelTransform = require('../utility/loadModelTransform');
const exportDbModelSql = require('../utility/exportDbModelSql');
const axios = require('axios');
const { callTextToSqlApi, callCompleteOnCursorApi, callRefactorSqlQueryApi } = require('../utility/authProxy');
const { decryptConnection } = require('../utility/crypting');
const platformInfo = require('../utility/platformInfo');
const copySafeSqlClientScript = require('../utility/copySafeSqlClientScript');
const os = require('os');
const {
  checkSecureExportFilePath,
  checkSecureSqlDumpFilePath,
  writeExportFile,
  SecureExportWriteRefusedError,
  isValidRunId,
} = require('../utility/security');
const { checkJsonScriptAccess } = require('../utility/jsonScriptAccess');
const { claimSesidUser, getSesidUser, setJslidUser } = require('../utility/jslidOwners');
const { getSshTunnel } = require('../utility/sshTunnel');
const sessions = require('./sessions');
const jsldata = require('./jsldata');
const { sendToAuditLog } = require('../utility/auditlog');
const {
  extractConnectionSslParams,
  decryptCloudConnection,
  createConnectionHttpClient,
} = require('../utility/connectUtility');

const logger = getLogger('databaseConnections');

const lock = new AsyncLock();

function getRestoreUploadPath(inputFile, inputUploadName) {
  if (
    !inputFile ||
    !inputUploadName ||
    path.basename(inputUploadName) != inputUploadName ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(inputUploadName)
  ) {
    return null;
  }

  const uploadPath = path.join(uploadsdir(), inputUploadName);
  return path.resolve(inputFile) == path.resolve(uploadPath) ? uploadPath : null;
}

// The command line copied from the backup/restore tabs is shown to the user, who may be allowed to
// use the connection without being allowed to see its password (eg. mysqldump --password=...)
function maskPasswordInCommandLine(commandLine, password) {
  if (platformInfo.isElectron || !password) return commandLine;
  return commandLine.split(password).join('***');
}

function removeRestoreUpload(uploadPath) {
  if (!uploadPath) return;
  fs.unlink(uploadPath).catch(error => {
    if (error.code != 'ENOENT') {
      logger.warn(extractErrorLogData(error), 'DBGM-00248 Error removing temporary restore upload');
    }
  });
}

module.exports = {
  /** @type {import('dbgate-types').OpenedDatabaseConnection[]} */
  opened: [],
  closed: {},
  requests: {},

  async _init() {
    connections._closeAll = conid => this.closeAll(conid);
  },

  handle_structure(conid, database, { structure }) {
    const existing = this.opened.find(x => x.conid == conid && x.database == database);
    if (!existing) return;
    existing.structure = structure;
    socket.emitChanged('database-structure-changed', { conid, database });
  },
  handle_structureTime(conid, database, { analysedTime }) {
    const existing = this.opened.find(x => x.conid == conid && x.database == database);
    if (!existing) return;
    existing.analysedTime = analysedTime;
    socket.emitChanged(`database-status-changed`, { conid, database });
  },
  handle_version(conid, database, { version }) {
    const existing = this.opened.find(x => x.conid == conid && x.database == database);
    if (!existing) return;
    existing.serverVersion = version;
    socket.emitChanged(`database-server-version-changed`, { conid, database });
  },

  handle_error(conid, database, props) {
    const { error } = props;
    logger.error(`DBGM-00102 Error in database connection ${conid}, database ${database}: ${error}`);
    if (props?.msgid) {
      const [resolve, reject] = this.requests[props?.msgid];
      reject(error);
      delete this.requests[props?.msgid];
    }
  },
  handle_response(conid, database, { msgid, ...response }) {
    const [resolve, reject, additionalData] = this.requests[msgid] || [];
    if (resolve) {
      resolve(response);
      if (additionalData?.auditLogger) {
        additionalData?.auditLogger(response);
      }
    }
    delete this.requests[msgid];
  },
  handle_status(conid, database, { status }) {
    // console.log('HANDLE SET STATUS', status);
    const existing = this.opened.find(x => x.conid == conid && x.database == database);
    if (!existing) return;
    if (existing.status && status && existing.status.counter > status.counter) return;
    existing.status = status;
    socket.emitChanged(`database-status-changed`, { conid, database });
  },

  handle_ping() {},

  // session event handlers

  handle_info(conid, database, props) {
    const { sesid, info } = props;
    sessions.dispatchMessage(sesid, info);
  },

  handle_done(conid, database, props) {
    const { sesid } = props;
    socket.emitOwned(socket.sessionOwnerKey(sesid), `session-done-${sesid}`);
    sessions.dispatchMessage(sesid, 'Query execution finished');
  },

  handle_recordset(conid, database, props) {
    const { jslid, resultIndex } = props;
    setJslidUser(jslid, getSesidUser(props.sesid));
    socket.emitOwned(socket.sessionOwnerKey(props.sesid), `session-recordset-${props.sesid}`, { jslid, resultIndex });
  },

  handle_stats(conid, database, stats) {
    // the session query of single-connection drivers (executeSessionQuery) - stats without a
    // session have no owner, and are not sent to any stream
    jsldata.notifyChangedStats(stats, stats.sesid ? socket.sessionOwnerKey(stats.sesid) : undefined);
  },

  handle_initializeFile(conid, database, props) {
    const { jslid, sesid } = props;
    setJslidUser(jslid, getSesidUser(sesid));
    socket.emitOwned(socket.sessionOwnerKey(sesid), `session-initialize-file-${jslid}`);
  },

  // eval event handler
  handle_runnerDone(conid, database, props) {
    const { runid } = props;
    socket.emitOwned(socket.runnerOwnerKey(runid), `runner-done-${runid}`);
  },

  handle_progress(conid, database, progressData) {
    const { progressName } = progressData;
    const { name, runid } = progressName;
    socket.emitOwned(socket.runnerOwnerKey(runid), `runner-progress-${runid}`, { ...progressData, progressName: name });
  },

  handle_copyStreamError(conid, database, { copyStreamError }) {
    const { progressName } = copyStreamError;
    const runid = progressName?.runid;
    logger.error({ conid, database, copyStreamError }, 'DBGM-00249 Error in database connection copy stream');
    if (!runid) return;
    if (copyStreamError.dbgateCopyStreamErrorReported) return;
    socket.emitOwned(socket.runnerOwnerKey(runid), `runner-progress-${runid}`, {
      progressName: progressName?.name,
      status: 'error',
      errorMessage: copyStreamError.message,
    });
    socket.emitOwned(socket.runnerOwnerKey(runid), `runner-done-${runid}`);
  },

  async ensureOpened(conid, database) {
    return lock.acquire(`${conid}/${database}`, async () => {
      const existing = this.opened.find(x => x.conid == conid && x.database == database);
      if (existing) return existing;
      const connection = await connections.getCore({ conid });
      if (!connection) {
        throw new Error(`databaseConnections: Connection with conid="${conid}" not found`);
      }

      if (connection.engine?.endsWith('@rest')) {
        return { isApiConnection: true };
      }

      if (connection.passwordMode == 'askPassword' || connection.passwordMode == 'askUser') {
        throw new MissingCredentialsError({ conid, passwordMode: connection.passwordMode });
      }
      if (connection.useRedirectDbLogin) {
        throw new MissingCredentialsError({ conid, redirectToDbLogin: true });
      }
      const globalSettings = await config.getSettings();
      const subprocess = fork(
        global['API_PACKAGE'] || process.argv[1],
        [
          '--is-forked-api',
          '--start-process',
          'databaseConnectionProcess',
          ...processArgs.getPassArgs(),
          // ...process.argv.slice(3),
        ],
        {
          env: {
            ...process.env,
            NODE_NO_WARNINGS: globalSettings?.['behaviour.useDiagnosticTools'] === true ? '0' : '1',
          },
          stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        }
      );
      pipeForkLogs(subprocess);
      const lastClosed = this.closed[`${conid}/${database}`];
      const initialStatusName =
        !lastClosed && !(connection.useSeparateSchemas && !isCompositeDbName(database)) ? 'loadStructure' : 'pending';
      const newOpened = {
        conid,
        database,
        subprocess,
        structure: lastClosed ? lastClosed.structure : DatabaseAnalyser.createEmptyStructure(),
        serverVersion: lastClosed ? lastClosed.serverVersion : null,
        connection,
        status: { name: initialStatusName },
      };
      this.opened.push(newOpened);
      subprocess.on('message', message => {
        // @ts-ignore
        const { msgtype } = message;
        if (handleProcessCommunication(message, subprocess)) return;
        if (newOpened.disconnected) return;
        const funcName = `handle_${msgtype}`;
        if (!this[funcName]) {
          logger.error(`DBGM-00104 Unknown message type ${msgtype} from subprocess databaseConnectionProcess`);
          return;
        }

        this[funcName](conid, database, message);
      });
      subprocess.on('exit', () => {
        if (newOpened.disconnected) return;
        this.close(conid, database, false, newOpened);
      });
      subprocess.on('error', err => {
        logger.error(extractErrorLogData(err), 'DBGM-00114 Error in database connection subprocess');
        if (newOpened.disconnected) return;
        this.close(conid, database, false, newOpened);
      });

      const connectMessage = serializeJsTypesForJsonStringify({
        msgtype: 'connect',
        connection: { ...connection, database },
        structure: lastClosed ? lastClosed.structure : null,
        globalSettings,
      });
      subprocess.send(connectMessage);
      return newOpened;
    });
  },

  async ensureStructureLoaded(conid, database) {
    const conn = await this.ensureOpened(conid, database);
    if (conn.isApiConnection || !conn.subprocess) {
      return conn.structure ?? {};
    }
    const response = await this.sendRequest(conn, { msgtype: 'getStructure' });
    return response.structure ?? conn.structure ?? {};
  },

  /** @param {import('dbgate-types').OpenedDatabaseConnection} conn */
  sendRequest(conn, message, additionalData = {}) {
    const msgid = crypto.randomUUID();
    const promise = new Promise((resolve, reject) => {
      this.requests[msgid] = [resolve, reject, additionalData, conn.conid, conn.database];
      try {
        const serializedMessage = serializeJsTypesForJsonStringify({ msgid, ...message });
        conn.subprocess.send(serializedMessage);
      } catch (err) {
        logger.error(extractErrorLogData(err), 'DBGM-00115 Error sending request do process');
        this.close(conn.conid, conn.database);
      }
    });
    return promise;
  },

  // runs any SQL from the client (the AI agent's SQL tool), like sessions/execute-query
  queryData_access: {
    permission: 'dbops/query',
    connection: 'conid',
    database: 'database',
    databaseRole: 'run_script',
  },

  queryData_meta: true,
  async queryData({ conid, database, sql }, req) {
    await testConnectionPermission(conid, req);
    logger.info({ conid, database, sql }, 'DBGM-00007 Processing query');
    const opened = await this.ensureOpened(conid, database);
    // if (opened && opened.status && opened.status.name == 'error') {
    //   return opened.status;
    // }
    const res = await this.sendRequest(opened, { msgtype: 'queryData', sql });
    return res;
  },

  async queryServerChatData({ conid, database, sql }) {
    const opened = await this.ensureOpened(conid, database);
    return this.sendRequest(opened, { msgtype: 'serverChatQueryData', sql });
  },

  sqlSelect_access: 'self',

  sqlSelect_meta: true,
  async sqlSelect({ conid, database, select, commandTimeout, auditLogSessionGroup }, req) {
    await testConnectionPermission(conid, req);
    const opened = await this.ensureOpened(conid, database);
    const res = await this.sendRequest(
      opened,
      { msgtype: 'sqlSelect', select, commandTimeout },
      {
        auditLogger:
          auditLogSessionGroup && select?.from?.name?.pureName
            ? response => {
                sendToAuditLog(req, {
                  category: 'dbop',
                  component: 'DatabaseConnectionsController',
                  event: 'sql.select',
                  action: 'select',
                  severity: 'info',
                  conid,
                  database,
                  schemaName: select?.from?.name?.schemaName,
                  pureName: select?.from?.name?.pureName,
                  sumint1: response?.rows?.length,
                  sessionParam: `${conid}::${database}::${select?.from?.name?.schemaName || '0'}::${
                    select?.from?.name?.pureName
                  }`,
                  sessionGroup: auditLogSessionGroup,
                  message: `Loaded table data from ${select?.from?.name?.pureName}`,
                });
              }
            : null,
      }
    );
    return res;
  },

  runScript_access: 'self',

  runScript_meta: true,
  async runScript({ conid, database, sql, useTransaction, logMessage }, req) {
    const loadedPermissions = await loadPermissionsFromRequest(req);
    await testConnectionPermission(conid, req, loadedPermissions);
    await testDatabaseRolePermission(conid, database, 'run_script', req);
    logger.info({ conid, database, sql }, 'DBGM-00008 Processing script');
    const opened = await this.ensureOpened(conid, database);
    sendToAuditLog(req, {
      category: 'dbop',
      component: 'DatabaseConnectionsController',
      event: 'sql.runscript',
      action: 'runscript',
      severity: 'info',
      conid,
      database,
      detail: sql,
      message: logMessage || `Running SQL script`,
    });

    const res = await this.sendRequest(opened, { msgtype: 'runScript', sql, useTransaction });
    return res;
  },

  runOperation_access: { connection: 'conid', database: 'database', databaseRole: 'run_script' },

  runOperation_meta: true,
  async runOperation({ conid, database, operation, useTransaction }, req) {
    await testConnectionPermission(conid, req);
    logger.info({ conid, database, operation }, 'DBGM-00009 Processing operation');

    sendToAuditLog(req, {
      category: 'dbop',
      component: 'DatabaseConnectionsController',
      event: 'sql.runoperation',
      action: operation.type,
      severity: 'info',
      conid,
      database,
      detail: operation,
      message: `Running DB operation: ${operation.type}`,
    });

    const opened = await this.ensureOpened(conid, database);
    const res = await this.sendRequest(opened, { msgtype: 'runOperation', operation, useTransaction });
    return res;
  },

  collectionData_access: 'self',

  collectionData_meta: true,
  async collectionData({ conid, database, options, commandTimeout, auditLogSessionGroup }, req) {
    await testConnectionPermission(conid, req);
    const opened = await this.ensureOpened(conid, database);
    if (commandTimeout && options) {
      options.commandTimeout = commandTimeout;
    }
    const res = await this.sendRequest(
      opened,
      { msgtype: 'collectionData', options },
      {
        auditLogger:
          auditLogSessionGroup && options?.pureName
            ? response => {
                sendToAuditLog(req, {
                  category: 'dbop',
                  component: 'DatabaseConnectionsController',
                  event: 'nosql.collectionData',
                  action: 'select',
                  severity: 'info',
                  conid,
                  database,
                  pureName: options?.pureName,
                  sumint1: response?.result?.rows?.length,
                  sessionParam: `${conid}::${database}::${options?.pureName}`,
                  sessionGroup: auditLogSessionGroup,
                  message: `Loaded collection data ${options?.pureName}`,
                });
              }
            : null,
      }
    );
    return res.result || null;
  },

  async loadDataCore(msgtype, { conid, database, ...args }, req) {
    await testConnectionPermission(conid, req);
    const opened = await this.ensureOpened(conid, database);
    const res = await this.sendRequest(opened, { msgtype, ...args });
    if (res.errorMessage) {
      console.error(res.errorMessage);

      return {
        errorMessage: res.errorMessage,
      };
    }
    return res.result || null;
  },

  schemaList_access: { connection: 'conid', database: 'database', databaseRole: 'view' },

  schemaList_meta: true,
  async schemaList({ conid, database }, req) {
    await testConnectionPermission(conid, req);
    return this.loadDataCore('schemaList', { conid, database });
  },

  dispatchDatabaseChangedEvent_access: { connection: 'conid' },

  dispatchDatabaseChangedEvent_meta: true,
  dispatchDatabaseChangedEvent({ event, conid, database }) {
    socket.emitChanged(event, { conid, database });
    return null;
  },

  dispatchRedisKeysChanged_access: { connection: 'conid' },

  dispatchRedisKeysChanged_meta: true,
  dispatchRedisKeysChanged({ conid, database }) {
    socket.emit(`redis-keys-changed-${conid}-${database}`);
    return null;
  },

  loadKeys_access: { connection: 'conid', database: 'database', databaseRole: 'view' },

  loadKeys_meta: true,
  async loadKeys({ conid, database, root, filter, limit }, req) {
    await testConnectionPermission(conid, req);
    return this.loadDataCore('loadKeys', { conid, database, root, filter, limit });
  },

  scanKeys_access: { connection: 'conid', database: 'database', databaseRole: 'view' },

  scanKeys_meta: true,
  async scanKeys({ conid, database, root, pattern, cursor, count }, req) {
    await testConnectionPermission(conid, req);
    return this.loadDataCore('scanKeys', { conid, database, root, pattern, cursor, count });
  },

  exportKeys_access: { connection: 'conid', database: 'database', databaseRole: 'read_content' },

  exportKeys_meta: true,
  async exportKeys({ conid, database, options }, req) {
    await testConnectionPermission(conid, req);
    return this.loadDataCore('exportKeys', { conid, database, options });
  },

  loadKeyInfo_access: { connection: 'conid', database: 'database', databaseRole: 'read_content' },

  loadKeyInfo_meta: true,
  async loadKeyInfo({ conid, database, key }, req) {
    await testConnectionPermission(conid, req);
    return this.loadDataCore('loadKeyInfo', { conid, database, key });
  },

  loadKeyTableRange_access: { connection: 'conid', database: 'database', databaseRole: 'read_content' },

  loadKeyTableRange_meta: true,
  async loadKeyTableRange({ conid, database, key, cursor, count }, req) {
    await testConnectionPermission(conid, req);
    return this.loadDataCore('loadKeyTableRange', { conid, database, key, cursor, count });
  },

  loadFieldValues_access: 'self',

  loadFieldValues_meta: true,
  async loadFieldValues({ conid, database, schemaName, pureName, field, search, dataType }, req) {
    await testConnectionPermission(conid, req);
    return this.loadDataCore('loadFieldValues', { conid, database, schemaName, pureName, field, search, dataType });
  },

  callMethod_access: { connection: 'conid', database: 'database', databaseRole: 'write_data' },

  callMethod_meta: true,
  async callMethod({ conid, database, method, args }, req) {
    await testConnectionPermission(conid, req);
    return this.loadDataCore('callMethod', { conid, database, method, args });

    // const opened = await this.ensureOpened(conid, database);
    // const res = await this.sendRequest(opened, { msgtype: 'callMethod', method, args });
    // if (res.errorMessage) {
    //   console.error(res.errorMessage);
    // }
    // return res.result || null;
  },

  updateCollection_access: 'self',

  updateCollection_meta: true,
  async updateCollection({ conid, database, changeSet }, req) {
    await testConnectionPermission(conid, req);

    const opened = await this.ensureOpened(conid, database);
    const res = await this.sendRequest(opened, { msgtype: 'updateCollection', changeSet });
    if (res.errorMessage) {
      return {
        errorMessage: res.errorMessage,
      };
    }
    return res.result || null;
  },

  saveTableData_access: 'self',

  saveTableData_meta: true,
  async saveTableData({ conid, database, changeSet }, req) {
    await testConnectionPermission(conid, req);

    const databasePermissions = await loadDatabasePermissionsFromRequest(req);
    const tablePermissions = await loadTablePermissionsFromRequest(req);
    const databasePermissionRole = getDatabasePermissionRole(conid, database, databasePermissions);
    const fieldsAndRoles = [
      [changeSet.inserts, 'create_update_delete'],
      [changeSet.deletes, 'create_update_delete'],
      [changeSet.updates, 'update_only'],
    ];
    for (const [operations, requiredRole] of fieldsAndRoles) {
      for (const operation of operations) {
        const role = getTablePermissionRole(
          conid,
          database,
          'tables',
          operation.schemaName,
          operation.pureName,
          tablePermissions,
          databasePermissionRole
        );
        if (getTablePermissionRoleLevelIndex(role) < getTablePermissionRoleLevelIndex(requiredRole)) {
          throw new Error('DBGM-00262 Permission not granted');
        }
      }
    }

    const opened = await this.ensureOpened(conid, database);
    const res = await this.sendRequest(opened, { msgtype: 'saveTableData', changeSet });
    if (res.errorMessage) {
      return {
        errorMessage: res.errorMessage,
      };
    }
    return res.result || null;
  },

  saveQueryResultData_access: 'self',

  saveQueryResultData_meta: true,
  async saveQueryResultData({ conid, database, changeSet, sql }, req) {
    await testConnectionPermission(conid, req);
    await testDatabaseRolePermission(conid, database, 'run_script', req);

    const opened = await this.ensureOpened(conid, database);
    const res = await this.sendRequest(opened, { msgtype: 'saveQueryResultData', changeSet, sql });
    if (res.errorMessage) {
      return {
        errorMessage: res.errorMessage,
      };
    }
    return res.result || { state: 'ok' };
  },

  multiCallMethod_access: { connection: 'conid', database: 'database', databaseRole: 'write_data' },

  multiCallMethod_meta: true,
  async multiCallMethod({ conid, database, callList }, req) {
    await testConnectionPermission(conid, req);

    const opened = await this.ensureOpened(conid, database);
    const res = await this.sendRequest(opened, { msgtype: 'multiCallMethod', callList });
    if (res.errorMessage) {
      return {
        errorMessage: res.errorMessage,
      };
    }
    return res.result || null;
  },

  status_access: 'self',

  status_meta: true,
  async status({ conid, database }, req) {
    if (!conid) {
      return {
        name: 'error',
        message: 'No connection',
      };
    }
    await testConnectionPermission(conid, req);
    const existing = this.opened.find(x => x.conid == conid && x.database == database);
    if (existing) {
      return {
        ...existing.status,
        analysedTime: existing.analysedTime,
      };
    }
    const lastClosed = this.closed[`${conid}/${database}`];
    if (lastClosed) {
      return {
        ...lastClosed.status,
        analysedTime: lastClosed.analysedTime,
      };
    }
    return {
      name: 'error',
      message: 'Not connected',
    };
  },

  ping_access: 'self',

  ping_meta: true,
  async ping({ conid, database }, req) {
    await testConnectionPermission(conid, req);
    let existing = this.opened.find(x => x.conid == conid && x.database == database);

    if (existing) {
      try {
        existing.subprocess.send({ msgtype: 'ping' });
      } catch (err) {
        logger.error(extractErrorLogData(err), 'DBGM-00116 Error pinging DB connection');
        this.close(conid, database);

        return {
          status: 'error',
          message: 'Ping failed',
        };
      }
    } else {
      // @ts-ignore
      existing = await this.ensureOpened(conid, database);
    }

    return {
      status: 'ok',
      connectionStatus: existing ? existing.status : null,
    };
  },

  pingDatabases_access: 'user',

  pingDatabases_meta: true,
  async pingDatabases({ databases }, req) {
    if (!databases || !Array.isArray(databases)) return { status: 'ok' };
    for (const { conid, database } of databases) {
      if (!conid || !database) continue;
      const existing = this.opened.find(x => x.conid == conid && x.database == database);
      if (existing) {
        try {
          existing.subprocess.send({ msgtype: 'ping' });
        } catch (err) {
          logger.error(extractErrorLogData(err), 'DBGM-00308 Error pinging DB connection');
          this.close(conid, database);
        }
      }
    }
    return { status: 'ok' };
  },

  refresh_access: 'self',

  refresh_meta: true,
  async refresh({ conid, database, keepOpen }, req) {
    await testConnectionPermission(conid, req);
    if (!keepOpen) this.close(conid, database);

    await this.ensureOpened(conid, database);
    return { status: 'ok' };
  },

  syncModel_access: 'self',

  syncModel_meta: true,
  async syncModel({ conid, database, isFullRefresh }, req) {
    if (conid == '__model') {
      socket.emitChanged('database-structure-changed', { conid, database });
      return { status: 'ok' };
    }

    await testConnectionPermission(conid, req);
    const conn = await this.ensureOpened(conid, database);
    conn.subprocess.send({ msgtype: 'syncModel', isFullRefresh });
    return { status: 'ok' };
  },

  close(conid, database, kill = true, onlyOpened = undefined) {
    const existing = this.opened.find(x => x.conid == conid && x.database == database);
    if (onlyOpened && existing != onlyOpened) {
      // subprocess of an entry which is no longer current exited - keep the current connection untouched
      onlyOpened.disconnected = true;
      return;
    }
    if (existing) {
      existing.disconnected = true;
      if (kill) {
        try {
          existing.subprocess.kill();
        } catch (err) {
          logger.error(extractErrorLogData(err), 'DBGM-00117 Error killing subprocess');
        }
      }
      this.opened = this.opened.filter(x => x.conid != conid || x.database != database);
      this.closed[`${conid}/${database}`] = {
        status: {
          ...existing.status,
          name: 'error',
        },
        structure: existing.structure,
      };
      socket.emitChanged(`database-status-changed`, { conid, database });

      // Reject all pending requests for this connection
      for (const [msgid, entry] of Object.entries(this.requests)) {
        const [resolve, reject, additionalData, reqConid, reqDatabase] = entry;
        if (reqConid === conid && reqDatabase === database) {
          reject('DBGM-00309 Database connection closed');
          delete this.requests[msgid];
        }
      }
    }
  },

  closeAll(conid, kill = true) {
    for (const existing of this.opened.filter(x => x.conid == conid)) {
      this.close(conid, existing.database, kill);
    }
  },

  disconnect_access: 'self',

  disconnect_meta: true,
  async disconnect({ conid, database }, req) {
    await testConnectionPermission(conid, req);
    await this.close(conid, database, true);
    return { status: 'ok' };
  },

  structure_access: 'self',

  structure_meta: true,
  async structure({ conid, database, modelTransFile = null }, req) {
    if (!conid || !database) {
      return {};
    }
    const loadedPermissions = await loadPermissionsFromRequest(req);

    await testConnectionPermission(conid, req, loadedPermissions);
    if (conid == '__model') {
      // the model is a folder of YAML/SQL files; in the web app only archive folders, not any
      // server path (this is also reached from the diff report, without a request)
      if (!platformInfo.isElectron && !(typeof database == 'string' && database.startsWith('archive:'))) {
        throw new Error('DBGM-00000 Model must be an archive folder');
      }
      const model = await importDbModel(database);
      const trans = await loadModelTransform(modelTransFile);
      return trans ? trans(model) : model;
    }

    const opened = await this.ensureOpened(conid, database);

    sendToAuditLog(req, {
      category: 'dbop',
      component: 'DatabaseConnectionsController',
      action: 'structure',
      event: 'dbStructure.get',
      severity: 'info',
      conid,
      database,
      sessionParam: `${conid}::${database}`,
      sessionGroup: 'getStructure',
      message: `Loaded database structure for ${database}`,
    });

    if (process.env.STORAGE_DATABASE && !hasPermission(`all-tables`, loadedPermissions)) {
      // filter databases by permissions
      const tablePermissions = await loadTablePermissionsFromRequest(req);
      const databasePermissions = await loadDatabasePermissionsFromRequest(req);
      const databasePermissionRole = getDatabasePermissionRole(conid, database, databasePermissions);

      function applyTablePermissionRole(list, objectTypeField) {
        const res = [];
        for (const item of list ?? []) {
          const tablePermissionRole = getTablePermissionRole(
            conid,
            database,
            objectTypeField,
            item.schemaName,
            item.pureName,
            tablePermissions,
            databasePermissionRole
          );
          if (tablePermissionRole != 'deny') {
            res.push({
              ...item,
              tablePermissionRole,
            });
          }
        }
        return res;
      }

      const res = {
        ...opened.structure,
        tables: applyTablePermissionRole(opened.structure.tables, 'tables'),
        views: applyTablePermissionRole(opened.structure.views, 'views'),
        procedures: applyTablePermissionRole(opened.structure.procedures, 'procedures'),
        functions: applyTablePermissionRole(opened.structure.functions, 'functions'),
        triggers: applyTablePermissionRole(opened.structure.triggers, 'triggers'),
        collections: applyTablePermissionRole(opened.structure.collections, 'collections'),
      };
      return res;
    }

    return opened.structure;
    // const existing = this.opened.find((x) => x.conid == conid && x.database == database);
    // if (existing) return existing.status;
    // return {
    //   name: 'error',
    //   message: 'Not connected',
    // };
  },

  serverVersion_access: 'self',

  serverVersion_meta: true,
  async serverVersion({ conid, database }, req) {
    if (!conid) {
      return null;
    }
    await testConnectionPermission(conid, req);
    if (!conid) return null;
    const opened = await this.ensureOpened(conid, database);
    return opened.serverVersion || null;
  },

  sqlPreview_access: {
    permission: 'dbops/sql-generator',
    connection: 'conid',
    database: 'database',
    databaseRole: 'view',
  },

  sqlPreview_meta: true,
  async sqlPreview({ conid, database, objects, options }, req) {
    await testConnectionPermission(conid, req);
    // wait for structure
    await this.structure({ conid, database });

    const opened = await this.ensureOpened(conid, database);
    const res = await this.sendRequest(opened, { msgtype: 'sqlPreview', objects, options });
    return res;
  },

  exportModel_access: {
    permission: ['dbops/model/view', 'archive/write'],
    connection: 'conid',
    database: 'database',
    databaseRole: 'view',
  },

  exportModel_meta: true,
  async exportModel({ conid, database, outputFolder, schema }, req) {
    await testConnectionPermission(conid, req);
    // a folder anywhere on the disk can be chosen only in the desktop app; the web app exports
    // into the archive
    if (!platformInfo.isElectron && !outputFolder?.startsWith('archive:')) {
      throw new Error('DBGM-00000 The model can be exported only to an archive folder');
    }

    const realFolder = outputFolder.startsWith('archive:')
      ? resolveArchiveFolder(outputFolder.substring('archive:'.length))
      : outputFolder;

    const model = await this.structure({ conid, database });
    const filteredModel = schema ? filterStructureBySchema(model, schema) : model;
    await exportDbModel(extendDatabaseInfo(filteredModel), realFolder);

    if (outputFolder.startsWith('archive:')) {
      socket.emitChanged(`archive-files-changed`, { folder: outputFolder.substring('archive:'.length) });
    }
    return { status: 'ok' };
  },

  exportModelSql_access: {
    permission: 'dbops/model/view',
    connection: 'conid',
    database: 'database',
    databaseRole: 'view',
  },

  exportModelSql_meta: true,
  async exportModelSql({ conid, database, outputFolder, outputFile, schema }, req) {
    await testConnectionPermission(conid, req);
    // in the web app the SQL file is written to the uploads folder and downloaded from there;
    // folders are chosen only in the desktop app
    if (!platformInfo.isElectron && (outputFolder || !checkSecureExportFilePath(outputFile))) {
      throw new Error('DBGM-00000 Refused export write outside managed data directories');
    }

    const connection = await connections.getCore({ conid });
    const driver = requireEngineDriver(connection);

    const model = await this.structure({ conid, database });
    const filteredModel = schema ? filterStructureBySchema(model, schema) : model;
    await exportDbModelSql(extendDatabaseInfo(filteredModel), driver, outputFolder, outputFile);

    return { status: 'ok' };
  },

  generateDeploySql_access: { connection: 'conid', database: 'database', databaseRole: 'view' },

  generateDeploySql_meta: true,
  async generateDeploySql({ conid, database, archiveFolder }, req) {
    await testConnectionPermission(conid, req);
    const opened = await this.ensureOpened(conid, database);
    const res = await this.sendRequest(opened, {
      msgtype: 'generateDeploySql',
      modelFolder: resolveArchiveFolder(archiveFolder),
    });
    return res;

    // const connection = await connections.get({ conid });
    // return generateDeploySql({
    //   connection,
    //   analysedStructure: await this.structure({ conid, database }),
    //   modelFolder: resolveArchiveFolder(archiveFolder),
    // });

    // const deployedModel = generateDbPairingId(await importDbModel(path.join(archivedir(), archiveFolder)));
    // const currentModel = generateDbPairingId(await this.structure({ conid, database }));
    // const currentModelPaired = matchPairedObjects(deployedModel, currentModel);
    // const connection = await connections.get({ conid });
    // const driver = requireEngineDriver(connection);
    // const { sql } = getAlterDatabaseScript(currentModelPaired, deployedModel, {}, deployedModel, driver);
    // return {
    //   deployedModel,
    //   currentModel,
    //   currentModelPaired,
    //   sql,
    // };
    // return sql;
  },
  // runCommand_meta: true,
  // async runCommand({ conid, database, sql }) {
  //   console.log(`Running SQL command , conid=${conid}, database=${database}, sql=${sql}`);
  //   const opened = await this.ensureOpened(conid, database);
  //   const res = await this.sendRequest(opened, { msgtype: 'queryData', sql });
  //   return res;
  // },

  async getUnifiedDiff({ sourceConid, sourceDatabase, targetConid, targetDatabase }, req) {
    const dbDiffOptions = sourceConid == '__model' ? modelCompareDbDiffOptions : {};

    // with the request, structure leaves out the tables the caller may not see (Team Premium);
    // a model is an archive folder, not a database with permissions
    const loadStructure = (conid, database) => this.structure({ conid, database }, conid == '__model' ? undefined : req);
    const sourceDb = generateDbPairingId(extendDatabaseInfo(await loadStructure(sourceConid, sourceDatabase)));
    const targetDb = generateDbPairingId(extendDatabaseInfo(await loadStructure(targetConid, targetDatabase)));
    // const sourceConnection = await connections.getCore({conid:sourceConid})
    const connection = await connections.getCore({ conid: targetConid });
    const driver = requireEngineDriver(connection);
    const targetDbPaired = matchPairedObjects(sourceDb, targetDb, dbDiffOptions);
    const diffRows = computeDbDiffRows(sourceDb, targetDbPaired, dbDiffOptions, driver);

    // console.log('sourceDb', sourceDb);
    // console.log('targetDb', targetDb);
    // console.log('sourceConid, sourceDatabase', sourceConid, sourceDatabase);

    let res = '';
    for (const row of diffRows) {
      // console.log('PAIR', row.source && row.source.pureName, row.target && row.target.pureName);
      const unifiedDiff = createTwoFilesPatch(
        (row.target && row.target.pureName) || '',
        (row.source && row.source.pureName) || '',
        getCreateObjectScript(row.target, driver),
        getCreateObjectScript(row.source, driver),
        '',
        ''
      );
      res += unifiedDiff;
    }
    return res;
  },

  generateDbDiffReport_access: 'self',

  generateDbDiffReport_meta: true,
  async generateDbDiffReport({ filePath, sourceConid, sourceDatabase, targetConid, targetDatabase }, req) {
    // the report contains the structure of both databases
    await testStandardPermission('dbops/model/compare', req);
    for (const [conid, database] of [
      [sourceConid, sourceDatabase],
      [targetConid, targetDatabase],
    ]) {
      if (conid == '__model') continue;
      await testConnectionPermission(conid, req);
      await testDatabaseRolePermission(conid, database, 'view', req);
    }
    if (!platformInfo.isElectron && !checkSecureExportFilePath(filePath)) {
      logger.warn({ filePath }, 'DBGM-00000 Refused export write outside managed data directories');
      return false;
    }

    const unifiedDiff = await this.getUnifiedDiff({ sourceConid, sourceDatabase, targetConid, targetDatabase }, req);

    const diffJson = parse(unifiedDiff);
    // $: diffHtml = html(diffJson, { outputFormat: 'side-by-side', drawFileList: false });
    const diffHtml = html(diffJson, { outputFormat: 'side-by-side' });

    try {
      await writeExportFile(filePath, diff2htmlPage(diffHtml), { noFollow: !platformInfo.isElectron });
    } catch (err) {
      if (!(err instanceof SecureExportWriteRefusedError)) throw err;
      logger.warn({ filePath }, 'DBGM-00000 Refused export write outside managed data directories');
      return false;
    }

    return true;
  },

  // Not an API route: nothing calls it, and it checked no permission (it sends the structure of any
  // opened database to the AI service)
  async textToSql({ conid, database, text, dialect }) {
    const existing = this.opened.find(x => x.conid == conid && x.database == database);
    const { structure } = existing || {};
    if (!structure) return { errorMessage: 'No database structure' };

    const res = await callTextToSqlApi(text, structure, dialect);

    if (!res?.sql) {
      return { errorMessage: 'No SQL generated' };
    }

    return res;
  },

  // Not an API route: nothing calls it, and it checked no permission (it sends the structure of any
  // opened database to the AI service)
  async completeOnCursor({ conid, database, text, dialect, line }) {
    const existing = this.opened.find(x => x.conid == conid && x.database == database);
    const { structure } = existing || {};
    if (!structure) return { errorMessage: 'No database structure' };
    const res = await callCompleteOnCursorApi(text, structure, dialect, line);

    if (!res?.variants) {
      return { errorMessage: 'No SQL generated' };
    }

    return res;
  },

  // Not an API route: nothing calls it, and it checked no permission (it sends the structure of any
  // opened database to the AI service)
  async refactorSqlQuery({ conid, database, query, task, dialect }) {
    const existing = this.opened.find(x => x.conid == conid && x.database == database);
    const { structure } = existing || {};
    if (!structure) return { errorMessage: 'No database structure' };
    const res = await callRefactorSqlQueryApi(query, task, structure, dialect);

    if (!res?.sql) {
      return { errorMessage: 'No SQL generated' };
    }

    return res;
  },

  async getNativeOpCommandArgs(
    command,
    { conid, database, outputFile, inputFile, options, selectedTables, skippedTables, argsFormat }
  ) {
    const { connection, driver, externalTools } = await this.getNativeOpContext(conid);
    const capability = command == 'backup' ? 'supportsNativeBackup' : 'supportsNativeRestore';
    if (!driver[capability]) {
      throw new Error(`DBGM-00250 The selected database driver does not support native ${command}`);
    }

    return {
      ...(command == 'backup'
        ? driver.backupDatabaseCommand(
            connection,
            { outputFile, database, options, selectedTables, skippedTables, argsFormat },
            // @ts-ignore
            externalTools
          )
        : driver.restoreDatabaseCommand(
            connection,
            { inputFile, database, options, argsFormat },
            // @ts-ignore
            externalTools
          )),
      transformMessage: driver.transformNativeCommandMessage
        ? message => driver.transformNativeCommandMessage(message, command)
        : null,
    };
  },

  // Backup dumps the whole database and restore runs the dump against it, both with the
  // connection's stored credentials. These are the permissions the UI asks for before it offers
  // either action, plus the database role the operation amounts to.
  async testNativeOpPermission(command, conid, database, req) {
    await testConnectionPermission(conid, req);
    if (command == 'backup') {
      await testStandardPermission('dbops/sql-dump/export', req);
      await testDatabaseRolePermission(conid, database, 'read_content', req);
    } else {
      await testStandardPermission('dbops/sql-dump/import', req);
      await testDatabaseRolePermission(conid, database, 'run_script', req);
      const connection = await connections.getCore({ conid });
      if (connection?.isReadOnly) {
        throw new Error('DBGM-00000 Connection is read-only');
      }
    }
  },

  // In the web app the dump file must be in the SQL files folder, or be the upload being restored
  testNativeOpFilePath(filePath, restoreUploadPath) {
    if (platformInfo.isElectron || restoreUploadPath) return;
    if (!checkSecureSqlDumpFilePath(filePath)) {
      throw new Error('DBGM-00000 The backup file must be in the SQL files folder');
    }
  },

  async getNativeOpContext(conid) {
    const sourceConnection = await connections.getCore({ conid });
    // Connections stored in a cloud folder are encrypted with the folder key, not the local one.
    const connection = sourceConnection?._id?.startsWith('cloud://')
      ? { ...(await decryptCloudConnection(sourceConnection)) }
      : { ...decryptConnection(sourceConnection) };
    const driver = requireEngineDriver(connection);

    if (!connection.port && driver.defaultPort) {
      connection.port = driver.defaultPort.toString();
    }

    if (connection.useSshTunnel) {
      const tunnel = await getSshTunnel(connection);
      if (tunnel.state == 'error') {
        throw new Error(tunnel.message);
      }

      connection.server = tunnel.localHost;
      connection.port = tunnel.localPort;
    }

    connection.ssl = await extractConnectionSslParams(connection);
    // Drivers that back up through an HTTP API (Cloudflare D1) need the same client as when connecting.
    connection.axios = createConnectionHttpClient(connection);

    const settingsValue = await config.getSettings();

    const externalTools = {};
    for (const pair of Object.entries(settingsValue || {})) {
      const [name, value] = pair;
      if (name.startsWith('externalTools.')) {
        externalTools[name.substring('externalTools.'.length)] = value;
      }
    }

    return { connection, driver, externalTools, settings: settingsValue || {} };
  },

  commandArgsToCommandLine(commandArgs) {
    const { command, args, stdinFilePath } = commandArgs;
    let res = `${command} ${args.join(' ')}`;
    if (stdinFilePath) {
      res += ` < ${stdinFilePath}`;
    }
    return res;
  },

  nativeBackup_access: 'self',

  nativeBackup_meta: true,
  async nativeBackup({ conid, database, outputFile, runid, options, selectedTables, skippedTables }, req) {
    const loadedPermissions = await loadPermissionsFromRequest(req);
    await testConnectionPermission(conid, req, loadedPermissions);
    await testStandardPermission('dbops/sql-dump/export', req, loadedPermissions);
    await testDatabaseRolePermission(conid, database, 'read_content', req);
    if (!isValidRunId(runid)) {
      throw new Error('DBGM-00000 Invalid runid');
    }
    this.testNativeOpFilePath(outputFile, null);
    const effectiveOptions = options || {};
    if (process.env.STORAGE_DATABASE && effectiveOptions.allDatabases) {
      if (!hasPermission('all-databases', loadedPermissions)) {
        throw new Error('DBGM-00000 Permission all-databases not granted for backup of all databases');
      }
    }
    socket.claimOwner(socket.runnerOwnerKey(runid), socket.getStrmidFromRequest(req));
    const effectiveSelectedTables = selectedTables || [];
    const effectiveSkippedTables = skippedTables || [];
    const context = await this.getNativeOpContext(conid);

    if (context.driver.supportsNodejsBackup && effectiveOptions.backupTool == context.driver.nodejsBackupTool) {
      const { connection, driver } = context;
      if (!driver.supportsNodejsBackup || !driver.backupDatabase) {
        throw new Error(
          'DBGM-00000 The selected database driver does not support the requested JavaScript backup tool'
        );
      }
      return runners.promiseRunCore(
        runid,
        runner =>
          driver.backupDatabase(
            connection,
            {
              outputFile,
              database,
              options: {
                ...effectiveOptions,
                debug:
                  driver.engine == 'mssql@dbgate-plugin-mssql' &&
                  context.settings['behaviour.useDiagnosticTools'] === true,
              },
              selectedTables: effectiveSelectedTables,
              skippedTables: effectiveSkippedTables,
            },
            runner
          ),
        () => {
          socket.emitChanged(`files-changed`, { folder: 'sql' });
          socket.emitChanged(`all-files-changed`);
        },
        'backup'
      );
    }

    const commandArgs = await this.getNativeOpCommandArgs('backup', {
      conid,
      database,
      inputFile: undefined,
      outputFile,
      options: effectiveOptions,
      selectedTables: effectiveSelectedTables,
      skippedTables: effectiveSkippedTables,
      argsFormat: 'spawn',
    });

    return runners.nativeRunCore(runid, {
      ...commandArgs,
      onFinished: () => {
        socket.emitChanged(`files-changed`, { folder: 'sql' });
        socket.emitChanged(`all-files-changed`);
      },
    });
  },

  nativeBackupCommand_access: 'self',

  nativeBackupCommand_meta: true,
  async nativeBackupCommand({ conid, database, outputFile, options, selectedTables, skippedTables }, req) {
    await this.testNativeOpPermission('backup', conid, database, req);
    this.testNativeOpFilePath(outputFile, null);
    const { driver, connection } = await this.getNativeOpContext(conid);
    if (driver.supportsNodejsBackup && options?.backupTool == driver.nodejsBackupTool) {
      throw new Error(
        'DBGM-00000 The selected JavaScript backup tool runs inside DbGate and has no command line to copy'
      );
    }

    const commandArgs = await this.getNativeOpCommandArgs('backup', {
      conid,
      database,
      outputFile,
      inputFile: undefined,
      options,
      selectedTables,
      skippedTables,
      argsFormat: 'shell',
    });

    // only the command line is returned - commandArgs also hold the password (args, env)
    return {
      commandLine: maskPasswordInCommandLine(this.commandArgsToCommandLine(commandArgs), connection.password),
    };
  },

  nativeRestore_access: 'self',

  nativeRestore_meta: true,
  async nativeRestore({ conid, database, inputFile, inputUploadName, runid, options }, req) {
    const loadedPermissions = await loadPermissionsFromRequest(req);
    await testConnectionPermission(conid, req, loadedPermissions);
    await testStandardPermission('dbops/sql-dump/import', req, loadedPermissions);
    await testDatabaseRolePermission(conid, database, 'run_script', req);
    const storedConnection = await connections.getCore({ conid });
    if (storedConnection?.isReadOnly) {
      throw new Error('DBGM-00000 Connection is read-only');
    }
    const effectiveOptions = options || {};
    if (!isValidRunId(runid)) {
      throw new Error('DBGM-00000 Invalid runid');
    }
    const restoreUploadPath = getRestoreUploadPath(inputFile, inputUploadName);
    this.testNativeOpFilePath(inputFile, restoreUploadPath);
    socket.claimOwner(socket.runnerOwnerKey(runid), socket.getStrmidFromRequest(req));
    const onFinished = () => {
      removeRestoreUpload(restoreUploadPath);
      this.syncModel({ conid, database, isFullRefresh: true });
    };

    try {
      const restrictToDatabase = process.env.STORAGE_DATABASE
        ? !hasPermission('all-databases', loadedPermissions)
        : false;
      const context = await this.getNativeOpContext(conid);
      if (context.driver.supportsNodejsRestore && effectiveOptions.restoreTool == context.driver.nodejsRestoreTool) {
        const { connection, driver } = context;
        if (!driver.supportsNodejsRestore || !driver.restoreDatabase) {
          throw new Error(
            'DBGM-00000 The selected database driver does not support the requested JavaScript restore tool'
          );
        }
        return runners.promiseRunCore(
          runid,
          runner =>
            driver.restoreDatabase(
              connection,
              {
                inputFile,
                database,
                // Server-derived policy; uploaded files and request options cannot override it.
                restrictToDatabase,
                options: {
                  ...effectiveOptions,
                  debug:
                    driver.engine == 'mssql@dbgate-plugin-mssql' &&
                    context.settings['behaviour.useDiagnosticTools'] === true,
                },
              },
              runner
            ),
          onFinished,
          'restore'
        );
      }

      // The client (mysql, psql) also runs its own commands from the file - some of them run a shell
      // command or work with files on this server. The file is checked, and the client gets the checked
      // copy in a private folder, as the original could be changed in the meantime. GHSA-wm9j-w4f7-ghx3
      const checkedDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dbgate-restore-'));
      const removeCheckedDir = () =>
        fs.remove(checkedDir).catch(error => {
          logger.warn(extractErrorLogData(error), 'DBGM-00000 Error removing temporary restore file');
        });
      try {
        const checkedFile = path.join(checkedDir, 'restore.sql');
        const { clientCommandSyntax, ...commandArgs } = await this.getNativeOpCommandArgs('restore', {
          conid,
          database,
          inputFile: checkedFile,
          outputFile: undefined,
          options: effectiveOptions,
          argsFormat: 'spawn',
        });
        if (!clientCommandSyntax) {
          throw new Error('DBGM-00000 The driver does not declare the client command syntax for native restore');
        }
        await copySafeSqlClientScript(inputFile, checkedFile, clientCommandSyntax);

        return runners.nativeRunCore(runid, {
          ...commandArgs,
          onFinished: () => {
            removeCheckedDir();
            onFinished();
          },
        });
      } catch (error) {
        removeCheckedDir();
        throw error;
      }
    } catch (error) {
      removeRestoreUpload(restoreUploadPath);
      throw error;
    }
  },

  nativeRestoreCommand_access: 'self',

  nativeRestoreCommand_meta: true,
  async nativeRestoreCommand({ conid, database, inputFile, options }, req) {
    await this.testNativeOpPermission('restore', conid, database, req);
    this.testNativeOpFilePath(inputFile, null);
    const { driver, connection } = await this.getNativeOpContext(conid);
    if (driver.supportsNodejsRestore && options?.restoreTool == driver.nodejsRestoreTool) {
      throw new Error(
        'DBGM-00000 The selected JavaScript restore tool runs inside DbGate and has no command line to copy'
      );
    }

    const commandArgs = await this.getNativeOpCommandArgs('restore', {
      conid,
      database,
      inputFile,
      outputFile: undefined,
      options,
      argsFormat: 'shell',
    });

    // only the command line is returned - commandArgs also hold the password (args, env)
    return {
      commandLine: maskPasswordInCommandLine(this.commandArgsToCommandLine(commandArgs), connection.password),
    };
  },

  executeSessionQuery_access: 'self',

  executeSessionQuery_meta: true,
  async executeSessionQuery({ sesid, conid, database, sql }, req) {
    await testConnectionPermission(conid, req);
    // the query tab of single-connection drivers (DuckDB) - same checks as sessions.executeQuery
    await testStandardPermission('dbops/query', req);
    await testDatabaseRolePermission(conid, database, 'run_script', req);
    socket.claimOwner(socket.sessionOwnerKey(sesid), socket.getStrmidFromRequest(req));
    claimSesidUser(sesid, req);
    logger.info({ sesid, sql }, 'DBGM-00010 Processing query');
    sessions.dispatchMessage(sesid, {
      message: 'Query execution started',
      sql,
    });

    const opened = await this.ensureOpened(conid, database);
    opened.subprocess.send({ msgtype: 'executeSessionQuery', sql, sesid });

    return { state: 'ok' };
  },

  evalJsonScript_access: 'self',

  evalJsonScript_meta: true,
  async evalJsonScript({ conid, database, script, runid }, req) {
    await testConnectionPermission(conid, req);
    // import/export through a single-connection driver (DuckDB); runners.start applies the same
    // directory check to the scripts it runs
    await testDatabaseRolePermission(conid, database, 'read_content', req);
    if (!isValidRunId(runid)) {
      throw new Error('DBGM-00000 Invalid runid');
    }
    if (!platformInfo.isElectron) {
      await checkJsonScriptAccess(script, req, { hostConnection: { conid, database } });
    }
    socket.claimOwner(socket.runnerOwnerKey(runid), socket.getStrmidFromRequest(req));
    const opened = await this.ensureOpened(conid, database);

    opened.subprocess.send({ msgtype: 'evalJsonScript', script, runid });
    return { state: 'ok' };
  },
};
