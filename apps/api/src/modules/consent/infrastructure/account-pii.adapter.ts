import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { StoreKey } from '../../data-rights-completeness/domain/personal-data-stores';
import type { SubjectData, SubjectDataEraser, SubjectDataProvider } from '../domain/ports';

const db = () => getClient('primary');

/**
 * The accounts table is the only cleartext PII source today (008). It both contributes to a subject's
 * export and is pseudonymized on erasure. Later PII owners (010 profiles, …) register their own
 * provider/eraser; export/erasure fan out across all of them.
 */
@Injectable()
export class AccountPiiAdapter implements SubjectDataProvider, SubjectDataEraser {
  storeKey(): StoreKey {
    return 'user_profile';
  }

  async collect(tenantId: string, subjectId: string): Promise<SubjectData> {
    const a = await db().account.findFirst({ where: { id: subjectId, tenantId } });
    return {
      source: 'account',
      data: a
        ? { email: a.email, role: a.role, status: a.status, createdAt: a.createdAt.toISOString() }
        : null,
    };
  }

  async erase(tenantId: string, subjectId: string, now: Date): Promise<void> {
    // Pseudonymize identifying fields (email kept unique per tenant) and soft-delete; revoke sessions.
    await db().account.updateMany({
      where: { id: subjectId, tenantId },
      data: {
        email: `erased+${subjectId}@erased.invalid`,
        passwordHash: '',
        emailVerified: false,
        status: 'suspended',
        deletedAt: now,
      },
    });
    await db().session.updateMany({
      where: { tenantId, accountId: subjectId, revokedAt: null },
      data: { revokedAt: now },
    });
  }
}
