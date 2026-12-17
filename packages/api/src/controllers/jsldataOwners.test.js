// GHSA-xjfh-5q49-39f5: any logged-in user who knew the id of another user's result set (a plain
// jslid in jsldir) could read its rows through the jsldata routes. A result set is now tied to the
// user who created it.

const fs = require('fs');
const os = require('os');
const path = require('path');

const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'dbgate-jslowners-'));
process.env.WORKSPACE_DIR = workspace;

jest.mock('../shell', () => ({}));
jest.mock('../utility/hasPermission', () => ({ testStandardPermission: jest.fn() }));

const { jsldir } = require('../utility/directories');
const jslidOwners = require('../utility/jslidOwners');
const { checkShellFunctionCall } = require('../utility/jsonScriptAccess');
const jsldata = require('./jsldata');

const alice = { user: { amoid: 'logins', login: 'alice' } };
const bob = { user: { amoid: 'logins', login: 'bob' } };

let counter = 0;
function makeResultSet(owner) {
  counter += 1;
  const jslid = `0e0ef5b3-0dce-491b-99ad-${String(counter).padStart(12, '0')}`;
  fs.writeFileSync(
    path.join(jsldir(), `${jslid}.jsonl`),
    '{"__isStreamHeader":true,"columns":[{"columnName":"secret"}]}\n{"secret":"PRIVATE"}\n'
  );
  fs.writeFileSync(path.join(jsldir(), `${jslid}.jsonl.stats`), JSON.stringify({ jslid, rowCount: 1 }));
  if (owner) jslidOwners.setJslidOwner(jslid, owner);
  return jslid;
}

afterAll(() => {
  fs.rmSync(workspace, { recursive: true, force: true });
});

test('the owner reads its result set', async () => {
  const jslid = makeResultSet(alice);
  expect(await jsldata.getRows({ jslid, offset: 0, limit: 10 }, alice)).toEqual([{ secret: 'PRIVATE' }]);
  expect(await jsldata.exists({ jslid }, alice)).toBe(true);
  expect((await jsldata.getInfo({ jslid }, alice)).__isStreamHeader).toBe(true);
  expect(jsldata.getStats({ jslid }, alice).rowCount).toBe(1);
  expect(await jsldata.loadFieldValues({ jslid, field: 'secret', search: '' }, alice)).toEqual([{ value: 'PRIVATE' }]);
  await jsldata.closeDataStore(jslid);
});

test('another user does not read it', async () => {
  const jslid = makeResultSet(alice);
  expect(await jsldata.getRows({ jslid, offset: 0, limit: 10 }, bob)).toEqual([]);
  expect(await jsldata.exists({ jslid }, bob)).toBe(false);
  expect(await jsldata.getInfo({ jslid }, bob)).toBe(null);
  expect(jsldata.getStats({ jslid }, bob)).toEqual({});
  expect(await jsldata.loadFieldValues({ jslid, field: 'secret', search: '' }, bob)).toEqual([]);
  await expect(jsldata.buildChart({ jslid }, bob)).rejects.toThrow(/another user/);
  await expect(jsldata.extractTimelineChart({ jslid }, bob)).rejects.toThrow(/another user/);
  await expect(checkShellFunctionCall('jslDataReader', { jslid }, bob)).rejects.toThrow(/another user/);
});

test('another user does not stream it', async () => {
  const jslid = makeResultSet(alice);
  const resBob = { status: jest.fn(() => resBob), json: jest.fn(), setHeader: jest.fn() };
  await jsldata.streamRows({ query: { jslid }, on: jest.fn(), ...bob }, resBob);
  expect(resBob.status).toHaveBeenCalledWith(404);
  expect(resBob.setHeader).not.toHaveBeenCalled();
});

test('another user does not overwrite it', async () => {
  const jslid = makeResultSet(alice);
  await expect(jsldata.saveText({ jslid, text: 'x' }, bob)).rejects.toThrow(/another user/);
  await expect(jsldata.saveRows({ jslid, rows: [] }, bob)).rejects.toThrow(/another user/);
  expect(fs.readFileSync(path.join(jsldir(), `${jslid}.jsonl`), 'utf-8')).toContain('PRIVATE');
});

test('the same file through file:// or archive:// is checked as well', async () => {
  const jslid = makeResultSet(alice);
  const viaFile = `file://${path.join(jsldir(), `${jslid}.jsonl`)}`;
  expect(await jsldata.getRows({ jslid: viaFile, offset: 0, limit: 10 }, bob)).toEqual([]);
  expect(await jsldata.getRows({ jslid: jslid.toUpperCase(), offset: 0, limit: 10 }, bob)).toEqual([]);
  expect(jslidOwners.canAccessJslid(`archive://f/../../jsl/${jslid}`, bob)).toBe(false);
});

test("a result set the client saves under its own id is the caller's", async () => {
  const jslid = '6b3f8a52-8f4e-4c1a-9e3d-0f1e2d3c4b5a';
  await jsldata.saveRows({ jslid, rows: [{ a: 1 }] }, alice);
  expect(await jsldata.getRows({ jslid, offset: 0, limit: 10 }, alice)).toEqual([{ a: 1 }]);
  expect(await jsldata.getRows({ jslid, offset: 0, limit: 10 }, bob)).toEqual([]);
  await jsldata.closeDataStore(jslid);
});

test('the server itself and a result set nobody is recorded for are not restricted', async () => {
  const owned = makeResultSet(alice);
  expect(await jsldata.getRows({ jslid: owned, offset: 0, limit: 10 })).toEqual([{ secret: 'PRIVATE' }]);
  await jsldata.closeDataStore(owned);
  const unknown = makeResultSet(null);
  expect(await jsldata.getRows({ jslid: unknown, offset: 0, limit: 10 }, bob)).toEqual([{ secret: 'PRIVATE' }]);
  await jsldata.closeDataStore(unknown);
});

test('a session query result set belongs to the user of the session', () => {
  jslidOwners.claimSesidUser('ses-1', alice);
  jslidOwners.claimSesidUser('ses-1', bob);
  const jslid = makeResultSet(null);
  jslidOwners.setJslidUser(jslid, jslidOwners.getSesidUser('ses-1'));
  expect(jslidOwners.canAccessJslid(jslid, alice)).toBe(true);
  expect(jslidOwners.canAccessJslid(jslid, bob)).toBe(false);
});
