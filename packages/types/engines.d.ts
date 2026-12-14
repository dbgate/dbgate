import stream from 'stream';
import { QueryResult, QueryResultColumn } from './query';
import { SqlDialect } from './dialect';
import { SqlDumper } from './dumper';
import {
  DatabaseInfo,
  NamedObjectInfo,
  TableInfo,
  ViewInfo,
  ProcedureInfo,
  FunctionInfo,
  TriggerInfo,
  CollectionInfo,
  SchemaInfo,
} from './dbinfo';
import { FilterBehaviour } from './filter-type';

export type EngineDriverIcon = string | { light: string; dark?: string };

export interface StreamOptions {
  recordset: (columns) => void;
  row: (row) => void;
  error?: (error) => void;
  done?: (result) => void;
  info?: (info) => void;
  changedCurrentDatabase?: (database: string) => void;
}

export type CollectionOperationInfo =
  | {
      type: 'createCollection';
      collection: {
        name: string;
      };
    }
  | {
      type: 'dropCollection';
      collection: string;
    }
  | {
      type: 'renameCollection';
      collection: string;
      newName: string;
    }
  | {
      type: 'cloneCollection';
      collection: string;
      newName: string;
    };

export interface RunScriptOptions {
  useTransaction: boolean;
  logScriptItems?: boolean;
  queryOptions?: QueryOptions;
}

export interface QueryOptions {
  discardResult?: boolean;
  importSqlDump?: boolean;
  range?: { offset: number; limit: number };
  readonly?: boolean;
  commandTimeout?: number;
}

export interface WriteTableOptions {
  dropIfExists?: boolean;
  truncate?: boolean;
  createIfNotExists?: boolean;
  commitAfterInsert?: boolean;
  targetTableStructure?: TableInfo;
  progressName?: string;
}

export interface EngineAuthType {
  title: string;
  name: string;
  disabledFields?: string[];
}

export interface ReadCollectionOptions {
  pureName: string;
  schemaName?: string;

  countDocuments?: boolean;
  skip?: number;
  limit?: number;
  condition?: any;
  aggregate?: CollectionAggregateDefinition;
  sort?: CollectionSortDefinition;
}

export interface NewObjectTemplate {
  label: string;
  sql: string;
}

export interface SupportedDbKeyType {
  name: string;
  label: string;
  dbKeyFields: { name: string }[];
  addMethod: string;
  keyColumn?: string;
  showItemList?: boolean;
}

export type DatabaseProcess = {
  processId: number;
  connectionId: number;
  client: string;
  operation?: string;
  namespace?: string;
  command?: any;
  runningTime: number;
  state?: any;
  waitingFor?: boolean;
  locks?: any;
  progress?: any;
};

export type DatabaseVariable = {
  variable: string;
  value: any;
};

export interface SqlBackupDumper {
  run();
}

export interface ServerSummaryDatabases {
  rows: any[];
  columns: SummaryDatabaseColumn[];
}

export type SummaryDatabaseColumn = {
  header: string;
  fieldName: string;
  type: 'data' | 'fileSize';
  filterable?: boolean;
  sortable?: boolean;
};

export interface ServerSummary {
  processes: DatabaseProcess[];
  variables: DatabaseVariable[];
  databases: ServerSummaryDatabases;
}

export type CollectionAggregateFunction = 'count' | 'sum' | 'avg' | 'min' | 'max';
export interface CollectionAggregateDefinition {
  condition: any; // SQL tree condition
  groupByColumns: string[];
  aggregateColumns: {
    alias: string;
    aggregateFunction: CollectionAggregateFunction;
    columnArgument?: string;
  }[];
}

export interface CollectionSortDefinitionItem {
  columnName: string;
  direction: 'ASC' | 'DESC';
}

export type CollectionSortDefinition = CollectionSortDefinitionItem[];

export interface DataEditorTypesBehaviour {
  parseSqlNull?: boolean;
  parseJsonNull?: boolean;
  parseJsonBoolean?: boolean;
  parseNumber?: boolean;
  parseJsonArray?: boolean;
  parseJsonObject?: boolean;
  parseHexAsBuffer?: boolean;
  parseObjectIdAsDollar?: boolean;
  parseDateAsDollar?: boolean;
  parseGeopointAsDollar?: boolean;
  parseFsDocumentRefAsDollar?: boolean;
  parseUuid?: boolean;

  explicitDataType?: boolean;
  supportNumberType?: boolean;
  supportStringType?: boolean;
  supportBooleanType?: boolean;
  supportDateType?: boolean;
  supportNullType?: boolean;
  supportJsonType?: boolean;
  supportObjectIdType?: boolean;

