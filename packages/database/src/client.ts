import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from './generated/client';

export type DbMode = 'primary' | 'replica';

let primaryClient: PrismaClient | undefined;
let replicaClient: PrismaClient | undefined;

const create = (connectionString: string): PrismaClient =>
  new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

/**
 * Returns a pooled PrismaClient. `replica` routes heavy reporting to DATABASE_REPLICA_URL when set,
 * else falls back to primary (read-your-writes stay on primary). Art. IX.
 */
export const getClient = (mode: DbMode = 'primary'): PrismaClient => {
  if (mode === 'replica') {
    const url = process.env.DATABASE_REPLICA_URL;
    if (url !== undefined && url !== '') {
      replicaClient ??= create(url);
      return replicaClient;
    }
  }
  primaryClient ??= create(process.env.DATABASE_URL ?? '');
  return primaryClient;
};

/** Cheap readiness probe (consumed by apps/api /readiness, Art. XIII). */
export const ping = async (client: PrismaClient = getClient()): Promise<boolean> => {
  try {
    await client.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
};

export const disconnectAll = async (): Promise<void> => {
  await Promise.all([primaryClient?.$disconnect(), replicaClient?.$disconnect()]);
  primaryClient = undefined;
  replicaClient = undefined;
};
