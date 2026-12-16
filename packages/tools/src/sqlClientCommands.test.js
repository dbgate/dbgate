const { findUnsafeSqlClientCommand } = require('./sqlClientCommands');

// GHSA-wm9j-w4f7-ghx3, GHSA-hmjf-fpqm-jm5j: native restore ran shell commands of the mysql / psql
// client written in the dump file. Backslash-heavy values use String.raw, so what you read is the line.

const mysql = line => findUnsafeSqlClientCommand(line, 'mysql');
const psql = line => findUnsafeSqlClientCommand(line, 'psql');

describe('mysql', () => {
  test.each([
    String.raw`\! id > /tmp/pwned`,
    String.raw`select 1; \! id`,
    String.raw`\. /etc/other.sql`,
    String.raw`\T /tmp/out.txt`,
    String.raw`\P cat > /tmp/x`,
    String.raw`\e`,
    String.raw`\\\! id`,
    'system id',
    '  SYSTEM id',
    'system',
    'source /tmp/x.sql',
    'tee /tmp/out',
    'pager cat > /tmp/x',
    'edit',
  ])('refuses %s', line => {
    expect(mysql(line)).not.toBeNull();
  });

  test.each([
    '-- MySQL dump 10.13',
    '/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;',
    'DROP TABLE IF EXISTS `system`;',
    "INSERT INTO `t` VALUES (1,'it\\'s','C:\\\\temp\\\\!x','a\\nb','\\\\.');",
    String.raw`INSERT INTO t VALUES ('C:\\Temp\\Pager')`,
    'DELIMITER ;;',
    '  `source` varchar(50) DEFAULT NULL,',
    'select * from systems;',
    String.raw`select 'a\tb'`,
  ])('allows %s', line => {
    expect(mysql(line)).toBeNull();
  });
});

describe('psql', () => {
  test.each([
    String.raw`\! id`,
    String.raw`\!id`,
    String.raw`select 1; \! id`,
    String.raw`\o |id`,
    String.raw`\o /tmp/x`,
    String.raw`\out /tmp/x`,
    String.raw`select 1 \g |id`,
    String.raw`\gx /tmp/x`,
    String.raw`\w |id`,
    String.raw`\write /tmp/x`,
    String.raw`\i /etc/x.sql`,
    String.raw`\ir x.sql`,
    String.raw`\include_relative x.sql`,
    String.raw`\copy t from program 'id'`,
    String.raw`\COPY t to '/tmp/x'`,
    String.raw`\cd /tmp`,
    String.raw`\setenv PAGER id`,
    String.raw`\getenv x PGPASSWORD`,
    String.raw`\lo_export 1 /tmp/x`,
    String.raw`\lo_import /etc/passwd`,
    String.raw`\e`,
    String.raw`\ef`,
    String.raw`\s /tmp/history`,
    String.raw`\watch 1`,
    String.raw`\set x ` + '`id`',
    String.raw`\echo ` + '`id`',
    String.raw`\if ` + '`id`',
    String.raw`\set x 1 \\ \! id`,
    String.raw`\set x 1 \\\! id`,
    String.raw`\ofoo`,
  ])('refuses %s', line => {
    expect(psql(line)).not.toBeNull();
  });

  test.each([
    '--',
    '-- PostgreSQL database dump',
    String.raw`\connect mydb`,
    String.raw`\restrict abc123`,
    String.raw`\unrestrict abc123`,
    String.raw`\set ON_ERROR_STOP on`,
    String.raw`\echo done`,
    'COPY public.t (id, body) FROM stdin;',
    String.raw`\.`,
    // COPY data: escapes, doubled backslashes
    '1\t' + String.raw`line1\nline2\tx\\! y\N`,
    '2\t' + String.raw`C:\\out\\x \\o |id`,
    '3\t' + String.raw`line1\nUse ` + '`npm install`',
    '4\t' + String.raw`\N`,
    "INSERT INTO t VALUES ('a`b`');",
    String.raw`select '\\\\'`,
  ])('allows %s', line => {
    expect(psql(line)).toBeNull();
  });

  test('a backquote counts only after the command', () => {
    expect(psql('`x` ' + String.raw`\set y 1`)).toBeNull();
    expect(psql(String.raw`\set a 1 \set b ` + '`id`')).not.toBeNull();
  });

  test('a long line with many escapes is checked in linear time', () => {
    // a backquote search per escape made this take minutes
    const line = '1\t' + String.raw`\t `.repeat(1500000);
    const started = Date.now();
    expect(psql(line)).toBeNull();
    expect(psql(line + '`id`')).not.toBeNull();
    // well below the minutes of the quadratic search, linear takes well under a second
    expect(Date.now() - started).toBeLessThan(10000);
  });
});

test('unknown syntax is an error', () => {
  expect(() => findUnsafeSqlClientCommand('x', 'sqlplus')).toThrow();
});
