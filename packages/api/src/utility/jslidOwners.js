const path = require('path');
const fs = require('fs');
const getJslFileName = require('./getJslFileName');
const { jsldir } = require('./directories');

// A result set (a plain jslid, <jsldir>/<jslid>.jsonl) is readable by id alone, so a user who learns
// the id of another user's result set could read its rows. The ids are random, but they used to be
// sent to every event stream (GHSA-xjfh-5q49-39f5). The user who created a result set is recorded
// here, and the jsldata routes refuse it to any other logged-in user.
//
// A result set nobody is recorded for stays readable: one made by a path not covered here (a
// premium module, a process restarted with a new map, an evicted entry) would otherwise stop
// working for its own user. The ids are random UUIDs that are no longer broadcast, so an unknown id
// is not something another user can guess.
//
// archive:// and file:// ids that point outside jsldir keep the rules they had (archive/read,
// archive/write, the confinement in getJslFileName) - only the result sets in jsldir are per user.

const MAX_ENTRIES = 100000;
const jslidUsers = new Map();
// executeSessionQuery runs a query in a client-chosen sesid of a database connection, the first
// user to use a sesid owns the result sets of that sesid
const sesidUsers = new Map();

// Identifies the logged-in user of a request. licenseUid names the login (ad:<login>, local:<login>,
// ...), while userId can be shared - AD logins without a storage row all get -1. A database login
// is a login to one connection. Basic auth sets req.auth, not req.user. null without a login.
function getRequestUserKey(req) {
  if (!req?.user) {
    return req?.auth?.user != null ? JSON.stringify(['basic-auth', req.auth.user]) : null;
  }
  return JSON.stringify([
    req.user.amoid ?? null,
    req.user.licenseUid ?? req.user.login ?? req.user.userId ?? null,
    req.user.conid ?? null,
  ]);
}

function boundedSet(map, key, value) {
  map.delete(key);
  map.set(key, value);
  if (map.size > MAX_ENTRIES) {
    map.delete(map.keys().next().value);
  }
}

function realPathOrSelf(target) {
  try {
    return fs.realpathSync(target);
  } catch (err) {
    return path.resolve(target);
  }
}

// The result set a jslid reads, or null for ids outside jsldir. archive://x/../../jsl/<id> and
// file://<jsldir>/<id>.jsonl reach the same file as <id>, so the id is taken from the resolved path.
// Lower case, as the file system may not tell cases apart.
function resultSetKey(jslid) {
  if (typeof jslid != 'string' || !jslid) return null;
  let fileName;
  try {
    fileName = getJslFileName(jslid);
  } catch (err) {
    // refused by getJslFileName - the route reports that itself
    return null;
  }
  const resolved = path.resolve(fileName);
  if (realPathOrSelf(path.dirname(resolved)) != realPathOrSelf(jsldir())) return null;
  const base = path.basename(resolved);
  if (!base.toLowerCase().endsWith('.jsonl')) return null;
  return base.substring(0, base.length - '.jsonl'.length).toLowerCase();
}

function setJslidUser(jslid, userKey) {
  const key = resultSetKey(jslid);
  if (key == null || userKey == null) return;
  boundedSet(jslidUsers, key, userKey);
}

function setJslidOwner(jslid, req) {
  setJslidUser(jslid, getRequestUserKey(req));
}

function getJslidUser(jslid) {
  const key = resultSetKey(jslid);
  return key == null ? undefined : jslidUsers.get(key);
}

// Without req the call comes from the server itself (or the desktop app), which may read anything
function canAccessJslid(jslid, req) {
  if (!req) return true;
  const owner = getJslidUser(jslid);
  if (owner == null) return true;
  return owner === getRequestUserKey(req);
}

function testJslidAccess(jslid, req) {
  if (!canAccessJslid(jslid, req)) {
    throw new Error('DBGM-00000 The result set belongs to another user');
  }
}

// A plain jslid the client chose (save-text, save-rows) becomes the caller's, unless it is someone
// else's already - then writing to it is refused, as reading is
function claimJslidForWrite(jslid, req) {
  testJslidAccess(jslid, req);
  if (req && getJslidUser(jslid) == null) {
    setJslidOwner(jslid, req);
  }
}

function claimSesidUser(sesid, req) {
  const userKey = getRequestUserKey(req);
  if (sesid == null || userKey == null || sesidUsers.has(sesid)) return;
  boundedSet(sesidUsers, sesid, userKey);
}

function getSesidUser(sesid) {
  return sesid == null ? undefined : sesidUsers.get(sesid);
}

module.exports = {
  getRequestUserKey,
  setJslidUser,
  setJslidOwner,
  getJslidUser,
  canAccessJslid,
  testJslidAccess,
  claimJslidForWrite,
  claimSesidUser,
  getSesidUser,
};
