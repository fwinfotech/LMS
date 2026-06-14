import { getClient } from '@repo/database';

import type { RunOnceResult } from './ports';

type DbClient = ReturnType<typeof getClient>;

/** Postgres unique-violation (Prisma P2002) without binding to the Prisma error class. */
const isUniqueViolation = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && 'code' in e && (e as { code?: unknown }).code === 'P2002';

/**
 * Effectively-once execution (Art. VII). Inserts a (messageId, handler) dedup row and runs `fn` in the
 * SAME transaction — if `fn` throws, the dedup insert rolls back so it retries; a duplicate message
 * short-circuits with ran=false.
 */
export const runOnce = async (
  messageId: string,
  handler: string,
  fn: () => Promise<void>,
  db: DbClient = getClient('primary'),
): Promise<RunOnceResult> => {
  try {
    await db.$transaction(async (tx) => {
      await tx.processedMessage.create({ data: { messageId, handler } });
      await fn();
    });
    return { ran: true };
  } catch (e) {
    if (isUniqueViolation(e)) {
      return { ran: false }; // already processed
    }
    throw e;
  }
};
