// Charts from tables aggregate data in the database (GROUP BY) - tests the SQL generated for each engine:
// TRUNC:* date transforms and the whole chart select (join + where + group by + order by + limit)

const engines = require('../engines');
const { testWrapper } = require('../tools');
const { runQueryOnDriver, runCommandOnDriver } = require('dbgate-tools');
const { dumpSqlSelect } = require('dbgate-sqltree');
const { limitTableChartSelect } = require('dbgate-datalib');

const UNITS = ['YEAR', 'MONTH', 'WEEK', 'DAY', 'HOUR', 'MINUTE'];

// Thursday and Sunday - weeks must start on Monday (2024-03-11)
const TRUNC_CASES = [
  [
    '2024-03-14 15:47:33',
    {
      YEAR: '2024-01-01 00:00:00',
      MONTH: '2024-03-01 00:00:00',
      WEEK: '2024-03-11 00:00:00',
      DAY: '2024-03-14 00:00:00',
      HOUR: '2024-03-14 15:00:00',
      MINUTE: '2024-03-14 15:47:00',
    },
  ],
  [
    '2024-03-17 10:05:00',
    {
      YEAR: '2024-01-01 00:00:00',
      MONTH: '2024-03-01 00:00:00',
      WEEK: '2024-03-11 00:00:00',
      DAY: '2024-03-17 00:00:00',
      HOUR: '2024-03-17 10:00:00',
      MINUTE: '2024-03-17 10:05:00',
    },
  ],
];

function getDateTimeType(driver) {
  if (driver.engine.startsWith('mysql') || driver.engine.startsWith('mariadb')) return 'datetime';
  if (driver.engine.startsWith('mssql')) return 'datetime2';
  if (driver.engine.startsWith('sqlite') || driver.engine.startsWith('libsql')) return 'text';
  return 'timestamp';
}

function dateTimeLiteral(driver, value) {
  if (driver.engine.startsWith('oracle')) return `TIMESTAMP '${value}'`;
  return `'${value}'`;
}

function readFirstValue(row) {
  return Object.values(row)[0];
}

/** SQL Server returns date-only text for date values (year, month, week, day) */
function normalizeDateText(value) {
  const text = String(value).trim();
  return text.length == 10 ? `${text} 00:00:00` : text;
}

// tables are created with quoted identifiers (~name), so names are used exactly as written
function columnName(driver, name) {
  return name;
}

