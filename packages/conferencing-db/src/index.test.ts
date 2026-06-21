import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createPrismaClient } from './index.js';

const TEST_URL = 'postgresql://videomeet:videomeet@localhost:5434/videomeet';

describe('createPrismaClient', () => {
  let savedDatabaseUrl: string | undefined;

  beforeEach(() => {
    savedDatabaseUrl = process.env['DATABASE_URL'];
  });

  afterEach(() => {
    if (savedDatabaseUrl === undefined) {
      delete process.env['DATABASE_URL'];
    } else {
      process.env['DATABASE_URL'] = savedDatabaseUrl;
    }
  });

  // NOTE: the Prisma 7 client is a Proxy, so `instanceof PrismaClient` does
  // not hold — assert on the API surface instead.
  it('creates a client from an explicit connection string (no connection attempted)', async () => {
    const client = createPrismaClient({ connectionString: TEST_URL });
    expect(typeof client.$disconnect).toBe('function');
    expect(typeof client.$transaction).toBe('function');
    expect(typeof client.serviceHealth.findMany).toBe('function');
    await client.$disconnect();
  });

  it('falls back to DATABASE_URL from the environment', async () => {
    process.env['DATABASE_URL'] = TEST_URL;
    const client = createPrismaClient();
    expect(typeof client.$disconnect).toBe('function');
    expect(typeof client.serviceHealth.count).toBe('function');
    await client.$disconnect();
  });

  it('throws a clear error when no connection string is available', () => {
    delete process.env['DATABASE_URL'];
    expect(() => createPrismaClient()).toThrow(/DATABASE_URL is not set/);
  });
});
