import { Inject, Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type {
  SubjectData,
  SubjectDataEraser,
  SubjectDataProvider,
} from '../../consent/domain/ports';
import type { StoreKey } from '../../data-rights-completeness/domain/personal-data-stores';
import type { GuardianLinkRepository } from '../domain/ports';
import { GUARDIAN_LINK_REPOSITORY } from '../minor-guardian.tokens';

const db = () => getClient('primary');

/**
 * Registered into 009's `SubjectDataRegistry` (036, FR-010). Contributes a subject's guardian links
 * (as both ward and guardian) and a flag for the guardian-acting consent entries to their export, and on
 * erasure pseudonymizes/soft-deletes every link touching the subject. DOB itself is handled by 010's
 * profile provider/eraser; the consent ledger + audit history are preserved.
 */
@Injectable()
export class MinorGuardianDataProvider implements SubjectDataProvider, SubjectDataEraser {
  constructor(@Inject(GUARDIAN_LINK_REPOSITORY) private readonly links: GuardianLinkRepository) {}

  // Guardian links + DOB-class data belong to the account/profile; mapped to the `user_profile` store so
  // the completeness gate (037, FR-002/014) maps this provider/eraser onto a manifest entry.
  storeKey(): StoreKey {
    return 'user_profile';
  }

  async collect(tenantId: string, subjectId: string): Promise<SubjectData> {
    const asWard = await this.links.listActiveByMinor(tenantId, subjectId);
    const asGuardian = await this.links.listActiveByGuardian(tenantId, subjectId);
    // The guardian-acting consent entries recorded for this subject (subject = the minor).
    const guardianConsents = await db().consentRecord.findMany({
      where: { tenantId, subjectId },
      orderBy: [{ createdAt: 'desc' }],
    });
    return {
      source: 'minor_guardian',
      data: {
        linksAsWard: asWard.map((l) => ({
          guardianRef: l.guardianAccountId,
          relationship: l.relationship,
          status: l.status,
          verifiedAt: l.verifiedAt?.toISOString() ?? null,
        })),
        linksAsGuardian: asGuardian.map((l) => ({
          minorRef: l.minorAccountId,
          relationship: l.relationship,
          status: l.status,
          verifiedAt: l.verifiedAt?.toISOString() ?? null,
        })),
        guardianConsents: guardianConsents
          .filter((r) => (r.evidence as Record<string, unknown> | null)?.actedBy === 'guardian')
          .map((r) => ({
            purpose: r.purpose,
            granted: r.granted,
            recordedAt: r.createdAt.toISOString(),
          })),
      },
    };
  }

  async erase(tenantId: string, subjectId: string, now: Date): Promise<void> {
    // Pseudonymize/soft-delete the cleartext links for either party; the ledger + audit are preserved.
    await this.links.pseudonymizeForAccount(tenantId, subjectId, now);
  }
}