  supportFieldRemoval?: boolean;
}

export interface FilterBehaviourProvider {
  getFilterBehaviour(dataType: string, standardFilterBehaviours: { [id: string]: FilterBehaviour }): FilterBehaviour;
}

export interface DatabaseHandle<TClient = any, TDataBase = any> {
  client: TClient;
  database?: string;
  conid?: string;
  feedback?: (message: any) => void;
  getDatabase?: () => TDataBase;
  connectionType?: string;
  treeKeySeparator?: string;
}

export type StreamResult = stream.Readable | (stream.Readable | stream.Writable)[];

export interface CommandLineDefinition {
  command: string;
  args: string[];
  env?: { [key: string]: string };
  stdinFilePath?: string;
  /**
   * Restore only: the client command syntax of the file the command runs. Native restore checks the
   * file for client commands running a shell command or working with local files, and refuses a
   * driver without it.
   */
  clientCommandSyntax?: 'mysql' | 'psql';
}

interface BackupRestoreSettingsBase {
  database: string;
  options?: { [key: string]: string };
  argsFormat: 'shell' | 'spawn';
}

export interface BackupDatabaseSettings extends BackupRestoreSettingsBase {
  outputFile: string;
  selectedTables?: { pureName: string; schemaName?: string }[];
  skippedTables?: { pureName: string; schemaName?: string }[];
}

export interface RestoreDatabaseSettings extends BackupRestoreSettingsBase {
  inputFile: string;
}

export interface DatabaseMethodCallItem {
  method: string;
  args: any[];
}

export interface DatabaseMethodCallList {
  calls: DatabaseMethodCallItem[];
}

export interface EngineDriver<TClient = any, TDataBase = any> extends FilterBehaviourProvider {
  engine: string;
  title: string;
  defaultPort?: number;
  databaseEngineTypes: string[];
  editorMode?: string;
  readOnlySessions: boolean;
  dataEditorTypesBehaviour: DataEditorTypesBehaviour;
  supportsDatabaseUrl?: boolean;
  supportsNativeBackup?: boolean;
  supportsNativeRestore?: boolean;
  supportsNodejsBackup?: boolean;
  supportsNodejsRestore?: boolean;
  supportsNodejsDumperForConnection?: (connection: any) => boolean;
  nodejsBackupTool?: string;
  nodejsRestoreTool?: string;
  /** Extension of the backup file for the given backup options, without the dot. Defaults to `sql`. */
  getBackupFileExtension?: (options: any) => string;
  /** Supported restore file extensions, without dots. Defaults to `sql`. */
  restoreFileExtensions?: string[];
  supportsServerSummary?: boolean;
  supportsDatabaseProfiler?: boolean;
  supportsIncrementalAnalysis?: boolean;
  requiresDefaultSortCriteria?: boolean;
  profilerFormatterFunction?: string;
  profilerTimestampFunction?: string;
  profilerChartAggregateFunction?: string;
  profilerChartMeasures?: { label: string; field: string }[];
  // isElectronOnly?: boolean;
  supportsTransactions?: boolean;
  implicitTransactions?: boolean; // transaction is started with first SQL command, no BEGIN TRANSACTION is needed
  premiumOnly?: boolean;
  supportExecuteQuery?: boolean;
  supportsServerSqlChat?: boolean;
  supportsServerCrossDatabaseQuery?: boolean;
  supportsEditableQueryResults?: boolean;
  enrichColumnMetadata?(
    dbhan: DatabaseHandle<TClient, TDataBase>,
    sql: string,
    columns: QueryResultColumn[],
    dbinfo?: DatabaseInfo
  ): Promise<QueryResultColumn[]>;

  collectionSingularLabel?: string;
  collectionPluralLabel?: string;
  collectionNameLabel?: string;
  newCollectionFormParams?: any[];
  disableRenameCollection?: boolean;
  icon?: EngineDriverIcon;

  apiServerUrl1Label?: string;
  apiServerUrl1Placeholder?: string;
  apiServerUrl2Label?: string;
  apiServerUrl2Placeholder?: string;
  loadApiServerUrl2Options?: boolean;

