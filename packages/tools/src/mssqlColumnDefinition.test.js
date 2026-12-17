const tools = require('./index');

const previousPackages = global.DBGATE_PACKAGES;
global.DBGATE_PACKAGES = { ...previousPackages, 'dbgate-tools': tools };
const MsSqlAnalyser = require('../../../plugins/dbgate-plugin-mssql/src/backend/MsSqlAnalyser');
const mssqlDriver = require('../../../plugins/dbgate-plugin-mssql/src/frontend/driver');
global.DBGATE_PACKAGES = previousPackages;

async function analyse({ columns = [], viewColumns = [], proceduresParameters = [], functionParameters = [] }) {
  const analyser = new MsSqlAnalyser({ database: 'test' }, mssqlDriver);
  analyser.feedback = jest.fn();
  analyser.analyserQuery = jest.fn(async name => {
    switch (name) {
      case 'tables':
        return { rows: columns.length ? [{ objectId: 1, schemaName: 'dbo', pureName: 'BloqueLectura' }] : [] };
      case 'columns':
        return {
          rows: columns.map((col, idx) => ({
            objectId: 1,
            columnId: idx + 1,
            columnName: `col${idx}`,
            isNullable: true,
            ...col,
          })),
        };
      case 'views':
        return { rows: viewColumns.length ? [{ objectId: 2, schemaName: 'dbo', pureName: 'v_test' }] : [] };
      case 'viewColumns':
        return {
          rows: viewColumns.map((col, idx) => ({
            objectId: 2,
            columnName: `vcol${idx}`,
            isNullable: 'YES',
            ...col,
          })),
        };
      case 'programmables':
        return {
          rows: [
            ...(proceduresParameters.length
              ? [{ objectId: 3, schemaName: 'dbo', pureName: 'sp_test', sqlObjectType: 'P ' }]
              : []),
            ...(functionParameters.length
              ? [{ objectId: 4, schemaName: 'dbo', pureName: 'fn_test', sqlObjectType: 'FN' }]
              : []),
          ],
        };
      case 'proceduresParameters':
        return {
          rows: proceduresParameters.map((param, idx) => ({
            parentObjectId: 3,
            objectId: 30 + idx,
            parameterName: `@p${idx}`,
            ...param,
          })),
        };
      case 'functionParameters':
        return {
          rows: functionParameters.map((param, idx) => ({
            parentObjectId: 4,
            parameterObjectId: 40 + idx,
            parameterName: `@p${idx}`,
            ...param,
          })),
        };
      default:
        return { rows: [] };
    }
  });
  return tools.extendDatabaseInfo(await analyser._runAnalysis());
}

describe('MSSQL datetime precision in MsSqlAnalyser', () => {
  test.each([
    ['datetime2', 3, 'datetime2(3)', 'DATETIME2(3)'],
    ['datetime2', 0, 'datetime2(0)', 'DATETIME2(0)'],
    ['datetime2', 7, 'datetime2(7)', 'DATETIME2(7)'],
    ['datetimeoffset', 3, 'datetimeoffset(3)', 'DATETIMEOFFSET(3)'],
    ['time', 4, 'time(4)', 'TIME(4)'],
  ])(
    'preserves %s(%d) precision in analysed column and CREATE TABLE SQL',
    async (dataType, scale, expectedType, expectedSql) => {
      const db = await analyse({
        columns: [{ columnName: 'Fecha', dataType, scale }],
      });
      const table = db.tables[0];
      expect(table.columns[0].dataType).toBe(expectedType);

      const dumper = mssqlDriver.createDumper();
      dumper.createTable(table);
      expect(dumper.s).toContain(expectedSql);
    }
  );

  test.each([
    ['datetime', 3],
    ['smalldatetime', 0],
    ['date', 0],
  ])('does not append precision to %s', async (dataType, scale) => {
    const db = await analyse({
      columns: [{ columnName: 'CreatedAt', dataType, scale }],
    });
    expect(db.tables[0].columns[0].dataType).toBe(dataType);
  });

  test('preserves datetime2 precision on view columns, procedure parameters, and function parameters', async () => {
    const db = await analyse({
      viewColumns: [{ columnName: 'Fecha', dataType: 'datetime2', datetimePrecision: 3 }],
      proceduresParameters: [{ parameterName: '@Fecha', dataType: 'datetime2', datetimePrecision: 3 }],
      functionParameters: [{ parameterName: '@Fecha', dataType: 'datetime2', datetimePrecision: 3 }],
    });
    expect(db.views[0].columns[0].dataType).toBe('datetime2(3)');
    expect(db.procedures[0].parameters[0].dataType).toBe('datetime2(3)');
    expect(db.functions[0].parameters[0].dataType).toBe('datetime2(3)');
  });
});
