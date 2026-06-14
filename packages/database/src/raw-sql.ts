import { getClient } from './client';
import type { PrismaClient } from './generated/client';
import { Prisma } from './generated/client';

/** Only these identifiers may be interpolated into raw SQL (identifiers can't be parameterized). */
const PICKABLE_TABLES = new Set(['outbox_event', 'processed_message', 'scheduler_run']);

type TxClient = Pick<PrismaClient, '$queryRaw' | '$queryRawUnsafe'>;

/**
 * `SELECT … FOR UPDATE SKIP LOCKED` durable picker (Art. VII) — consumed by 003 (outbox/jobs) and
 * 026 (retention purge). Table name is allow-listed; the limit is bound as a parameter.
 */
export const selectForUpdateSkipLocked = async <T>(
  table: string,
  limit: number,
  client: TxClient = getClient(),
): Promise<T[]> => {
  if (!PICKABLE_TABLES.has(table)) {
    throw new Error(`selectForUpdateSkipLocked: table "${table}" is not allow-listed`);
  }
  const sql = `SELECT * FROM "${table}" ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT $1`;
  return client.$queryRawUnsafe<T[]>(sql, limit);
};

/** Typed tagged-template raw query for hot/reporting paths (parameterized; injection-safe). */
export const rawQuery = async <T>(
  strings: TemplateStringsArray,
  ...values: unknown[]
): Promise<T[]> => {
  const sql = Prisma.sql(strings, ...values);
  return getClient('replica').$queryRaw<T[]>(sql);
};
