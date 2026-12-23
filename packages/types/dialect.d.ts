import { ColumnInfo } from './dbinfo';

export interface SqlDialect {
  // supports aggregated charts from tables (GROUP BY in database, TRUNC:* date transforms)
  supportsTableCharts?: boolean;
  rangeSelect?: boolean;
  limitSelect?: boolean;
  ilike?: boolean;
  likeAsFunction?: boolean;
  rowNumberOverPaging?: boolean;
  topRecords?: boolean;
  stringEscapeChar: string;
  offsetFetchRangeSyntax?: boolean;
  offsetFirstSkipSyntax?: boolean;
  offsetNotSupported?: boolean;
  useDatalengthForEmptyString?(dataType: string): boolean;
  disableGroupingForDataType?(dataType: string): boolean;
  quoteIdentifier(s: string): string;
  fallbackDataType?: string;
  explicitDropConstraint?: boolean;
  anonymousPrimaryKey?: boolean;
  anonymousForeignKey?: boolean;
  defaultSchemaName?: string;
  enableConstraintsPerTable?: boolean;
  enableAllForeignKeys?: boolean;
  enableForeignKeyChecks?: boolean;
  requireStandaloneSelectForScopeIdentity?: boolean;
  allowMultipleValuesInsert?: boolean;
  useServerDatabaseFile?: boolean;
  maxIdentifierLength?: number;

  dropColumnDependencies?: string[];
  changeColumnDependencies?: string[];
  renameColumnDependencies?: string[];

  dropIndexContainsTableSpec?: boolean;

  createColumn?: boolean;
  dropColumn?: boolean;
  changeColumn?: boolean;
  // supports changing column position in table (eg. MySQL ALTER TABLE ... MODIFY COLUMN ... AFTER/FIRST)
  changeColumnPosition?: boolean;
  changeAutoIncrement?: boolean;
  createIndex?: boolean;
  dropIndex?: boolean;
  createForeignKey?: boolean;
  dropForeignKey?: boolean;
  createPrimaryKey?: boolean;
  dropPrimaryKey?: boolean;
  createUnique?: boolean;
  dropUnique?: boolean;
  createCheck?: boolean;
  dropCheck?: boolean;
  renameSqlObject?: boolean;
  multipleSchema?: boolean;
  materializedViews?: boolean;
  userDefinedTypes?: boolean;
  filteredIndexes?: boolean;
  namedDefaultConstraint?: boolean;
  indexTypes?: {
    value: string;
    label: string;
    isUnique?: boolean;
    indexType?: string;
  }[];

  specificNullabilityImplementation?: boolean;
  implicitNullDeclaration?: boolean;
  omitForeignKeys?: boolean;
  omitUniqueConstraints?: boolean;
  omitIndexes?: boolean;
  omitTableAliases?: boolean;
  omitTableBeforeColumn?: boolean;
  disableAutoIncrement?: boolean;
  disableNonPrimaryKeyRename?: boolean;
  disableRenameTable?: boolean;
  defaultNewTableColumns?: ColumnInfo[];
  sortingKeys?: boolean;
  generateDefaultValueForUuid?: string;

  // syntax for create column: ALTER TABLE table ADD COLUMN column
  createColumnWithColumnKeyword?: boolean;

  dropReferencesWhenDropTable?: boolean;
  requireFromDual?: boolean;
  userDatabaseNamePrefix?: string; // c## in Oracle
  upperCaseAllDbObjectNames?: boolean;
  dbFileExtension?: string;
  defaultValueBeforeNullability?: boolean;

  predefinedDataTypes: string[];

  columnProperties?: {
    columnName?: boolean;
    isSparse?: true;
    isPersisted?: true;
  };

  safeCommentChanges?: boolean;

  // create sql-tree expression
  createColumnViewExpression(
    columnName: string,
    dataType: string,
    source: { alias: string },
    alias?: string,
    purpose: 'view' | 'filter' = 'view'
  ): any;

  getTableFormOptions(intent: 'newTableForm' | 'editTableForm' | 'sqlCreateTable' | 'sqlAlterTable'): {
    name: string;
    sqlFormatString: string;
    disabled?: boolean;
    allowEmptyValue?: boolean;
  }[];
}
