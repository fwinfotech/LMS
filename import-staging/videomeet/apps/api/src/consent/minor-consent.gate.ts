import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import { PRISMA } from '../database/database.module.js';

/**
 * Feature 023 — the minor age-gate (DPDP s.9). A SINGLETON injecting the RAW global
 * PrismaClient ONLY (the ConsentEvaluator / ConsentRequirementResolver precedent — NOT
 * TenantPrismaService, which is request-scoped and would poison the singleton evaluator that
 * injects this). Scopes every read by organizationId explicitly.
 *
 * The invariant NO-MINOR-CONSENT-WITHOUT-VERIFIED-GUARDIAN: a subject declared a minor
 * (SubjectAgeProfile.isMinor=true) is BLOCKED for a policy version until a VERIFIED
 * GuardianConsentVerification exists for that EXACT (org, subjectKey, policyVersionId). The
 * gate is OPT-IN: a subject with NO SubjectAgeProfile row is treated as a NON-minor, so the
 * entire existing adult consent corpus is unaffected (default behavior unchanged).
 *
 * The ConsentEvaluator injects this and calls {@link isBlockedForMinor} in standingFor() to
 * force REQUIRED for an unverified minor — so every downstream gate (join 004 / recording 008 /
 * file 010 / template 011) and the participant getRequired inherit the block with ZERO consumer
 * changes (FR-006).
 */
@Injectable()
export class MinorConsentGate {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /** True iff the subject has a SubjectAgeProfile declared isMinor (else: no profile ⇒ adult). */
  async isDeclaredMinor(organizationId: string, subjectKey: string): Promise<boolean> {
    const profile = await this.prisma.subjectAgeProfile.findUnique({
      where: { organizationId_subjectKey: { organizationId, subjectKey } },
      select: { isMinor: true },
    });
    return profile?.isMinor === true;
  }

  /** True iff a VERIFIED guardian ceremony exists for the EXACT (org, subject, version). */
  async hasVerifiedGuardianConsent(
    organizationId: string,
    subjectKey: string,
    policyVersionId: string,
  ): Promise<boolean> {
    const verified = await this.prisma.guardianConsentVerification.findFirst({
      where: { organizationId, subjectKey, policyVersionId, status: 'VERIFIED' },
      select: { id: true },
    });
    return verified !== null;
  }

  /**
   * The gate decision (default-deny). TRUE ⇒ this subject is a declared minor with NO VERIFIED
   * guardian consent for the exact version, so their consent is INVALID (the evaluator forces
   * REQUIRED). FALSE ⇒ not a minor (no profile, or an adult band) OR a minor WITH a verified
   * guardian — the normal standing governs. Version-pinned: a verification for a different
   * version does not unblock this one.
   */
  async isBlockedForMinor(
    organizationId: string,
    subjectKey: string,
    policyVersionId: string,
  ): Promise<boolean> {
    if (!(await this.isDeclaredMinor(organizationId, subjectKey))) {
      return false; // No profile / adult ⇒ never blocked by the minor gate (opt-in, FR-010).
    }
    return !(await this.hasVerifiedGuardianConsent(
      organizationId,
      subjectKey,
      policyVersionId,
    ));
  }
}
