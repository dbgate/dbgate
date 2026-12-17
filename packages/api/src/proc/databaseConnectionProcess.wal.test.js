// End-to-end regression test for issue #1643 - WAL file not checkpointed or removed after DbGate closes the
// connection.
//
// Forks the real databaseConnectionProcess with the real SQLite driver (plugins/dbgate-plugin-sqlite) on a
// database in WAL mode, writes a row through the normal message protocol and then ends the child the way
// the API does. The child must close its connection before exiting: SQLite then checkpoints the WAL into
// the main file and removes app.db-wal, so a copy of app.db alone contains the row.
//
// Skipped when the better-sqlite3 native module cannot be loaded in this environment.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { fork } = require('child_process');

const apiSrcDir = path.resolve(__dirname, '..');
const sqlitePluginBackend = path.resolve(__dirname, '../../../../plugins/dbgate-plugin-sqlite/src/backend/index.js');

let Database = null;
let skipReason = null;
try {
  Database = require('better-sqlite3');
  const probe = new Database(':memory:');
  probe.close();
} catch (err) {
  skipReason = `better-sqlite3 cannot be loaded: ${err.message}`;
}
if (!skipReason && !fs.existsSync(sqlitePluginBackend)) {
  skipReason = `SQLite plugin sources not found at ${sqlitePluginBackend}`;
}
if (skipReason) {
  // eslint-disable-next-line no-console
  console.warn(`Skipping databaseConnectionProcess WAL test: ${skipReason}`);
}

const describeIfSqlite = skipReason ? describe.skip : describe;

// The child runs the real API entry point (src/index.js) with the same arguments the controller passes to
// fork() ("--is-forked-api --start-process databaseConnectionProcess"). The only difference is that the
// SQLite plugin is registered from its sources first, so the test does not depend on a built plugins/dist.
function writeChildScript(dir) {
  const file = path.join(dir, 'databaseConnectionChild.js');
  fs.writeFileSync(
    file,
    `
const { createRequire } = require('module');
const apiRequire = createRequire(${JSON.stringify(path.join(apiSrcDir, 'index.js'))});
global.DBGATE_PACKAGES = {
  'dbgate-tools': apiRequire('dbgate-tools'),
  'dbgate-sqltree': apiRequire('dbgate-sqltree'),
  'dbgate-datalib': apiRequire('dbgate-datalib'),
};
const requirePlugin = apiRequire('./shell/requirePlugin');
requirePlugin('dbgate-plugin-sqlite', apiRequire(${JSON.stringify(sqlitePluginBackend)}));
apiRequire('./index.js');
`
  );
  return file;
}

function createWalDatabase(file) {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT)');
  db.close();
}

function walSize(file) {
  const walFile = `${file}-wal`;
  return fs.existsSync(walFile) ? fs.statSync(walFile).size : 0;
}

function readRowsFromMainFileOnly(file, dir) {
  const copyDir = fs.mkdtempSync(path.join(dir, 'copy-'));
  const copy = path.join(copyDir, 'app.db');
  fs.copyFileSync(file, copy);
  const db = new Database(copy);
  try {
    return db.prepare('SELECT id, name FROM items ORDER BY id').all();
  } finally {
    db.close();
  }
}

function startChild(childScript) {
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  // src/index.js reads every *_FILE variable as a file reference (Docker secrets) and exits on errors
  for (const name of Object.keys(env)) {
    if (name.endsWith('_FILE')) delete env[name];
  }
  const child = fork(childScript, ['--is-forked-api', '--start-process', 'databaseConnectionProcess'], {
    cwd: path.resolve(apiSrcDir, '..'),
    env,
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  let stderr = '';
  child.stderr.on('data', data => (stderr += data.toString()));
  const exited = new Promise(resolve => {
    child.on('exit', (code, signal) => resolve({ code, signal }));
  });
  return { child, exited, getStderr: () => stderr };
}

function waitForResponse(child, msgid, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.off('message', onMessage);
      reject(new Error(`No response to ${msgid} within ${timeoutMs} ms`));
    }, timeoutMs);
    function onMessage(message) {
      if (message?.msgtype == 'response' && message.msgid == msgid) {
        clearTimeout(timer);
        child.off('message', onMessage);
        resolve(message);
      }
    }
    child.on('message', onMessage);
  });
}

function waitForExit(exited, timeoutMs) {
  return Promise.race([exited, new Promise(resolve => setTimeout(() => resolve(null), timeoutMs).unref())]);
}

describeIfSqlite('databaseConnectionProcess with a SQLite WAL database (issue #1643)', () => {
  let tmpDir;
  let childScript;
  let running = [];

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbgate-wal-test-'));
    childScript = writeChildScript(tmpDir);
  });

  afterEach(() => {
    for (const child of running) {
      if (child.exitCode == null && child.signalCode == null) child.kill('SIGKILL');
    }
    running = [];
  });

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  async function connectAndWrite(name) {
    const dir = fs.mkdtempSync(path.join(tmpDir, `${name}-`));
    const file = path.join(dir, 'app.db');
    createWalDatabase(file);

    const started = startChild(childScript);
    running.push(started.child);
    started.child.send({
      msgtype: 'connect',
      connection: { engine: 'sqlite@dbgate-plugin-sqlite', databaseFile: file },
      structure: null,
      globalSettings: {},
    });
    const responsePromise = waitForResponse(started.child, 'write1', 15000);
    started.child.send({
      msgtype: 'runScript',
      msgid: 'write1',
      sql: "INSERT INTO items (id, name) VALUES (1, 'committed before close')",
    });
    const response = await responsePromise;
    expect(response.errorMessage).toBeUndefined();

    // precondition: the committed row is only in the WAL so far
    expect(walSize(file)).toBeGreaterThan(0);

    return { ...started, dir, file };
  }

  async function expectCheckpointed({ exited, child, getStderr, dir, file }) {
    const result = await waitForExit(exited, 10000);
    if (!result) {
      child.kill('SIGKILL');
      throw new Error(`The child process did not exit within 10 s. stderr:\n${getStderr()}`);
    }

    expect(walSize(file)).toBe(0);
    expect(readRowsFromMainFileOnly(file, dir)).toEqual([{ id: 1, name: 'committed before close' }]);
    return result;
  }

  test('a close message closes the connection, checkpoints the WAL and exits', async () => {
    const started = await connectAndWrite('close-message');

    started.child.send({ msgtype: 'close' });

    const result = await expectCheckpointed(started);
    expect(result).toEqual({ code: 0, signal: null });
  }, 30000);

  test('SIGTERM closes the connection and checkpoints the WAL before exiting', async () => {
    const started = await connectAndWrite('sigterm');

    started.child.kill('SIGTERM');

    const result = await expectCheckpointed(started);
    expect(result).toEqual({ code: 0, signal: null });
  }, 30000);

  test('the API exiting (IPC channel closed) closes the connection and checkpoints the WAL', async () => {
    const started = await connectAndWrite('disconnect');

    started.child.disconnect();

    await expectCheckpointed(started);
  }, 30000);
});