  supportedCreateDatabase?: boolean;
  showConnectionField?: (
    field: string,
    values: any,
    {
      config: {},
    }
  ) => boolean;
  showConnectionTab?: (tab: 'ssl' | 'sshTunnel', values: any) => boolean;
  beforeConnectionSave?: (values: any) => any;
  databaseUrlPlaceholder?: string;
  defaultAuthTypeName?: string;
  authTypeFirst?: boolean;
  defaultLocalDataCenter?: string;
  defaultSocketPath?: string;
  authTypeLabel?: string;
  importExportArgs?: any[];
  connect({
    server,
    port,
    user,
    password,
    database,
    connectionDefinition,
  }): Promise<DatabaseHandle<TClient, TDataBase>>;
  close(dbhan: DatabaseHandle<TClient, TDataBase>): Promise<any>;
  query(dbhan: DatabaseHandle<TClient, TDataBase>, sql: string, options?: QueryOptions): Promise<QueryResult>;
  stream(dbhan: DatabaseHandle<TClient, TDataBase>, sql: string, options: StreamOptions);
  readQuery(dbhan: DatabaseHandle<TClient, TDataBase>, sql: string, structure?: TableInfo): Promise<StreamResult>;
  readJsonQuery(dbhan: DatabaseHandle<TClient, TDataBase>, query: any, structure?: TableInfo): Promise<StreamResult>;
  // eg. PostgreSQL COPY FROM stdin
  writeQueryFromStream(dbhan: DatabaseHandle<TClient, TDataBase>, sql: string): Promise<StreamResult>;
  writeTable(
    dbhan: DatabaseHandle<TClient, TDataBase>,
    name: NamedObjectInfo,
    options: WriteTableOptions
  ): Promise<StreamResult>;
  analyseSingleObject(
    dbhan: DatabaseHandle<TClient, TDataBase>,
    name: NamedObjectInfo,
    objectTypeField: keyof DatabaseInfo
  ): Promise<TableInfo | ViewInfo | ProcedureInfo | FunctionInfo | TriggerInfo>;
  analyseSingleTable(dbhan: DatabaseHandle<TClient, TDataBase>, name: NamedObjectInfo): Promise<TableInfo>;
  getVersion(dbhan: DatabaseHandle<TClient, TDataBase>): Promise<{ version: string; versionText?: string }>;
  listDatabases(dbhan: DatabaseHandle<TClient, TDataBase>): Promise<
    {
      name: string;
      sizeOnDisk?: number;
      empty?: boolean;
    }[]
  >;
  loadKeys(dbhan: DatabaseHandle<TClient, TDataBase>, root: string, filter?: string): Promise;
  scanKeys(
    dbhan: DatabaseHandle<TClient, TDataBase>,
    root: string,
    pattern: string,
    cursor: string,
    count: number
  ): Promise;
  exportKeys(dbhan: DatabaseHandle<TClient, TDataBase>, options: {}): Promise;
  loadKeyInfo(dbhan: DatabaseHandle<TClient, TDataBase>, key): Promise;
  loadKeyTableRange(dbhan: DatabaseHandle<TClient, TDataBase>, key, cursor, count): Promise;
  loadFieldValues(
    dbhan: DatabaseHandle<TClient, TDataBase>,
    name: NamedObjectInfo,
    field: string,
    search: string,
    dataType: string
  ): Promise;
  analyseFull(dbhan: DatabaseHandle<TClient, TDataBase>, serverVersion): Promise<DatabaseInfo>;
  analyseIncremental(
    dbhan: DatabaseHandle<TClient, TDataBase>,
    structure: DatabaseInfo,
    serverVersion
  ): Promise<DatabaseInfo>;
  dialect: SqlDialect;
  dialectByVersion(version): SqlDialect;
  createDumper(options = null): SqlDumper;
  createBackupDumper(dbhan: DatabaseHandle<TClient, TDataBase>, options): Promise<SqlBackupDumper>;
  getAuthTypes(): EngineAuthType[];
  readCollection(dbhan: DatabaseHandle<TClient, TDataBase>, options: ReadCollectionOptions): Promise<any>;
  updateCollection(dbhan: DatabaseHandle<TClient, TDataBase>, changeSet: any): Promise<any>;
  getCollectionUpdateScript(changeSet: any, collectionInfo: CollectionInfo): string;
  getKeyValueMethodCallList(changeSet: any): DatabaseMethodCallList;
  invokeMethodCallList(dbhan: DatabaseHandle<TClient, TDataBase>, callList: DatabaseMethodCallList): Promise<void>;
  createDatabase(dbhan: DatabaseHandle<TClient, TDataBase>, name: string): Promise;
  dropDatabase(dbhan: DatabaseHandle<TClient, TDataBase>, name: string): Promise;
  getQuerySplitterOptions(usage: 'stream' | 'script' | 'editor' | 'import'): any;
  script(dbhan: DatabaseHandle<TClient, TDataBase>, sql: string, options?: RunScriptOptions): Promise;
  operation(
    dbhan: DatabaseHandle<TClient, TDataBase>,
    operation: CollectionOperationInfo,
    options?: RunScriptOptions
  ): Promise;
  getNewObjectTemplates(): NewObjectTemplate[];
  // direct call of dbhan.client method, only some methods could be supported, on only some drivers
  callMethod(dbhan: DatabaseHandle<TClient, TDataBase>, method, args);
  serverSummary(dbhan: DatabaseHandle<TClient, TDataBase>): Promise<ServerSummary>;
  summaryCommand(dbhan: DatabaseHandle<TClient, TDataBase>, command, row): Promise<void>;
  startProfiler(dbhan: DatabaseHandle<TClient, TDataBase>, options): Promise<any>;
  stopProfiler(dbhan: DatabaseHandle<TClient, TDataBase>, profiler): Promise<void>;
  getRedirectAuthUrl(connection, options): Promise<{ url: string; sid: string }>;
  getAuthTokenFromCode(connection, options): Promise<string>;
  getAccessTokenFromAuth(connection, req): Promise<string | null>;
  getCollectionExportQueryScript(collection: string, condition: any, sort?: CollectionSortDefinition): string;
  getCollectionExportQueryJson(collection: string, condition: any, sort?: CollectionSortDefinition): {};
  getScriptTemplates(objectTypeField: keyof DatabaseInfo): { label: string; scriptTemplate: string }[];
  getScriptTemplateContent(scriptTemplate: string, props: any): Promise<string>;
  createSaveChangeSetScript(
    changeSet: any,
    dbinfo: DatabaseInfo,
    defaultCreator: (changeSet: any, dbinfo: DatabaseInfo, dialect: SqlDialect) => any
  ): any[];
  // adapts table info from different source (import, other database) to be suitable for this database
  adaptTableInfo(table: TableInfo): TableInfo;
  // simple data type adapter
  adaptDataType(dataType: string): string;
  listSchemas(dbhan: DatabaseHandle<TClient, TDataBase>): Promise<SchemaInfo[] | null>;
  listProcesses(dbhan: DatabaseHandle<TClient, TDataBase>): Promise<DatabaseProcess[] | null>;
  listVariables(dbhan: DatabaseHandle<TClient, TDataBase>): Promise<DatabaseVariable[] | null>;
  killProcess(dbhan: DatabaseHandle<TClient, TDataBase>, pid: number): Promise<any>;
  backupDatabaseCommand(
    connection: any,
    settings: BackupDatabaseSettings,
    externalTools: { [tool: string]: string }
  ): CommandLineDefinition;
  backupDatabase?(
    connection: any,
    settings: {
      outputFile: string;
      database: string;
      options?: { [key: string]: any };
      selectedTables?: { pureName: string; schemaName?: string }[];
      skippedTables?: { pureName: string; schemaName?: string }[];
    },
    runner: {
      signal: AbortSignal;
      info(message: string | { message: string; severity?: 'info' | 'error' | 'debug' | 'warning' }): void;
      writeFile(name: string, data: string | Buffer): Promise<void>;
    }
  ): Promise<void>;
  restoreDatabaseCommand(
    connection: any,
    settings: RestoreDatabaseSettings,
    externalTools: { [tool: string]: string }
  ): CommandLineDefinition;
  restoreDatabase?(
    connection: any,
    settings: {
      inputFile: string;
      database: string;
      /** Server-derived authorization policy: restore only into the selected database. */
      restrictToDatabase?: boolean;
      options?: { [key: string]: any };
    },
    runner: {
      signal: AbortSignal;
      info(message: string | { message: string; severity?: 'info' | 'error' | 'debug' | 'warning' }): void;
      writeFile(name: string, data: string | Buffer): Promise<void>;
    }
  ): Promise<void>;
  transformNativeCommandMessage(
    message: {
      message: string;
      severity: 'info' | 'error';
    },
    command: 'backup' | 'restore'
  ): { message: string; severity: 'info' | 'error' | 'debug' } | null;
  getNativeOperationFormArgs(operation: 'backup' | 'restore'): any[];
  getAdvancedConnectionFields(): any[];
  sortCollectionDisplayColumns?(columns: any[]): any[];

  analyserClass?: any;
  dumperClass?: any;
  singleConnectionOnly?: boolean;
  getLogDbInfo(dbhan: DatabaseHandle<TClient, TDataBase>): {
    database?: string;
    engine: string;
    conid?: string;
  };

  setTransactionIsolationLevel?(dbhan: DatabaseHandle<TClient, TDataBase>, level: string): Promise<void>;
  isolationLevels?: string[];
  defaultIsolationLevel?: string;
}

export interface DatabaseModification {
  oldName?: NamedObjectInfo;
  newName?: NamedObjectInfo;
  objectId?: string;
  action: 'add' | 'remove' | 'change' | 'all';
  objectTypeField: keyof DatabaseInfo;
}
