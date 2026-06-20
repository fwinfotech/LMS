import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type {
  CreateGuardianLinkInput,
  GuardianLinkRepository,
  GuardianLinkRow,
} from '../domain/ports';

const db = () => getClient('primary');

interface Row {
  id: string;
  tenantId: string;
  guardianAccountId: string;
  minorAccountId: string;
  relationship: string;
  status: string;
  verifiedAt: Date | null;
  verifiedVia: string | null;
}

const toRow = (r: Row): GuardianLinkRow => ({
  id: r.id,
  tenantId: r.tenantId,
  guardianAccountId: r.guardianAccountId,
  minorAccountId: r.minorAccountId,
  relationship: r.relationship,
  status: r.status as GuardianLinkRow['status'],
  verifiedAt: r.verifiedAt,
  verifiedVia: r.verifiedVia,
});

/** Tenant-scoped persistence for the guardian↔minor link (036). Cleartext linkage lives only here. */
@Injectable()
export class PrismaGuardianLinkRepository implements GuardianLinkRepository {
  async create(input: CreateGuardianLinkInput): Promise<void> {
    await db().guardianLink.create({
      data: {
        id: input.id,
        tenantId: input.tenantId,
        guardianAccountId: input.guardianAccountId,
        minorAccountId: input.minorAccountId,
        relationship: input.relationship,
        status: 'pending',
      },
    });
  }

  async findById(tenantId: string, id: string): Promise<GuardianLinkRow | null> {
    const r = await db().guardianLink.findFirst({ where: { id, tenantId, deletedAt: null } });
    return r ? toRow(r) : null;
  }

  async findActive(
    tenantId: string,
    guardianAccountId: string,
    minorAccountId: string,
  ): Promise<GuardianLinkRow | null> {
    const r = await db().guardianLink.findFirst({
      where: { tenantId, guardianAccountId, minorAccountId, status: 'active', deletedAt: null },
    });
    return r ? toRow(r) : null;
  }

  async findLive(
    tenantId: string,
    guardianAccountId: string,
    minorAccountId: string,
  ): Promise<GuardianLinkRow | null> {
    const r = await db().guardianLink.findFirst({
      where: {
        tenantId,
        guardianAccountId,
        minorAccountId,
        status: { in: ['pending', 'active'] },
        deletedAt: null,
      },
    });
    return r ? toRow(r) : null;
  }

  async listActiveByGuardian(
    tenantId: string,
    guardianAccountId: string,
  ): Promise<GuardianLinkRow[]> {
    const rows = await db().guardianLink.findMany({
      where: { tenantId, guardianAccountId, status: 'active', deletedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toRow);
  }

  async listActiveByMinor(tenantId: string, minorAccountId: string): Promise<GuardianLinkRow[]> {
    const rows = await db().guardianLink.findMany({
      where: { tenantId, minorAccountId, status: 'active', deletedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toRow);
  }

  async activate(tenantId: string, id: string, verifiedVia: string, now: Date): Promise<void> {
    await db().guardianLink.updateMany({
      where: { tenantId, id },
      data: { status: 'active', verifiedAt: now, verifiedVia },
    });
  }

  async revoke(tenantId: string, id: string, now: Date): Promise<void> {
    await db().guardianLink.updateMany({
      where: { tenantId, id },
      data: { status: 'revoked', updatedAt: now },
    });
  }

  async pseudonymizeForAccount(tenantId: string, accountId: string, now: Date): Promise<void> {
    // Soft-delete + revoke every link touching this account as guardian or minor (D9, FR-010).
    await db().guardianLink.updateMany({
      where: {
        tenantId,
        deletedAt: null,
        OR: [{ guardianAccountId: accountId }, { minorAccountId: accountId }],
      },
      data: { status: 'revoked', deletedAt: now },
    });
  }
}
