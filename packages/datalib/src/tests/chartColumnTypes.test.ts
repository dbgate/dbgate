import { getChartColumnDataType, getChartTransformForColumn } from '../chartColumnTypes';

const MSSQL = 'mssql@dbgate-plugin-mssql';

describe('Chart column types', () => {
  test.each([
    ['datetime2', MSSQL, 'date'],
    ['date', MSSQL, 'date'],
    // SQL Server timestamp is binary row version, not date
    ['timestamp', MSSQL, 'none'],
    ['rowversion', MSSQL, 'none'],
    ['timestamp', 'postgres@dbgate-plugin-postgres', 'date'],
    ['timestamp with time zone', 'postgres@dbgate-plugin-postgres', 'date'],
    ['timestamp', 'mysql@dbgate-plugin-mysql', 'date'],
    ['timestamp(6)', 'oracle@dbgate-plugin-oracle', 'date'],
    ['timestamp', undefined, 'date'],
    ['int', MSSQL, 'number'],
    ['nvarchar(100)', MSSQL, 'string'],
    [null, MSSQL, 'none'],
    // time of day without date is not a date column
    ['time', MSSQL, 'string'],
    ['time(7)', MSSQL, 'string'],
    ['TIME', 'mysql@dbgate-plugin-mysql', 'string'],
    ['timetz', 'postgres@dbgate-plugin-postgres', 'string'],
    ['time without time zone', 'postgres@dbgate-plugin-postgres', 'string'],
    ['time with time zone', 'postgres@dbgate-plugin-postgres', 'string'],
    ['datetime', 'mysql@dbgate-plugin-mysql', 'date'],
    ['smalldatetime', MSSQL, 'date'],
    ['datetimeoffset', MSSQL, 'date'],
  ])('%s (%s) is %s', (sqlDataType, engine, expected) => {
    expect(getChartColumnDataType(sqlDataType, engine)).toEqual(expected);
  });
});

describe('Chart transform for column', () => {
  test.each([
    ['string', 'date:month', 'identity'],
    ['number', 'date:day', 'identity'],
    ['string', 'identity', 'identity'],
    ['date', 'date:week', 'date:week'],
    ['date', 'identity', 'date:month'],
    ['date', undefined, 'date:month'],
    ['mixed', 'date:day', 'date:day'],
    ['none', undefined, 'identity'],
  ])('%s column with %s transform gets %s', (dataType: any, currentTransform: any, expected) => {
    expect(getChartTransformForColumn(dataType, currentTransform)).toEqual(expected);
  });
});
