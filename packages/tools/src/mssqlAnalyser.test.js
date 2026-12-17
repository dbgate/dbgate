const tools = require('./index');

const previousPackages = global.DBGATE_PACKAGES;
global.DBGATE_PACKAGES = { ...previousPackages, 'dbgate-tools': tools };
const Analyser = require('../../../plugins/dbgate-plugin-mssql/src/backend/MsSqlAnalyser');
const procedureParametersSql = require('../../../plugins/dbgate-plugin-mssql/src/backend/sql/proceduresParameters');
const functionParametersSql = require('../../../plugins/dbgate-plugin-mssql/src/backend/sql/functionParameters');
const viewColumnsSql = require('../../../plugins/dbgate-plugin-mssql/src/backend/sql/viewColumns');
global.DBGATE_PACKAGES = previousPackages;

const modified = new Date('2020-01-01T00:00:00Z');

const rows = {
  tables: [{ objectId: 1, pureName: 'T', schemaName: 'dbo', modifyDate: modified }],
  columns: [
    {
      objectId: 1,
      columnName: 'Amount',
      dataType: 'decimal',
      numericPrecision: 10,
      numericScale: 0,
      isNullable: false,
    },
    {
      objectId: 1,
      columnName: 'Qty',
      dataType: 'decimal',
      numericPrecision: 10,
      numericScale: 2,
      isNullable: true,
    },
  ],
  views: [{ objectId: 2, pureName: 'V', schemaName: 'dbo', modifyDate: modified }],
  viewColumns: [
    {
      objectId: 2,
      columnName: 'Amount',
      dataType: 'decimal',
      numericPrecision: 8,
      numericScale: 0,
      isNullable: 'NO',
    },
    {
      objectId: 2,
      columnName: 'Note',
      dataType: 'nvarchar',
      charMaxLength: 20,
      isNullable: 'YES',
    },
  ],
  programmables: [{ objectId: 3, pureName: 'P', schemaName: 'dbo', sqlObjectType: 'P', modifyDate: modified }],
  proceduresParameters: [
    { parentObjectId: 3, parameterName: '@n', dataType: 'nvarchar', charMaxLength: -1, parameterMode: 'IN' },
    {
      parentObjectId: 3,
      parameterName: '@d',
      dataType: 'decimal',
      numericPrecision: 12,
      numericScale: 0,
      parameterMode: 'IN',
    },
  ],
};

async function analyse() {
  const analyser = new Analyser({ database: 'test' }, { dialect: {} }, null);
  analyser.feedback = jest.fn();
  analyser.analyserQuery = jest.fn(async name => ({ rows: rows[name] || [] }));
  return analyser._runAnalysis();
}

describe('SQL Server analysed types', () => {
  test('keeps a zero numeric scale and bit nullability on table columns', async () => {
    const db = await analyse();
    const amount = db.tables[0].columns.find(col => col.columnName == 'Amount');
    const qty = db.tables[0].columns.find(col => col.columnName == 'Qty');
    expect(amount.dataType).toBe('decimal(10,0)');
    expect(amount.notNull).toBe(true);
    expect(qty.dataType).toBe('decimal(10,2)');
    expect(qty.notNull).toBe(false);
  });

  test('reads view precision and YES/NO nullability', async () => {
    const db = await analyse();
    const amount = db.views[0].columns.find(col => col.columnName == 'Amount');
    const note = db.views[0].columns.find(col => col.columnName == 'Note');
    expect(amount.dataType).toBe('decimal(8,0)');
    expect(amount.notNull).toBe(true);
    expect(note.notNull).toBe(false);
    expect(viewColumnsSql).toContain('as numericPrecision');
    expect(viewColumnsSql).toContain('as numericScale');
  });

  test('keeps nvarchar(max) and a zero decimal scale on routine parameters', async () => {
    const db = await analyse();
    const params = db.procedures[0].parameters;
    expect(params.find(p => p.parameterName == '@n').dataType).toBe('nvarchar(MAX)');
    expect(params.find(p => p.parameterName == '@d').dataType).toBe('decimal(12,0)');
    for (const sql of [procedureParametersSql, functionParametersSql]) {
      expect(sql).toContain("IN ('nchar', 'nvarchar') AND p.max_length > 0");
    }
  });
});
