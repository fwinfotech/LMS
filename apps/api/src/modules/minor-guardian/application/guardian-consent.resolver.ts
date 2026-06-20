import { Inject, Injectable } from '@nestjs/common';
import type { Clock } from '@repo/shared-kernel';

import { CLOCK } from '../../../common/tokens';
import { type AssuranceLevel, meetsFloor } from '../domain/assurance';
import { isBannedForMinor } from '../domain/banned-category';
import { isMinor } from '../domain/minor-status';
import type {
  GuardianConsentReaderPort,
  GuardianLinkRepository,
  LatestGuardianConsent,
  MinorDirectoryPort,
} from '../domain/ports';
import {
  GUARDIAN_CONSENT_READER,
  GUARDIAN_LINK_REPOSITORY,
  MINOR_DIRECTORY,
} from '../minor-guardian.tokens';
import { MinorPolicyReader } from './minor-policy.reader';

export type GuardianConsentDecision =
  | 'not_a_minor' // subject is an adult — the gate's normal isGranted path applies
  | 'allowed' // minor with valid guardian consent
  | 'banned' // banned-category purpose — refused unconditionally
  | 'guardian_consent_missing'; // minor without valid guardian consent, age unknown, or lapsed on age-up

/**
 * The minor-aware overlay the 009 `ConsentGateGuard` consults for a protected flow (D6). For an adult
 * subject it returns `not_a_minor` and the gate's existing `isGranted` path is unchanged. For a minor:
 *  - a banned-category purpose short-circuits to `banned` BEFORE consent is consulted (INV-3);
 *  - otherwise the flow is `allowed` only while a LIVE active link exists AND the latest entry is a
 *    non-expired guardian grant whose evidence carries >= verified_contact (INV-4);
 *  - all guardian entries LAPSE on age-up — derivation reads DOB+threshold at decision time, so once the
 *    subject is no longer a minor the guardian grant ceases to satisfy the gate (INV-5, fail-closed).
 */
@Injectable()
export class GuardianConsentResolver {
  constructor(
    @Inject(MINOR_DIRECTORY) private readonly directory: MinorDirectoryPort,
    @Inject(GUARDIAN_LINK_REPOSITORY) private readonly links: GuardianLinkRepository,
    @Inject(GUARDIAN_CONSENT_READER) private readonly ledger: GuardianConsentReaderPort,
    private readonly policy: MinorPolicyReader,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async resolve(
    tenantId: string,
    minorAccountId: string,
    purpose: string,
  ): Promise<GuardianConsentDecision> {
    const now = this.clock.now();
    const dob = await this.directory.findDob(tenantId, minorAccountId);
    const threshold = await this.policy.ageThreshold(tenantId);

    // FAIL CLOSED on unknown age (CRITICAL — DPDP). With no recorded DOB we cannot prove the subject is
    // an adult, so a protected flow must NOT fall through to the adult self-consent path; a real minor
    // who never granted `date_of_birth` (so dob=null) could otherwise self-grant any protected purpose.
    // Age must be established first (and, if a minor, valid guardian consent must exist). This is kept
    // SEPARATE from `isMinor()`'s lenient null handling used by the adults-only display gate.
    if (dob === null || dob === undefined) return 'guardian_consent_missing';

    // Adults are unaffected — the gate's own isGranted path decides.
    if (!isMinor(dob, threshold, now)) return 'not_a_minor';

    // Banned categories are refused for a minor outright, before any consent is consulted (INV-3).
    const extra = await this.policy.extraBannedCategories(tenantId);
    if (isBannedForMinor(purpose, extra)) return 'banned';

    // A live, active guardian link must exist (INV-6); a revoked link unlocks nothing.
    const activeLinks = await this.links.listActiveByMinor(tenantId, minorAccountId);
    if (activeLinks.length === 0) return 'guardian_consent_missing';

    // The latest entry must be a non-expired guardian grant at >= the TENANT'S configured floor (INV-4).
    const floor = await this.policy.assuranceFloor(tenantId);
    const latest = await this.ledger.latestWithEvidence(tenantId, minorAccountId, purpose);
    return this.isValidGuardianGrant(latest, floor, now) ? 'allowed' : 'guardian_consent_missing';
  }

  private isValidGuardianGrant(
    latest: LatestGuardianConsent | null,
    floor: AssuranceLevel,
    now: Date,
  ): boolean {
    if (!latest || !latest.granted) return false;
    // expiry (mirrors 009 deriveStatus)
    if (latest.validityDays !== null) {
      const expiresAt = latest.createdAt.getTime() + latest.validityDays * 24 * 60 * 60 * 1000;
      if (expiresAt <= now.getTime()) return false;
    }
    const evidence = latest.evidence;
    if (evidence.actedBy !== 'guardian') return false;
    const assurance = typeof evidence.assuranceLevel === 'string' ? evidence.assuranceLevel : null;
    return meetsFloor(assurance, floor);
  }
}
