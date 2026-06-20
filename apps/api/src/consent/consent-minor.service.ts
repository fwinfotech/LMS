import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@repo/database';
import type {
  ConsentAgeBand,
  GuardianConsentVerification,
  GuardianVerificationStatus,
  SubjectAgeProfile,
} from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { ConsentEvents } from '../audit/consent-events.js';
import { AppException } from '../common/app.exception.js';
import type { RequestActor } from '../common/request-actor.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { ConsentEvaluator } from './consent-evaluator.service.js';
import type {
  CompleteGuardianVerificationDto,
  DeclareSubjectAgeDto,
  GuardianVerificationDto,
  StartGuardianVerificationDto,
  SubjectAgeProfileDto,
} from './dto/consent-minor.dto.js';

/** The minor age bands (UNDER_13 | AGE_13_17) — the under-18 enforcement input (FR-002). */
const MINOR_BANDS: ReadonlySet<ConsentAgeBand> = new Set<ConsentAgeBand>([
  'UNDER_13',
  'AGE_13_17',
]);

/**
 * Feature 023 — the admin ceremony plane (DPDP s.9) over the request-scoped
 * TenantPrismaService (the ConsentAdminService precedent — auto tenant-scoped at the
 * data-access layer, Article VII). Three audited, idempotent operations:
 *
 *  - declareSubjectAge: upsert a SubjectAgeProfile (mutable re-declaration) + audit
 *    consent.minor_flagged (PII-free — ageBand/isMinor, NEVER the DOB).
 *  - startGuardianVerification: insert a PENDING ceremony version-pinned to the policy's
 *    currently-effective version; a duplicate active ceremony → 409 (P2002) +
 *    consent.guardian_verification_started.
 *  - completeGuardianVerification: transition PENDING → VERIFIED|REJECTED (idempotent — a
 *    re-verify of a VERIFIED row is a no-op; the DB state-guard refuses any revert) +
 *    consent.guardian_verified on a VERIFIED outcome.
 *
 * A foreign org/id is NOT_FOUND by construction (the tenant client scopes every read/write).
 */
