const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');

let redisOptions;
class FakeRedis {
  constructor(options) {
    redisOptions = options;
  }
}

global.DBGATE_PACKAGES = { 'dbgate-tools': { getLogger: () => ({}) } };

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'ioredis') return FakeRedis;
  if (request === 'lodash') {
    return {
      omit: (obj, keys) => Object.fromEntries(Object.entries(obj).filter(([key]) => !keys.includes(key))),
      isString: value => typeof value === 'string',
      isNumber: value => typeof value === 'number',
    };
  }
  if (['async', '../frontend/driver', './Analyser', './redisDumperSupport'].includes(request)) return {};
  if (request.startsWith('dbgate-')) return {};
  return originalLoad.call(this, request, parent, isMain);
};
const driver = require('./driver');
Module._load = originalLoad;

for (const rejectUnauthorized of [false, true]) {
  test(`connect passes rejectUnauthorized=${rejectUnauthorized} to the TLS options`, async () => {
    await driver.connect({
      server: 'localhost',
      port: 6380,
      ssl: { rejectUnauthorized, password: 'secret' },
    });

    assert.deepEqual(redisOptions.tls, { rejectUnauthorized, passphrase: 'secret' });
  });
}

test('connect leaves TLS disabled without SSL', async () => {
  await driver.connect({ server: 'localhost', port: 6379 });

  assert.equal(redisOptions.tls, undefined);
});
