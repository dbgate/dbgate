const tools = require('./index');

const previousPackages = global.DBGATE_PACKAGES;
global.DBGATE_PACKAGES = { ...previousPackages, 'dbgate-tools': tools };
const OracleAnalyser = require('../../../plugins/dbgate-plugin-oracle/src/backend/Analyser');
const oracleDriver = require('../../../plugins/dbgate-plugin-oracle/src/frontend/driver');
global.DBGATE_PACKAGES = previousPackages;

async function analyseOracleColumn(columnRow) {
  const analyser = new OracleAnalyser({ database: 'APP' }, oracleDriver);
  analyser.feedback = jest.fn();
  analyser.analyserQuery = jest.fn(async name => {
    switch (name) {
      case 'tableList':
        return { rows: [{ pure_name: 'INVOICES' }] };
      case 'columns':
        return {
          rows: [
            {
              pure_name: 'INVOICES',
              column_name: 'AMOUNT',
              is_nullable: 'Y',
              ...columnRow,
            },
          ],
        };
      default:
        return { rows: [] };
    }
  });
  const db = tools.extendDatabaseInfo(await analyser._runAnalysis());
  return db.tables[0];
}

describe('Oracle numeric precision and scale in OracleAnalyser', () => {
  test.each([
    ['NUMBER', 10, 2, 'NUMBER(10,2)'],
    ['NUMBER', 10, 0, 'NUMBER(10,0)'],
    ['DECIMAL', 12, 4, 'DECIMAL(12,4)'],
  ])('preserves %s(%d,%d) precision and scale', async (data_type, numeric_precision, numeric_scale, expectedType) => {
    const table = await analyseOracleColumn({
      data_type,
      numeric_precision,
      numeric_scale,
    });
    expect(table.columns[0].dataType).toBe(expectedType);

    const dumper = oracleDriver.createDumper();
    dumper.createTable(table);
    expect(dumper.s).toContain(expectedType);
  });

  test('keeps unconstrained NUMBER and FLOAT without scale unchanged', async () => {
    const unconstrainedNumber = await analyseOracleColumn({
      data_type: 'NUMBER',
      numeric_precision: null,
      numeric_scale: null,
    });
    expect(unconstrainedNumber.columns[0].dataType).toBe('NUMBER');

    const floatCol = await analyseOracleColumn({
      data_type: 'FLOAT',
      numeric_precision: 63,
      numeric_scale: null,
    });
    expect(floatCol.columns[0].dataType).toBe('FLOAT');
  });
});
