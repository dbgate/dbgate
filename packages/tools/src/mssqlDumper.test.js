const tools = require('./index');

const previousPackages = global.DBGATE_PACKAGES;
global.DBGATE_PACKAGES = { ...previousPackages, 'dbgate-tools': tools };
const driver = require('../../../plugins/dbgate-plugin-mssql/src/frontend/driver');
global.DBGATE_PACKAGES = previousPackages;

const column = {
  schemaName: 'dbo',
  pureName: 'People',
  columnName: 'Name',
  dataType: 'nvarchar(50)',
  notNull: true,
};

describe('SQL Server dumper', () => {
  test('names a new default constraint with the column name', () => {
    const dumper = driver.createDumper();
    dumper.createDefault({ ...column, defaultValue: '0' });
    expect(dumper.s).toContain('[DF_dbo_People_Name]');
    expect(dumper.s).not.toContain('col.columnName');
  });

  test('alters a renamed column under its new name', () => {
    const dumper = driver.createDumper();
    dumper.changeColumn(column, { ...column, columnName: 'FullName', dataType: 'nvarchar(100)' }, []);
    expect(dumper.s).toContain('sp_rename');
    expect(dumper.s).toContain('ALTER COLUMN [FullName]');
    expect(dumper.s).not.toContain('ALTER COLUMN [Name]');
  });

  test('keeps the current name when the column is not renamed', () => {
    const dumper = driver.createDumper();
    dumper.changeColumn(column, { ...column, dataType: 'nvarchar(100)' }, []);
    expect(dumper.s).toContain('ALTER COLUMN [Name]');
    expect(dumper.s).not.toContain('sp_rename');
  });
});
