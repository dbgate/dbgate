const tools = require('./index');

const previousPackages = global.DBGATE_PACKAGES;
global.DBGATE_PACKAGES = { ...previousPackages, 'dbgate-tools': tools };
const Analyser = require('../../../plugins/dbgate-plugin-postgres/src/backend/Analyser');
const drivers = require('../../../plugins/dbgate-plugin-postgres/src/frontend/drivers');
global.DBGATE_PACKAGES = previousPackages;

async function analyseTables(engine, tableRow, { hasRelationSize }) {
  const driver = {
    ...drivers.find(x => x.engine == engine),
    query: jest.fn(async (dbhan, sql) => {
      if (!hasRelationSize && sql.includes('pg_relation_size')) throw new Error('unknown function: pg_relation_size()');
      return { rows: sql.includes("c.relkind IN ('r', 'p', 'f')") && sql.includes('size_bytes') ? [tableRow] : [] };
    }),
  };
  const analyser = new Analyser({ database: 'test' }, driver);
  analyser.feedback = jest.fn();
  return (await analyser._runAnalysis()).tables;
}

const row = { schema_name: 'public', pure_name: 'customers' };

test('CockroachDB lists tables without pg_relation_size', async () => {
  const tables = await analyseTables('cockroach@dbgate-plugin-postgres', row, { hasRelationSize: false });

  expect(tables.map(x => x.pureName)).toEqual(['customers']);
});

test('PostgreSQL still reads table sizes', async () => {
  const tables = await analyseTables(
    'postgres@dbgate-plugin-postgres',
    { ...row, size_bytes: 8192 },
    { hasRelationSize: true }
  );

  expect(tables[0].sizeBytes).toBe(8192);
});
