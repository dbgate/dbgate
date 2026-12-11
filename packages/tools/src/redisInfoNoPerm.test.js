const tools = require('./index');

const previousPackages = global.DBGATE_PACKAGES;
global.DBGATE_PACKAGES = { ...previousPackages, 'dbgate-tools': tools, 'dbgate-datalib': {} };
const redisDriver = require('../../../plugins/dbgate-plugin-redis/src/backend/driver');
global.DBGATE_PACKAGES = previousPackages;

describe('Redis driver INFO permission handling', () => {
  test('getVersion falls back cleanly when INFO returns NOPERM', async () => {
    const dbhan = {
      client: {
        info: jest.fn(async () => {
          throw new Error("NOPERM User USERNAME has no permissions to run the 'info' command");
        }),
      },
    };

    const res = await redisDriver.getVersion(dbhan);
    expect(res).toEqual({
      version: '',
      versionText: 'Redis',
    });
  });

  test('listDatabases falls back cleanly when INFO returns NOPERM', async () => {
    const dbhan = {
      client: {
        info: jest.fn(async () => {
          throw new Error("NOPERM User USERNAME has no permissions to run the 'info' command");
        }),
        config: jest.fn(async () => {
          throw new Error("NOPERM User USERNAME has no permissions to run the 'config|get' command");
        }),
      },
    };

    const dbs = await redisDriver.listDatabases(dbhan);
    expect(dbs).toHaveLength(16);
    expect(dbs[0]).toEqual({ name: 'db0', extInfo: undefined, sortOrder: 0 });
  });

  test('getVersion parses redis_version when INFO succeeds', async () => {
    const dbhan = {
      client: {
        info: jest.fn(async () => '# Server\nredis_version:7.2.4\ndb0:keys=10,expires=0\n'),
      },
    };

    const res = await redisDriver.getVersion(dbhan);
    expect(res).toEqual({
      version: '7.2.4',
      versionText: 'Redis 7.2.4',
    });
  });

  test('getVersion still rethrows authentication and connection errors', async () => {
    const dbhan = {
      client: {
        info: jest.fn(async () => {
          throw new Error('NOAUTH Authentication required.');
        }),
      },
    };

    await expect(redisDriver.getVersion(dbhan)).rejects.toThrow('NOAUTH Authentication required.');
  });
});
