import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { MinorDirectoryPort, MinorIdentity } from '../domain/ports';

const db = () => getClient('primary');

/** Reads a subject's DOB + identity from the 010 profile/account (036). Tenant-scoped (Art. IV). */
@Injectable()
export class PrismaMinorDirectoryAdapter implements MinorDirectoryPort {
  async findDob(tenantId: string, accountId: string): Promise<Date | null> {
    const p = await db().userProfile.findFirst({
      where: { accountId, tenantId, deletedAt: null },
      select: { dateOfBirth: true },
    });
    return p?.dateOfBirth ?? null;
  }

  async findIdentity(tenantId: string, accountId: string): Promise<MinorIdentity | null> {
    const account = await db().account.findFirst({
      where: { id: accountId, tenantId, deletedAt: null },
      select: { id: true, profile: { select: { displayName: true } } },
    });
    if (!account) return null;
    return { displayName: account.profile?.displayName ?? null };
  }
}
