import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import { ConsentService } from '../../consent/application/consent.service';
import { meetsFloor } from '../domain/assurance';
import { isBannedForMinor } from '../domain/banned-category';
import {
  GuardianVerificationFailedError,
  MinorBannedCategoryError,
  NotYourWardError,
} from '../domain/errors';
import { hashGuardianRef } from '../domain/evidence';
import type { GuardianChallengeRepository, GuardianLinkRepository } from '../domain/ports';
import { hashChallengeToken } from '../domain/token';
import { GUARDIAN_CHALLENGE_REPOSITORY, GUARDIAN_LINK_REPOSITORY } from '../minor-guardian.tokens';
import type { GuardianConsentResult } from './dto';
import { MinorPolicyReader } from './minor-policy.reader';

/**
 * Records a guardian grant/withdrawal for a ward as an append-only `consent_record` entry (009) where
 * the subject is the minor and the guardian + assurance ride the SANITIZED evidence (hashed — no raw
 * PII in the ledger, D4/INV-9). Verifies an active link + a fresh floor-assurance challenge first, and
 * refuses banned-category purposes outright before consent is even consulted (FR-006, INV-3).
 */
@Injectable()
export class GuardianConsentService {
  constructor(
    @Inject(GUARDIAN_LINK_REPOSITORY) private readonly links: GuardianLinkRepository,
    @Inject(GUARDIAN_CHALLENGE_REPOSITORY) private readonly challenges: GuardianChallengeRepository,
    private readonly consent: ConsentService,
    private readonly policy: MinorPolicyReader,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  async record(
    principal: Principal,
    minorAccountId: string,
    purpose: string,
    granted: boolean,
    challengeToken: string,
  ): Promise<GuardianConsentResult> {
    const tenantId = principal.tenantId;
    const guardianAccountId = principal.accountId;
    const now = this.clock.now();

    // 1. The guardian must have an ACTIVE link to this ward (no cross-family action — INV-6).
    const link = await this.links.findActive(tenantId, guardianAccountId, minorAccountId);
    if (!link) throw new NotYourWardError();

    // 2. Banned categories are refused for a minor unconditionally, BEFORE consent is consulted (INV-3).
    const extra = await this.policy.extraBannedCategories(tenantId);
    if (isBannedForMinor(purpose, extra)) throw new MinorBannedCategoryError(purpose);

    // 3. A fresh, unused, unexpired challenge for THIS purpose at >= the TENANT'S configured floor must
    //    exist (FR-009). A tenant requiring identity_check refuses a verified_contact-only challenge.
    const floor = await this.policy.assuranceFloor(tenantId);
    const challenge = await this.challenges.findOpenByToken(
      tenantId,
      guardianAccountId,
      minorAccountId,
      purpose,
      hashChallengeToken(challengeToken),
      now,
    );
    if (!challenge || !meetsFloor(challenge.assuranceLevel, floor)) {
      throw new GuardianVerificationFailedError();
    }
    await this.challenges.markUsed(tenantId, challenge.id, now);

    // 4. Append to the 009 ledger as the MINOR's subject; guardian identity is ONE-WAY HASHED into the
    //    evidence here (the ledger never sees the cleartext guardian id — INV-9, D4). The cleartext
    //    guardian↔minor linkage lives only in `guardian_link`.
    await this.consent.record(tenantId, minorAccountId, purpose, granted, {
      guardianRef: hashGuardianRef(guardianAccountId),
      assuranceLevel: challenge.assuranceLevel,
      challengeRef: challenge.id,
      actedBy: 'guardian',
    });

    await this.audit.record({
      action: granted ? 'guardian.consent_granted' : 'guardian.consent_withdrawn',
      tenantId,
      actorId: guardianAccountId,
      resource: 'consent',
      resourceId: `${minorAccountId}:${purpose}`,
      occurredAt: now,
    });

    return {
      purpose,
      granted,
      recordedAt: now.toISOString(),
      assuranceLevel: challenge.assuranceLevel,
    };
  }
}
