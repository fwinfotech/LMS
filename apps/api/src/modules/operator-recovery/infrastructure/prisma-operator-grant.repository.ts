import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { OperatorGrantRepository, OperatorGrantRow, PlaceGrantInput } from '../domain/ports';

const db = () => getClient('primary');

interface GrantRecord {
  id: string;
  tenantId: string;
  accountId: string;
  grantedBy: string;
  grantedAt: Date;
  revokedAt: Date | null;
}

const toRow = (r: GrantRecord): OperatorGrantRow => ({
  id: r.id,
  tenantId: r.tenantId,
  accountId: r.accountId,
  grantedBy: r.grantedBy,
  grantedAt: r.grantedAt,
  revokedAt: r.revokedAt,
});

/** Prisma adapter for the platform-operator grant store (053). Tenant-scoped on every method. */
@Injectable()
export class PrismaOperatorGrantRepository implements OperatorGrantRepository {
  async grant(input: PlaceGrantInput): Promise<OperatorGrantRow> {
    // Re-activate a revoked grant or insert a fresh one, keyed by the `@@unique([tenantId, accountId])`.
    // The service has already refused if a LIVE grant exists (409), so this only ever (re)activates.
    const row = await db().platformOperatorGrant.upsert({
      where: { tenantId_accountId: { tenantId: input.tenantId, accountId: input.accountId } },
      create: {
        id: input.id,
        tenantId: input.tenantId,
        accountId: input.accountId,
        grantedBy: input.grantedBy,
        grantedAt: input.grantedAt,
      },
      update: { grantedBy: input.grantedBy, grantedAt: input.grantedAt, revokedAt: null },
    });
    return toRow(row);
  }

  async findLiveGrant(tenantId: string, accountId: string): Promise<OperatorGrantRow | null> {
    const row = await db().platformOperatorGrant.findFirst({
      where: { tenantId, accountId, revokedAt: null },
    });
    return row ? toRow(row) : null;
  }

  async findById(tenantId: string, id: string): Promise<OperatorGrantRow | null> {
    const row = await db().platformOperatorGrant.findFirst({ where: { id, tenantId } });
    return row ? toRow(row) : null;
  }

  async revoke(tenantId: string, id: string, revokedAt: Date): Promise<OperatorGrantRow> {
    await db().platformOperatorGrant.updateMany({
      where: { id, tenantId, revokedAt: null },
      data: { revokedAt },
    });
    const row = await db().platformOperatorGrant.findFirstOrThrow({ where: { id, tenantId } });
    return toRow(row);
  }

  async listActive(tenantId: string): Promise<readonly OperatorGrantRow[]> {
    const rows = await db().platformOperatorGrant.findMany({
      where: { tenantId, revokedAt: null },
      orderBy: { grantedAt: 'desc' },
    });
    return rows.map(toRow);
  }
}
