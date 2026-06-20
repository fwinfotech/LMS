import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type {
  SubjectData,
  SubjectDataEraser,
  SubjectDataProvider,
} from '../../consent/domain/ports';
import type { StoreKey } from '../../data-rights-completeness/domain/personal-data-stores';

const db = () => getClient('primary');

/**
 * Federation/MFA PII adapter (040 → 037 manifest store `user_profile`). A subject's federated identity
 * links, their second-factor enrollment (a sealed TOTP seed), and their recovery codes (hashes) all key
 * to the account and are destroyed WITH the account on erasure — they are crypto-relevant identity
 * material, so they are DELETED (not merely tombstoned) when the subject is erased, alongside the account
 * pseudonymization done by `AccountPiiAdapter` under the same `user_profile` anchor store. The provider
 * surfaces the link metadata (provider + linkedAt) and the MFA-active flag in the subject's export; it
 * NEVER exports a seed, ciphertext, or recovery code (FR-017).
 */
@Injectable()
export class FederationPiiAdapter implements SubjectDataProvider, SubjectDataEraser {
  storeKey(): StoreKey {
    return 'user_profile';
  }

  async collect(tenantId: string, subjectId: string): Promise<SubjectData> {
    const [links, mfa, remaining] = await Promise.all([
      db().federatedIdentityLink.findMany({ where: { tenantId, accountId: subjectId } }),
      db().mfaEnrollment.findFirst({ where: { tenantId, accountId: subjectId } }),
      db().recoveryCode.count({ where: { tenantId, accountId: subjectId, usedAt: null } }),
    ]);
    return {
      source: 'federation',
      data: {
        federatedLinks: links.map((l) => ({
          providerId: l.providerId,
          linkedAt: l.linkedAt.toISOString(),
        })),
        secondFactorActive: mfa !== null && mfa.confirmedAt !== null,
        recoveryCodesRemaining: remaining,
      },
    };
  }

  async erase(tenantId: string, subjectId: string): Promise<void> {
    // Identity/MFA material is destroyed with the account (crypto-shred semantics): delete the links, the
    // enrollment (sealed seed), and the recovery-code hashes so nothing identifying survives.
    await Promise.all([
      db().federatedIdentityLink.deleteMany({ where: { tenantId, accountId: subjectId } }),
      db().recoveryCode.deleteMany({ where: { tenantId, accountId: subjectId } }),
      db().mfaEnrollment.deleteMany({ where: { tenantId, accountId: subjectId } }),
    ]);
  }
}