@Injectable()
export class ConsentMinorService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly audit: AuditRecorder,
    private readonly evaluator: ConsentEvaluator,
  ) {}

  /** Declare (upsert) a subject's age band; audited PII-free (FR-001/FR-002). */
  async declareSubjectAge(
    actor: RequestActor,
    dto: DeclareSubjectAgeDto,
  ): Promise<SubjectAgeProfileDto> {
    const { subjectKey, subjectAccountId, subjectGuestId } = this.subjectOf(
      dto.subjectType,
      dto.subjectAccountId,
      dto.subjectGuestId,
    );
    const isMinor = MINOR_BANDS.has(dto.ageBand);
    const dateOfBirth = dto.dateOfBirth !== undefined ? new Date(dto.dateOfBirth) : null;

    const profile = await this.tenantPrisma.tenant.subjectAgeProfile.upsert({
      where: {
        organizationId_subjectKey: {
          organizationId: this.tenantPrisma.organizationId,
          subjectKey,
        },
      },
      create: {
        organizationId: this.tenantPrisma.organizationId,
        subjectKey,
        subjectType: dto.subjectType,
        subjectAccountId,
        subjectGuestId,
        ageBand: dto.ageBand,
        isMinor,
        dateOfBirth,
        declaredByAccountId: actor.accountId,
        correlationId: actor.correlationId,
      },
      update: {
        subjectType: dto.subjectType,
        subjectAccountId,
        subjectGuestId,
        ageBand: dto.ageBand,
        isMinor,
        dateOfBirth,
        declaredByAccountId: actor.accountId,
        correlationId: actor.correlationId,
      },
    });

    await this.audit.record(
      ConsentEvents.minorFlagged({
        organizationId: this.tenantPrisma.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        profileId: profile.id,
        subjectKey,
        ageBand: profile.ageBand,
        isMinor: profile.isMinor,
        correlationId: actor.correlationId,
      }),
    );
    return this.toProfile(profile);
  }

  /** Start (PENDING) a guardian ceremony, version-pinned; a duplicate active ceremony → 409. */
  async startGuardianVerification(
    actor: RequestActor,
    policyId: string,
    dto: StartGuardianVerificationDto,
  ): Promise<GuardianVerificationDto> {
    const { subjectKey, subjectAccountId, subjectGuestId } = this.subjectOf(
      dto.subjectType,
      dto.subjectAccountId,
      dto.subjectGuestId,
    );
    const policy = await this.tenantPrisma.tenant.consentPolicy.findUnique({
      where: { id: policyId },
      select: { id: true },
    });
    if (policy === null) throw this.policyNotFound();

    const effective = await this.evaluator.currentlyEffectiveVersion(
      this.tenantPrisma.organizationId,
      policyId,
      new Date(),
    );
    if (effective === null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONSENT_VERSION_CONFLICT',
        'The policy has no currently-effective version to verify against',
      );
    }

    let verification: GuardianConsentVerification;
    try {
      verification = await this.tenantPrisma.tenant.guardianConsentVerification.create({
        data: {
          organizationId: this.tenantPrisma.organizationId,
          subjectKey,
          subjectType: dto.subjectType,
          subjectAccountId,
          subjectGuestId,
          policyId,
          policyVersionId: effective.id,
          guardianActorType: dto.guardianActorType,
          guardianAccountId: dto.guardianAccountId ?? null,
          guardianGuestId: dto.guardianGuestId ?? null,
          guardianRelationship: dto.guardianRelationship ?? null,
          status: 'PENDING',
          method: dto.method ?? null,
          declaredByAccountId: actor.accountId,
          correlationId: actor.correlationId,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw this.verificationConflict(
          'A guardian verification already exists for this subject + version',
        );
      }
      throw error;
    }

    await this.audit.record(
      ConsentEvents.guardianVerificationStarted({
        organizationId: this.tenantPrisma.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        verificationId: verification.id,
        subjectKey,
        policyId,
        version: effective.version,
        relationship: verification.guardianRelationship,
        correlationId: actor.correlationId,
      }),
    );
    return this.toVerification(verification, effective.version);
  }

  /** Complete (PENDING → VERIFIED|REJECTED) a guardian ceremony; idempotent (FR-004). */
  async completeGuardianVerification(
    actor: RequestActor,
    verificationId: string,
    dto: CompleteGuardianVerificationDto,
  ): Promise<GuardianVerificationDto> {
    const existing = await this.tenantPrisma.tenant.guardianConsentVerification.findUnique({
      where: { id: verificationId },
    });
    if (existing === null) throw this.verificationNotFound();

    const version = await this.versionNumberOf(existing.policyVersionId);

    // Idempotent: re-completing to the SAME terminal status is a no-op (returns current).
    if (existing.status === dto.status) {
      return this.toVerification(existing, version);
    }
    // Default-deny against a revert of a verified ceremony (the DB trigger is the backstop).
    if (existing.status === 'VERIFIED') {
      throw this.verificationConflict(
        'A VERIFIED guardian verification cannot be changed (append-only)',
      );
    }

    const updated = await this.tenantPrisma.tenant.guardianConsentVerification.update({
      where: { id: verificationId },
      data: {
        status: dto.status,
        ...(dto.method !== undefined ? { method: dto.method } : {}),
        ...(dto.status === 'VERIFIED' ? { verifiedAt: new Date() } : {}),
        correlationId: actor.correlationId,
      },
    });

    if (updated.status === 'VERIFIED') {
      await this.audit.record(
        ConsentEvents.guardianVerified({
          organizationId: this.tenantPrisma.organizationId,
          actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
          verificationId: updated.id,
          subjectKey: updated.subjectKey,
          policyId: updated.policyId,
          version,
          method: updated.method,
          correlationId: actor.correlationId,
        }),
      );
    }
    return this.toVerification(updated, version);
  }

  // --- helpers ----------------------------------------------------------------

  private subjectOf(
    subjectType: 'ACCOUNT' | 'GUEST',
    accountId: string | undefined,
    guestId: string | undefined,
  ): { subjectKey: string; subjectAccountId: string | null; subjectGuestId: string | null } {
    if (subjectType === 'ACCOUNT') {
      if (accountId === undefined) {
        throw this.invalidSubject('subjectAccountId is required when subjectType=ACCOUNT');
      }
      return { subjectKey: `acct:${accountId}`, subjectAccountId: accountId, subjectGuestId: null };
    }
    if (guestId === undefined) {
      throw this.invalidSubject('subjectGuestId is required when subjectType=GUEST');
    }
    return { subjectKey: `guest:${guestId}`, subjectAccountId: null, subjectGuestId: guestId };
  }

  private async versionNumberOf(policyVersionId: string): Promise<number> {
    const row = await this.tenantPrisma.tenant.consentPolicyVersion.findUnique({
      where: { id: policyVersionId },
      select: { version: true },
    });
    return row?.version ?? 0;
  }

  private toProfile(profile: SubjectAgeProfile): SubjectAgeProfileDto {
    return {
      id: profile.id,
      subjectKey: profile.subjectKey,
      ageBand: profile.ageBand,
      isMinor: profile.isMinor,
      updatedAt: profile.updatedAt.toISOString(),
    };
  }

  private toVerification(
    v: GuardianConsentVerification,
    version: number,
  ): GuardianVerificationDto {
    return {
      id: v.id,
      subjectKey: v.subjectKey,
      policyId: v.policyId,
      policyVersionId: v.policyVersionId,
      version,
      status: v.status as GuardianVerificationStatus,
      guardianRelationship: v.guardianRelationship,
      method: v.method,
      verifiedAt: v.verifiedAt?.toISOString() ?? null,
      createdAt: v.createdAt.toISOString(),
    };
  }

  private invalidSubject(message: string): AppException {
    return new AppException(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION_FAILED', message);
  }

  private verificationConflict(message: string): AppException {
    return new AppException(HttpStatus.CONFLICT, 'GUARDIAN_VERIFICATION_CONFLICT', message);
  }

  private policyNotFound(): AppException {
    return new AppException(
      HttpStatus.NOT_FOUND,
      'CONSENT_POLICY_NOT_FOUND',
      'Consent policy not found',
    );
  }

  private verificationNotFound(): AppException {
    return new AppException(
      HttpStatus.NOT_FOUND,
      'CONSENT_POLICY_NOT_FOUND',
      'Guardian verification not found',
    );
  }
}
