import { createHash } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { getClient, type Prisma } from '@repo/database';
import type { AuditRecord, AuditRecordPort } from '@repo/shared-kernel';

const db = () => getClient('primary');
const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

// Hash covers the stored fields only (occurredAt is not persisted), so the chain re-derives exactly.
const canonical = (r: Omit<AuditRecord, 'occurredAt'>, prevHash: string | null): string =>
  JSON.stringify({
    prevHash,
    action: r.action,
    actorId: r.actorId ?? null,
    tenantId: r.tenantId ?? null,
    resource: r.resource ?? null,
    resourceId: r.resourceId ?? null,
    metadata: r.metadata ?? {},
  });

/**
 * Append-only, hash-chained audit writer (025) realizing the 001 AuditRecord contract. Each row links to
 * the previous via hash = sha256(prevHash + canonical(record)); UPDATE/DELETE are blocked by the 002
 * trigger. A per-tenant advisory lock serializes writes so the chain stays linear under concurrency.
 */
@Injectable()
export class PrismaAuditAdapter implements AuditRecordPort {
  async record(r: AuditRecord): Promise<void> {
    const tenantId = r.tenantId ?? null;
    await db().$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        'SELECT pg_advisory_xact_lock(hashtext($1))',
        tenantId ?? 'global',
      );
      const last = await tx.auditLog.findFirst({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        select: { hash: true },
      });
      const prevHash = last?.hash ?? null;
      await tx.auditLog.create({
        data: {
          tenantId,
          action: r.action,
          actorId: r.actorId ?? null,
          resource: r.resource ?? null,
          resourceId: r.resourceId ?? null,
          correlationId: r.correlationId ?? null,
          payload: (r.metadata ?? {}) as Prisma.InputJsonValue,
          prevHash,
          hash: sha256(canonical(r, prevHash)),
        },
      });
    });
  }
}

/** Re-derive the chain to confirm no row was altered or removed (tamper-evidence check). */
export const verifyAuditChain = async (
  tenantId: string | null,
): Promise<{ valid: boolean; count: number }> => {
  const rows = await db().auditLog.findMany({ where: { tenantId }, orderBy: { createdAt: 'asc' } });
  let prevHash: string | null = null;
  for (const row of rows) {
    const expected = sha256(
      canonical(
        {
          action: row.action,
          actorId: row.actorId ?? undefined,
          tenantId: row.tenantId ?? undefined,
          resource: row.resource ?? undefined,
          resourceId: row.resourceId ?? undefined,
          metadata: (row.payload ?? {}) as Record<string, unknown>,
        },
        prevHash,
      ),
    );
    if (row.prevHash !== prevHash || row.hash !== expected)
      return { valid: false, count: rows.length };
    prevHash = row.hash;
  }
  return { valid: true, count: rows.length };
};
