import { Inject, Injectable } from '@nestjs/common';
import type {
  ConsentPolicy,
  ConsentPolicyVersion,
  OrgRole,
  PrismaClient,
} from '@repo/database';
import { PRISMA } from '../database/database.module.js';
import { MinorConsentGate } from './minor-consent.gate.js';

/** The standing of one required policy for a subject. */
export type ConsentStanding = 'ACCEPTED' | 'REQUIRED';

/** The per-policy result the evaluator returns (one source of truth, data-model §8). */
export interface ConsentPolicyEvaluation {
  readonly policy: ConsentPolicy;
  /** The currently-effective version (greatest version whose effectiveFrom <= now). */
  readonly effectiveVersion: ConsentPolicyVersion;
  readonly standing: ConsentStanding;
}

/** The overall evaluation for a subject against a set of required policy keys. */
export interface ConsentEvaluation {
  readonly items: readonly ConsentPolicyEvaluation[];
  /** True ⇒ every required policy with an effective version is ACCEPTED ⇒ not blocked. */
  readonly allSatisfied: boolean;
  /** The version ids still REQUIRED (unaccepted) — for the client prompt / join verdict. */
  readonly unacceptedVersionIds: readonly string[];
}

/** The subject the evaluator resolves a standing for. */
export interface ConsentSubject {
  /** 'acct:<id>' | 'guest:<id>' — matches ConsentRecord.subjectKey. */
  readonly subjectKey: string;
  /** The subject's org role (or null for a guest) — used for audienceRole filtering. */
  readonly role: OrgRole | null;
}

/**
 * T016 — the ONE source of truth all four gates (join 004 / recording 008 / file 010 /
 * template 011) + the participant required-notices read call (data-model §8). Given
 * `(organizationId, subject, requiredPolicyKeys[])` (and `now`), it:
 *   (1) resolves the required ConsentPolicy rows (status=ACTIVE, audienceRole matching the
 *       subject's role or null),
 *   (2) finds each policy's CURRENTLY-EFFECTIVE version (greatest version whose
 *       effectiveFrom <= now; none ⇒ that policy imposes no requirement yet),
 *   (3) reads the LATEST ConsentRecord for (org, subjectKey, that-version-id) desc, and
 *   (4) returns per-policy standing (ACCEPTED / REQUIRED) + an overall allSatisfied.
 *
 * Uses the RAW global PrismaClient scoped by org (the 004/006/008/010/011 split — no
 * request-scoped tenant client, so the public/meeting-keyed gates introduce no cycle).
 * DEFAULT-DENY: any ambiguity / unknown ⇒ blocked (FR-021/Article I). The latest decision
 * governs; ACCEPT ⇒ satisfied, DECLINE/WITHDRAW/none ⇒ blocked (FR-008).
 */
@Injectable()
export class ConsentEvaluator {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    // Feature 023 — the minor age-gate (a SINGLETON over raw PRISMA, matching this evaluator's
    // shape so injecting it does not poison the singleton). Forces REQUIRED for a declared
    // minor with no VERIFIED guardian consent for the effective version (FR-006).
    private readonly minorGate: MinorConsentGate,
  ) {}

  /**
   * Evaluate the subject's standing against every ACTIVE policy in the org whose `key`
   * is in `requiredPolicyKeys` and whose audienceRole matches (or is null). A policy with
   * no currently-effective version imposes NO requirement (safe default). An empty
   * required set (no policy applies) ⇒ allSatisfied:true.
   */
  async evaluate(input: {
    organizationId: string;
    subject: ConsentSubject;
    requiredPolicyKeys: readonly string[];
    now?: Date;
  }): Promise<ConsentEvaluation> {
    const now = input.now ?? new Date();
    if (input.requiredPolicyKeys.length === 0) {
      return { items: [], allSatisfied: true, unacceptedVersionIds: [] };
    }

    // A guest (no membership) joins via link as a PARTICIPANT/CLIENT — treat the guest's
    // effective audience role as PARTICIPANT so a policy scoped to PARTICIPANT applies to
    // them (the data principal being consented). A member uses their actual role.
    const effectiveRole: OrgRole = input.subject.role ?? 'PARTICIPANT';
    const policies = await this.prisma.consentPolicy.findMany({
      where: {
        organizationId: input.organizationId,
        status: 'ACTIVE',
        key: { in: [...new Set(input.requiredPolicyKeys)] },
        // audienceRole null = all audiences; else must match the subject's effective role.
        OR: [{ audienceRole: null }, { audienceRole: effectiveRole }],
      },
    });

    const items: ConsentPolicyEvaluation[] = [];
    const unacceptedVersionIds: string[] = [];
    for (const policy of policies) {
      const effectiveVersion = await this.currentlyEffectiveVersion(
        input.organizationId,
        policy.id,
        now,
      );
      if (effectiveVersion === null) {
        // No currently-effective version ⇒ this policy imposes no requirement yet.
        continue;
      }
      const standing = await this.standingFor(
        input.organizationId,
        input.subject.subjectKey,
        effectiveVersion.id,
      );
      items.push({ policy, effectiveVersion, standing });
      if (standing !== 'ACCEPTED') {
        unacceptedVersionIds.push(effectiveVersion.id);
      }
    }

    return {
      items,
      allSatisfied: unacceptedVersionIds.length === 0,
      unacceptedVersionIds,
    };
  }

  /**
   * The currently-effective version of a policy: the greatest `version` whose
   * `effectiveFrom <= now`. A future-dated draft (effectiveFrom > now) is NOT effective
   * (C5). Null when the policy has no effective version yet.
   */
  async currentlyEffectiveVersion(
    organizationId: string,
    policyId: string,
    now: Date,
  ): Promise<ConsentPolicyVersion | null> {
    return this.prisma.consentPolicyVersion.findFirst({
      where: {
        organizationId,
        policyId,
        effectiveFrom: { lte: now },
      },
      orderBy: { version: 'desc' },
    });
  }

  /**
   * The LATEST decision for (org, subjectKey, version) governs (FR-008): ACCEPT ⇒
   * ACCEPTED; DECLINE/WITHDRAW/none ⇒ REQUIRED (default-deny). Version-pinned — an accept
   * of a DIFFERENT version never appears here.
   *
   * Feature 023 — the minor age-gate (FR-006): even if the latest decision is ACCEPT, a
   * subject DECLARED a minor with NO VERIFIED guardian consent for THIS exact version is
   * forced to REQUIRED (their self-acceptance is not valid under DPDP s.9). A non-minor (no
   * profile / adult band) or a minor WITH a verified guardian is unaffected — the normal
   * ACCEPT standing governs. This is the ONE place the block is enforced, so every consumer
   * inherits it. The check runs FIRST so the gate is total even with no consent record yet.
   */
  private async standingFor(
    organizationId: string,
    subjectKey: string,
    policyVersionId: string,
  ): Promise<ConsentStanding> {
    if (
      await this.minorGate.isBlockedForMinor(
        organizationId,
        subjectKey,
        policyVersionId,
      )
    ) {
      return 'REQUIRED';
    }
    const latest = await this.prisma.consentRecord.findFirst({
      where: { organizationId, subjectKey, policyVersionId },
      orderBy: { createdAt: 'desc' },
    });
    return latest?.decision === 'ACCEPT' ? 'ACCEPTED' : 'REQUIRED';
  }
}
