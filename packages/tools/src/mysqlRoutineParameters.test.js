const tools = require('./index');

const previousPackages = global.DBGATE_PACKAGES;
global.DBGATE_PACKAGES = { ...previousPackages, 'dbgate-tools': tools };
const Analyser = require('../../../plugins/dbgate-plugin-mysql/src/backend/Analyser');
const drivers = require('../../../plugins/dbgate-plugin-mysql/src/frontend/drivers');
global.DBGATE_PACKAGES = previousPackages;

const maria = drivers.find(x => x.engine == 'mariadb@dbgate-plugin-mysql');

async function analyseRoutine(routineType, parameters) {
  const analyser = new Analyser({ database: 'test' }, maria, { versionText: 'MariaDB 11.4.2' });
  analyser.feedback = jest.fn();
  const rows = {
    programmables: [
      { pureName: 'r', objectType: routineType, returnDataType: 'bigint', routineDefinition: 'BEGIN END' },
    ],
    parameters: parameters.map(x => ({ pureName: 'r', routineType, ...x })),
  };
  analyser.analyserQuery = jest.fn(async name => ({ rows: rows[name] || [] }));
  const db = await analyser._runAnalysis();
  return routineType == 'PROCEDURE' ? db.procedures[0] : db.functions[0];
}

describe('MySQL routine parameters', () => {
  test.each([
    ['int(11)', 'int'],
    ['tinyint(4)', 'tinyint'],
    ['tinyint(1)', 'tinyint(1)'],
    ['smallint(6)', 'smallint'],
    ['mediumint(9)', 'mediumint'],
    ['bigint(20)', 'bigint'],
    ['bigint(20) unsigned', 'bigint unsigned'],
    ['int(5) unsigned zerofill', 'int(5) unsigned zerofill'],
    ['bigint', 'bigint'],
    ['varchar(50)', 'varchar(50)'],
    ['decimal(10,2)', 'decimal(10,2)'],
  ])('keeps type of procedure parameter %s', async (dataType, expected) => {
    const procedure = await analyseRoutine('PROCEDURE', [{ parameterName: 'p', parameterMode: 'IN', dataType }]);
    expect(procedure.parameters[0].dataType).toBe(expected);
    expect(procedure.createSql).toContain(`(IN p ${expected.toUpperCase()})\n`);
  });

  test('keeps bigint in function parameters and return value', async () => {
    const func = await analyseRoutine('FUNCTION', [
      { parameterName: 'Return', parameterMode: 'RETURN', dataType: 'bigint(20)' },
      { parameterName: 'p', parameterMode: 'IN', dataType: 'bigint(20)' },
    ]);
    expect(func.parameters.map(x => x.dataType)).toEqual(['bigint', 'bigint']);
    expect(func.createSql).toContain('(IN p BIGINT)\nRETURNS bigint ');
  });
});