describe('Table chart', () => {
  test.each(engines.map(engine => [engine.label, engine]))(
    'Date truncation for charts - %s',
    testWrapper(async (conn, driver, engine) => {
      if (!driver.dialect.supportsTableCharts) return;

      await runCommandOnDriver(conn, driver, dmp =>
        dmp.put(`CREATE TABLE ~t1 (~id int primary key, ~d ${getDateTimeType(driver)})`)
      );
      for (let i = 0; i < TRUNC_CASES.length; i++) {
        await runCommandOnDriver(conn, driver, dmp =>
          dmp.put(`INSERT INTO ~t1 (~id, ~d) VALUES (${i + 1}, ${dateTimeLiteral(driver, TRUNC_CASES[i][0])})`)
        );
      }

      for (let i = 0; i < TRUNC_CASES.length; i++) {
        for (const unit of UNITS) {
          const res = await runQueryOnDriver(conn, driver, dmp =>
            dumpSqlSelect(dmp, {
              commandType: 'select',
              from: { name: { pureName: columnName(driver, 't1') } },
              columns: [
                {
                  exprType: 'transform',
                  transform: `TRUNC:${unit}`,
                  expr: { exprType: 'column', columnName: columnName(driver, 'd') },
                  alias: 'truncated',
                },
              ],
              where: {
                conditionType: 'binary',
                operator: '=',
                left: { exprType: 'column', columnName: columnName(driver, 'id') },
                right: { exprType: 'value', value: i + 1 },
              },
            })
          );
          expect([unit, normalizeDateText(readFirstValue(res.rows[0]))]).toEqual([unit, TRUNC_CASES[i][1][unit]]);
        }
      }
    })
  );

  test.each(engines.map(engine => [engine.label, engine]))(
    'Aggregated chart select - %s',
    testWrapper(async (conn, driver, engine) => {
      if (!driver.dialect.supportsTableCharts) return;

      const commands = [
        'CREATE TABLE ~customer (~id int primary key, ~city varchar(50))',
        `CREATE TABLE ~invoice (~id int primary key, ~cid int, ~d ${getDateTimeType(driver)}, ~v decimal(10,2))`,
        "INSERT INTO ~customer (~id, ~city) VALUES (1, 'Prague')",
        "INSERT INTO ~customer (~id, ~city) VALUES (2, 'Brno')",
        `INSERT INTO ~invoice (~id, ~cid, ~d, ~v) VALUES (1, 1, ${dateTimeLiteral(driver, '2024-03-14 10:00:00')}, 10.5)`,
        `INSERT INTO ~invoice (~id, ~cid, ~d, ~v) VALUES (2, 1, ${dateTimeLiteral(driver, '2024-03-20 10:00:00')}, 4.5)`,
        `INSERT INTO ~invoice (~id, ~cid, ~d, ~v) VALUES (3, 2, ${dateTimeLiteral(driver, '2024-04-01 10:00:00')}, 7)`,
        // filtered out by WHERE
        `INSERT INTO ~invoice (~id, ~cid, ~d, ~v) VALUES (4, 2, ${dateTimeLiteral(driver, '2024-04-02 10:00:00')}, 700)`,
      ];
      for (const sql of commands) {
        await runCommandOnDriver(conn, driver, dmp => dmp.put(sql));
      }

      const col = (name, alias) => ({ exprType: 'column', columnName: columnName(driver, name), source: { alias } });
      const month = { exprType: 'transform', transform: 'TRUNC:MONTH', expr: col('d', 'basetbl') };

      // same shape as buildTableChartSelect in packages/web/src/charts/tableChartTools.ts
      const res = await runQueryOnDriver(conn, driver, dmp =>
        dumpSqlSelect(dmp, {
          commandType: 'select',
          from: {
            name: { pureName: columnName(driver, 'invoice') },
            alias: 'basetbl',
            relations: [
              {
                joinType: 'LEFT JOIN',
                name: { pureName: columnName(driver, 'customer') },
                alias: 'cid_ref',
                conditions: [
                  {
                    conditionType: 'binary',
                    operator: '=',
                    left: col('cid', 'basetbl'),
                    right: col('id', 'cid_ref'),
                  },
                ],
              },
            ],
          },
          where: {
            conditionType: 'binary',
            operator: '<',
            left: col('v', 'basetbl'),
            right: { exprType: 'value', value: 100 },
          },
          columns: [
            { ...month, alias: '__x' },
            { ...col('city', 'cid_ref'), alias: '__g' },
            { exprType: 'call', func: 'SUM', args: [col('v', 'basetbl')], alias: 'v0' },
            { exprType: 'call', func: 'COUNT', args: [{ exprType: 'raw', sql: '*' }], alias: 'v1' },
          ],
          groupBy: [month, col('city', 'cid_ref')],
          orderBy: [{ ...month, direction: 'ASC' }],
          range: { offset: 0, limit: 10001 },
        })
      );

      const rows = res.rows
        .map(row => {
          const values = Object.values(row);
          const unwrap = x => (x && typeof x == 'object' ? (x.$decimal ?? x.$bigint ?? String(x)) : x);
          return [
            String(unwrap(values[0])).substring(0, 7),
            values[1],
            Number(unwrap(values[2])),
            Number(unwrap(values[3])),
          ];
        })
        .sort();
      expect(rows).toEqual([
        ['2024-03', 'Prague', 15, 2],
        ['2024-04', 'Brno', 7, 1],
      ]);
    })
  );

  test.each(engines.map(engine => [engine.label, engine]))(
    'AVG of integer column is not truncated - %s',
    testWrapper(async (conn, driver, engine) => {
      if (!driver.dialect.supportsTableCharts) return;

      await runCommandOnDriver(conn, driver, dmp => dmp.put('CREATE TABLE ~avgtest (~id int primary key, ~qty int)'));
      await runCommandOnDriver(conn, driver, dmp => dmp.put('INSERT INTO ~avgtest (~id, ~qty) VALUES (1, 1)'));
      await runCommandOnDriver(conn, driver, dmp => dmp.put('INSERT INTO ~avgtest (~id, ~qty) VALUES (2, 2)'));

      // same expression as buildTableChartSelect creates for AVG of integer column
      // (SQL Server would return 1 for plain AVG of integers)
      const res = await runQueryOnDriver(conn, driver, dmp =>
        dumpSqlSelect(dmp, {
          commandType: 'select',
          from: { name: { pureName: 'avgtest' } },
          columns: [
            {
              exprType: 'call',
              func: 'AVG',
              args: [{ exprType: 'unaryRaw', expr: { exprType: 'column', columnName: 'qty' }, afterSql: ' * 1.0' }],
              alias: 'avg_qty',
            },
          ],
        })
      );
      const value = Object.values(res.rows[0])[0];
      const unwrapped = value && typeof value == 'object' ? (value.$decimal ?? value.$bigint ?? String(value)) : value;
      expect(Number(unwrapped)).toBeCloseTo(1.5);
    })
  );
  test.each(engines.map(engine => [engine.label, engine]))(
    'Date truncation of Unix time values - %s',
    testWrapper(async (conn, driver, engine) => {
      if (!driver.dialect.supportsTableCharts) return;
      if (!driver.engine.startsWith('sqlite') && !driver.engine.startsWith('libsql')) return;

      // SQLite has no date type - dates can be stored as text, Unix time in seconds or in milliseconds
      await runCommandOnDriver(conn, driver, dmp =>
        dmp.put('CREATE TABLE ~unixdates (~id int primary key, ~d datetime)')
      );
      const values = ["'2024-03-14 15:47:33'", '1710431253', '1710431253000'];
      for (let i = 0; i < values.length; i++) {
        await runCommandOnDriver(conn, driver, dmp =>
          dmp.put(`INSERT INTO ~unixdates (~id, ~d) VALUES (${i + 1}, ${values[i]})`)
        );
      }

      for (const unit of UNITS) {
        const res = await runQueryOnDriver(conn, driver, dmp =>
          dumpSqlSelect(dmp, {
            commandType: 'select',
            from: { name: { pureName: 'unixdates' } },
            columns: [
              {
                exprType: 'transform',
                transform: `TRUNC:${unit}`,
                expr: { exprType: 'column', columnName: 'd' },
                alias: 'truncated',
              },
            ],
            orderBy: [{ exprType: 'column', columnName: 'id', direction: 'ASC' }],
          })
        );
        const expected = TRUNC_CASES[0][1][unit];
        expect([unit, res.rows.map(readFirstValue)]).toEqual([unit, [expected, expected, expected]]);
      }
    })
  );
  test.each(engines.map(engine => [engine.label, engine]))(
    'Limit of aggregated chart select - %s',
    testWrapper(async (conn, driver, engine) => {
      if (!driver.dialect.supportsTableCharts) return;

      const commands = [
        'CREATE TABLE ~sales (~id int primary key, ~city varchar(50), ~v int)',
        "INSERT INTO ~sales (~id, ~city, ~v) VALUES (1, 'Prague', 10)",
        "INSERT INTO ~sales (~id, ~city, ~v) VALUES (2, 'Prague', 5)",
        "INSERT INTO ~sales (~id, ~city, ~v) VALUES (3, 'Brno', 7)",
        "INSERT INTO ~sales (~id, ~city, ~v) VALUES (4, 'Ostrava', 1)",
      ];
      for (const sql of commands) {
        await runCommandOnDriver(conn, driver, dmp => dmp.put(sql));
      }

      const city = { exprType: 'column', columnName: 'city', source: { alias: 'basetbl' } };
      const select = {
        commandType: 'select',
        from: { name: { pureName: 'sales' }, alias: 'basetbl' },
        columns: [
          { ...city, alias: '__x' },
          {
            exprType: 'call',
            func: 'SUM',
            args: [{ exprType: 'column', columnName: 'v', source: { alias: 'basetbl' } }],
            alias: 'v0',
          },
        ],
        groupBy: [city],
      };

      // OFFSET/FETCH (or LIMIT) of current server versions, ROW_NUMBER() of older SQL Server and Oracle
      for (const dialect of [driver.dialect, { rowNumberOverPaging: true }]) {
        const res = await runQueryOnDriver(conn, driver, dmp =>
          dumpSqlSelect(dmp, limitTableChartSelect(select, city, 2, dialect))
        );
        const rows = res.rows.map(row => {
          const value = row.v0 ?? row.V0;
          return [
            row.__x ?? row.__X,
            Number(value && typeof value == 'object' ? (value.$bigint ?? value.$decimal) : value),
          ];
        });
        expect([dialect.rowNumberOverPaging ? 'row_number' : 'range', rows]).toEqual([
          dialect.rowNumberOverPaging ? 'row_number' : 'range',
          [
            ['Brno', 7],
            ['Ostrava', 1],
          ],
        ]);
      }
    })
  );
});
