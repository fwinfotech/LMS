import { createHash } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@repo/database';
import type {
  ClinicalNoteVersion,
  ClinicalRecord,
  ClinicalRecordType,
} from '@repo/database';
import {
  roleHasPermission,
  validateIcd10,
  type InstrumentScore,
  type OrgRole,
} from '@repo/shared';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { ClinicalEvents } from '../audit/clinical-events.js';
import { AppException } from '../common/app.exception.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import {
  OBJECT_STORAGE_PORT,
  type ObjectStoragePort,
} from '../recording/object-storage.port.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { ClinicalScoringService } from './clinical-scoring.service.js';
import type {
  ClinicalBodyDto,
  ClinicalRecordDetailDto,
  ClinicalRecordIndexDto,
  ClinicalRecordSummaryDto,
  ClinicalVersionSummaryDto,
  ClinicalWriteResultDto,
  StructuredScoreDto,
} from './dto/clinical.dto.js';

/** The acting clinician/admin on an @OrgScoped clinical route. */
export interface ClinicalActorContext {
  readonly accountId: string;
  readonly role: OrgRole | null;
  readonly correlationId: string;
}

interface CreateInput {
  subjectKey: string;
  recordType: ClinicalRecordType;
  meetingId?: string;
  body?: string;
  instrumentId?: string;
  answers?: unknown;
  icd10Codes?: string[];
}

interface AmendInput {
  body: string;
  amendmentReason: string;
  instrumentId?: string;
  answers?: unknown;
  icd10Codes?: string[];
}

/**
 * Feature 035 — the tele-therapy clinical-documentation control-plane service (US1–US6).
 * Every surface is @OrgScoped (via {@link TenantPrismaService}) — there is NO @Public
 * participant plane (clinical records are practitioner-authored). The five binding invariants
 * are enforced HERE:
 *
 *  - INV-1 APPEND-ONLY: create writes v1; amend/attachDiagnosis APPEND a NEW
 *    ClinicalNoteVersion (versionSequence + 1, supersedesVersionId) and bump the MUTABLE
 *    record.currentVersionId; the original version + its encrypted blob + contentHash are
 *    retained immutably (the DB no_update/no_delete trigger backs this).
 *  - INV-2 DEFAULT-DENY ACCESS: readVersionBody decrypts ONLY for the authoring clinician OR an
 *    actor holding consent:manage (Owner/Admin); every read is audited (record_accessed) and
 *    every refusal is audited (access_denied) → 403 CLINICAL_BODY_DENIED.
 *  - INV-3 TENANT-ISOLATED: every read/write goes through the request-scoped tenant client; a
 *    cross-org record is NOT_FOUND by construction.
 *  - INV-4 AUDIT-ON-ACCESS: create/amend/score/code + every access/denial emit a PII-FREE
 *    AuditRecorder event AND an append-only ClinicalAccessEvent.
 *  - INV-5 ENCRYPTED-AT-REST: the S/O/A/P body / treatment-plan narrative / screening free-text
 *    live AES-256-GCM ciphertext behind OBJECT_STORAGE_PORT under
 *    clinical/<org>/<recordId>/v<seq> (the 008/033 precedent, a DISTINCT key namespace);
 *    Postgres holds only facts + storageKey + a sha256 contentHash + the PII-free structuredScore.
 *
 * SCREENING records are scored SERVER-SIDE (FR-001) via {@link ClinicalScoringService}; ICD-10
 * codes are validated against the FROZEN catalog (FR-007). Audit is PII-FREE — ids / subjectKey /
 * recordType / contentHash / structuredScore / reason only, NEVER the body or raw answers.
 */
@Injectable()
export class ClinicalService {
  constructor(
    private readonly tenant: TenantPrismaService,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(OBJECT_STORAGE_PORT) private readonly storage: ObjectStoragePort,
    private readonly scoring: ClinicalScoringService,
    private readonly audit: AuditRecorder,
  ) {}

  // --- create (US1/US2/US3) --------------------------------------------------

  /**
   * Author a new clinical record + its v1. SCREENING ⇒ validate + score server-side; the body
   * (clinician narrative + the raw answers) is encrypted-at-rest. ICD-10 codes (if any) are
   * validated against the frozen catalog. Audits record_created (+ screening_scored / diagnosis_coded).
   */
  async create(
    input: CreateInput,
    actor: ClinicalActorContext,
  ): Promise<ClinicalWriteResultDto> {
    const corr = actor.correlationId;
    const score = this.scoreIfScreening(input.recordType, input.instrumentId, input.answers);
    const icd10Codes = this.validateCodes(input.icd10Codes);
    const plaintext = this.composeBody(input.body, input.answers, input.recordType);
    const contentHash = sha256(plaintext);

    // Create the record (DRAFT) so its id namespaces the storage key, then write v1.
    const record = await this.tenant.tenant.clinicalRecord.create({
      data: {
        organizationId: this.tenant.organizationId,
        subjectKey: input.subjectKey,
        recordType: input.recordType,
        authorAccountId: actor.accountId,
        ...(input.meetingId !== undefined ? { meetingId: input.meetingId } : {}),
        status: 'DRAFT',
        retentionDueAt: this.retentionDueAt(),
        correlationId: corr,
      },
    });

    const storageKey = this.storageKeyFor(record.id, 1);
    await this.storage.put({ key: storageKey, bytes: encode(plaintext) });

    const version = await this.tenant.tenant.clinicalNoteVersion.create({
      data: {
        organizationId: this.tenant.organizationId,
        recordId: record.id,
        versionSequence: 1,
        storageKey,
        contentHash,
        ...(score !== null ? { structuredScore: toJson(score) } : {}),
        ...(icd10Codes !== null ? { icd10Codes } : {}),
        authorAccountId: actor.accountId,
        correlationId: corr,
      },
    });

    await this.tenant.tenant.clinicalRecord.update({
      where: { id: record.id },
      data: { currentVersionId: version.id, status: 'ACTIVE' },
    });

    await this.appendAccessEvent(record.id, version.id, 'CREATED', actor, {
      contentHash,
    });
    await this.audit.record(
      ClinicalEvents.recordCreated({
        organizationId: this.tenant.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        recordId: record.id,
        versionId: version.id,
        subjectKey: input.subjectKey,
        recordType: input.recordType,
        contentHash,
        correlationId: corr,
      }),
    );
    if (score !== null) {
      await this.auditScreeningScored(record.id, version.id, score, actor);
    }
    if (icd10Codes !== null && icd10Codes.length > 0) {
      await this.auditDiagnosisCoded(record.id, version.id, icd10Codes, actor);
    }

    return this.toWriteResult(record, version, score, icd10Codes);
  }

  // --- amend (US2/US3) -------------------------------------------------------

  /**
   * APPEND a new version (INV-1). The current version is retained; this creates
   * versionSequence + 1 superseding it and bumps the MUTABLE currentVersionId. SCREENING
   * re-score / ICD-10 codes ride the new version. A transactional next-sequence with a P2002
   * retry handles a concurrent amend.
   */
  async amend(
    recordId: string,
    input: AmendInput,
    actor: ClinicalActorContext,
  ): Promise<ClinicalWriteResultDto> {
    const corr = actor.correlationId;
    const record = await this.requireAmendableRecord(recordId);
    const score = this.scoreIfScreening(record.recordType, input.instrumentId, input.answers);
    const icd10Codes = this.validateCodes(input.icd10Codes);
    const plaintext = this.composeBody(input.body, input.answers, record.recordType);
    const contentHash = sha256(plaintext);

    const version = await this.appendVersion(record, {
      plaintext,
      contentHash,
      amendmentReason: input.amendmentReason,
      score,
      icd10Codes,
      authorAccountId: actor.accountId,
      correlationId: corr,
    });

    await this.appendAccessEvent(record.id, version.id, 'AMENDED', actor, {
      contentHash,
    });
    await this.audit.record(
      ClinicalEvents.recordAmended({
        organizationId: this.tenant.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        recordId: record.id,
        versionId: version.id,
        versionSequence: version.versionSequence,
        supersedesVersionId: version.supersedesVersionId ?? '',
        contentHash,
        amendmentReason: input.amendmentReason,
        correlationId: corr,
      }),
    );
    if (score !== null) {
      await this.auditScreeningScored(record.id, version.id, score, actor);
    }
    if (icd10Codes !== null && icd10Codes.length > 0) {
      await this.auditDiagnosisCoded(record.id, version.id, icd10Codes, actor);
    }

    return this.toWriteResult(record, version, score, icd10Codes);
  }

  // --- attach diagnosis (US4) ------------------------------------------------

  /**
   * Attach validated ICD-10 codes (FR-007). Because versions are APPEND-ONLY (INV-1), this
   * carries the current body forward into a NEW version with the updated codes (the body is
   * re-decrypted then re-encrypted; the contentHash is preserved). A code outside the frozen
   * catalog → 422 CLINICAL_ICD10_INVALID (nothing written).
   */
  async attachDiagnosis(
    recordId: string,
    codes: string[],
    actor: ClinicalActorContext,
  ): Promise<ClinicalWriteResultDto> {
    const corr = actor.correlationId;
    const record = await this.requireAmendableRecord(recordId);
    const icd10Codes = this.validateCodes(codes);
    if (icd10Codes === null || icd10Codes.length === 0) {
      throw new AppException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'CLINICAL_ICD10_INVALID',
        'At least one valid ICD-10 code is required',
      );
    }

    const current = await this.requireCurrentVersion(record);
    const plaintext = await this.decryptVersionBody(current);
    const contentHash = current.contentHash; // the body is unchanged; preserve the hash
    const existingScore = scoreFromJson(current.structuredScore);

    const version = await this.appendVersion(record, {
      plaintext,
      contentHash,
      amendmentReason: 'diagnosis_coded',
      score: existingScore,
      icd10Codes,
      authorAccountId: actor.accountId,
      correlationId: corr,
    });

    await this.appendAccessEvent(record.id, version.id, 'AMENDED', actor, {
      contentHash,
    });
    await this.audit.record(
      ClinicalEvents.recordAmended({
        organizationId: this.tenant.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        recordId: record.id,
        versionId: version.id,
        versionSequence: version.versionSequence,
        supersedesVersionId: version.supersedesVersionId ?? '',
        contentHash,
        amendmentReason: 'diagnosis_coded',
        correlationId: corr,
      }),
    );
    await this.auditDiagnosisCoded(record.id, version.id, icd10Codes, actor);

    return this.toWriteResult(record, version, existingScore, icd10Codes);
  }

  // --- reads (metadata index — NO body) --------------------------------------

  /** The PII-free record index (US5): metadata only, NEVER the body. consent:read suffices. */
  async readRecordIndex(filter: {
    subjectKey?: string;
    meetingId?: string;
    limit?: number;
  }): Promise<ClinicalRecordIndexDto> {
    const take = Math.min(Math.max(filter.limit ?? 50, 1), 200);
    const rows = await this.tenant.tenant.clinicalRecord.findMany({
      where: {
        ...(filter.subjectKey !== undefined ? { subjectKey: filter.subjectKey } : {}),
        ...(filter.meetingId !== undefined ? { meetingId: filter.meetingId } : {}),
      },
      include: { currentVersion: { select: { versionSequence: true } } },
      orderBy: { createdAt: 'desc' },
      take,
    });
    return {
      records: rows.map((r) =>
        this.toSummary(r, r.currentVersion?.versionSequence ?? 0),
      ),
    };
  }

  /** A record's metadata + its full version chain (US5): NO body. consent:read suffices. */
  async readRecordDetail(recordId: string): Promise<ClinicalRecordDetailDto> {
    const record = await this.tenant.tenant.clinicalRecord.findUnique({
      where: { id: recordId },
      include: {
        currentVersion: { select: { versionSequence: true } },
        versions: { orderBy: { versionSequence: 'asc' } },
      },
    });
    if (record === null) throw this.notFound();
    return {
      record: this.toSummary(record, record.currentVersion?.versionSequence ?? 0),
      versions: record.versions.map((v) => this.toVersionSummary(v)),
    };
  }

  // --- DEFAULT-DENY audited body read (US5, INV-2/INV-4) ---------------------

  /**
   * Read a version's DECRYPTED body. DEFAULT-DENY: ONLY the authoring clinician
   * (authorAccountId === actor.accountId) OR an actor holding consent:manage (Owner/Admin).
   * A consent:read-only non-author is refused 403 CLINICAL_BODY_DENIED (audited access_denied).
   * Tenant-isolated — a cross-org record is NOT_FOUND (audited access_denied). The decrypted
   * read itself is audited (record_accessed). When `versionId` is omitted, the CURRENT version
   * is read.
   */
  async readVersionBody(
    recordId: string,
    versionId: string | undefined,
    actor: ClinicalActorContext,
  ): Promise<ClinicalBodyDto> {
    const record = await this.tenant.tenant.clinicalRecord.findUnique({
      where: { id: recordId },
    });
    if (record === null) {
      await this.auditAccessDenied(recordId, actor, 'not_found_or_cross_org');
      throw this.notFound();
    }

    // DEFAULT-DENY (INV-2): author OR consent:manage; otherwise refuse + audit.
    const isAuthor = record.authorAccountId === actor.accountId;
    const hasManage =
      actor.role !== null && roleHasPermission(actor.role, 'consent:manage');
    if (!isAuthor && !hasManage) {
      await this.auditAccessDenied(record.id, actor, 'default_deny_not_author');
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'CLINICAL_BODY_DENIED',
        'Only the authoring clinician or an Owner/Admin may read a clinical record body',
      );
    }

    const version =
      versionId !== undefined
        ? await this.tenant.tenant.clinicalNoteVersion.findFirst({
            where: { id: versionId, recordId: record.id },
          })
        : record.currentVersionId !== null
          ? await this.tenant.tenant.clinicalNoteVersion.findUnique({
              where: { id: record.currentVersionId },
            })
          : null;
    if (version === null) {
      await this.auditAccessDenied(record.id, actor, 'version_not_found');
      throw this.notFound();
    }

    const plaintext = await this.decryptVersionBodyOrNull(version);
    if (plaintext === null) {
      await this.auditAccessDenied(record.id, actor, 'body_unavailable');
      throw new AppException(
        HttpStatus.GONE,
        'CLINICAL_BODY_UNAVAILABLE',
        'The clinical body is no longer available (retention-deleted)',
      );
    }

    // Audit the granted read (record_accessed) + the append-only ACCESSED ledger.
    await this.appendAccessEvent(record.id, version.id, 'ACCESSED', actor, {
      contentHash: version.contentHash,
      reason: isAuthor ? 'AUTHOR' : 'CONSENT_MANAGE',
    });
    await this.audit.record(
      ClinicalEvents.recordAccessed({
        organizationId: this.tenant.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        recordId: record.id,
        versionId: version.id,
        contentHash: version.contentHash,
        basis: isAuthor ? 'AUTHOR' : 'CONSENT_MANAGE',
        correlationId: actor.correlationId,
      }),
    );

    return {
      recordId: record.id,
      versionId: version.id,
      versionSequence: version.versionSequence,
      body: plaintext,
      contentHash: version.contentHash,
      structuredScore: this.toStructuredScoreDto(version.structuredScore),
      icd10Codes: toCodeArray(version.icd10Codes),
    };
  }

  // --- helpers: scoring / validation / encryption ----------------------------

  private scoreIfScreening(
    recordType: ClinicalRecordType,
    instrumentId: string | undefined,
    answers: unknown,
  ): InstrumentScore | null {
    if (recordType !== 'SCREENING') return null;
    if (instrumentId === undefined || answers === undefined) {
      throw new AppException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'CLINICAL_INSTRUMENT_INVALID',
        'A SCREENING record requires an instrumentId and answers',
      );
    }
    return this.scoring.score(instrumentId, answers);
  }

  /** Validate ICD-10 codes against the frozen catalog; null when none supplied. */
  private validateCodes(codes: string[] | undefined): string[] | null {
    if (codes === undefined) return null;
    const normalized = codes.map((c) => c.trim().toUpperCase()).filter((c) => c.length > 0);
    if (normalized.length === 0) return [];
    for (const code of normalized) {
      if (!validateIcd10(code)) {
        throw new AppException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'CLINICAL_ICD10_INVALID',
          `ICD-10 code outside the frozen tele-therapy catalog: ${code}`,
          { details: { code } },
        );
      }
    }
    // De-dupe, preserve order.
    return [...new Set(normalized)];
  }

  /**
   * Compose the encrypted-at-rest plaintext body. For SCREENING the raw answers are folded into
   * the body (encrypted; NEVER stored plaintext / audited) alongside any clinician narrative.
   */
  private composeBody(
    body: string | undefined,
    answers: unknown,
    recordType: ClinicalRecordType,
  ): string {
    const payload: Record<string, unknown> = {};
    if (body !== undefined) payload['narrative'] = body;
    if (recordType === 'SCREENING' && answers !== undefined) {
      payload['answers'] = answers;
    }
    return JSON.stringify(payload);
  }

  private async appendVersion(
    record: ClinicalRecord,
    p: {
      plaintext: string;
      contentHash: string;
      amendmentReason: string;
      score: InstrumentScore | null;
      icd10Codes: string[] | null;
      authorAccountId: string;
      correlationId: string;
    },
  ): Promise<ClinicalNoteVersion> {
    // Transactional next-sequence + P2002 retry (the version-sequence race guard).
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const max = await this.tenant.tenant.clinicalNoteVersion.aggregate({
        where: { recordId: record.id },
        _max: { versionSequence: true },
      });
      const nextSeq = (max._max.versionSequence ?? 0) + 1;
      const current = await this.tenant.tenant.clinicalNoteVersion.findFirst({
        where: { recordId: record.id, versionSequence: nextSeq - 1 },
        select: { id: true },
      });
      const storageKey = this.storageKeyFor(record.id, nextSeq);
      try {
        await this.storage.put({ key: storageKey, bytes: encode(p.plaintext) });
        const version = await this.tenant.tenant.clinicalNoteVersion.create({
          data: {
            organizationId: this.tenant.organizationId,
            recordId: record.id,
            versionSequence: nextSeq,
            ...(current !== null ? { supersedesVersionId: current.id } : {}),
            amendmentReason: p.amendmentReason,
            storageKey,
            contentHash: p.contentHash,
            ...(p.score !== null ? { structuredScore: toJson(p.score) } : {}),
            ...(p.icd10Codes !== null ? { icd10Codes: p.icd10Codes } : {}),
            authorAccountId: p.authorAccountId,
            correlationId: p.correlationId,
          },
        });
        // Bump the MUTABLE record pointer (the record outlives every version).
        await this.tenant.tenant.clinicalRecord.update({
          where: { id: record.id },
          data: { currentVersionId: version.id },
        });
        return version;
      } catch (error: unknown) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          continue; // a concurrent amend took this sequence — retry with a fresh max
        }
        throw error;
      }
    }
    throw new AppException(
      HttpStatus.CONFLICT,
      'CLINICAL_INVALID_STATE',
      'Could not append a clinical version (concurrent amendment); please retry',
    );
  }

  private async requireAmendableRecord(recordId: string): Promise<ClinicalRecord> {
    const record = await this.tenant.tenant.clinicalRecord.findUnique({
      where: { id: recordId },
    });
    if (record === null) throw this.notFound();
    if (record.status === 'RETENTION_DELETED') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'CLINICAL_INVALID_STATE',
        'A retention-deleted record cannot be amended',
      );
    }
    return record;
  }

  private async requireCurrentVersion(
    record: ClinicalRecord,
  ): Promise<ClinicalNoteVersion> {
    if (record.currentVersionId === null) throw this.notFound();
    const version = await this.tenant.tenant.clinicalNoteVersion.findUnique({
      where: { id: record.currentVersionId },
    });
    if (version === null) throw this.notFound();
    return version;
  }

  private async decryptVersionBody(version: ClinicalNoteVersion): Promise<string> {
    const plaintext = await this.decryptVersionBodyOrNull(version);
    if (plaintext === null) {
      throw new AppException(
        HttpStatus.GONE,
        'CLINICAL_BODY_UNAVAILABLE',
        'The clinical body is no longer available (retention-deleted)',
      );
    }
    return plaintext;
  }

  private async decryptVersionBodyOrNull(
    version: ClinicalNoteVersion,
  ): Promise<string | null> {
    if (version.storageKey === null) return null;
    const bytes = await this.storage.get({ key: version.storageKey });
    if (bytes === null) return null;
    return decode(bytes);
  }

  // --- helpers: audit / ledger ----------------------------------------------

  private async appendAccessEvent(
    recordId: string,
    versionId: string | null,
    eventType:
      | 'CREATED'
      | 'AMENDED'
      | 'ACCESSED'
      | 'ACCESS_DENIED'
      | 'SCREENING_SCORED'
      | 'DIAGNOSIS_CODED',
    actor: ClinicalActorContext,
    extra: { reason?: string; contentHash?: string } = {},
  ): Promise<void> {
    await this.tenant.tenant.clinicalAccessEvent.create({
      data: {
        organizationId: this.tenant.organizationId,
        recordId,
        ...(versionId !== null ? { versionId } : {}),
        eventType,
        actorType: 'ACCOUNT',
        actorAccountId: actor.accountId,
        ...(extra.reason !== undefined ? { reason: extra.reason } : {}),
        ...(extra.contentHash !== undefined ? { contentHash: extra.contentHash } : {}),
        correlationId: actor.correlationId,
      },
    });
  }

  private async auditAccessDenied(
    recordId: string,
    actor: ClinicalActorContext,
    reason: string,
  ): Promise<void> {
    await this.appendAccessEvent(recordId, null, 'ACCESS_DENIED', actor, { reason });
    await this.audit.record(
      ClinicalEvents.accessDenied({
        organizationId: this.tenant.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        recordId,
        reason,
        correlationId: actor.correlationId,
      }),
    );
  }

  private async auditScreeningScored(
    recordId: string,
    versionId: string,
    score: InstrumentScore,
    actor: ClinicalActorContext,
  ): Promise<void> {
    await this.appendAccessEvent(recordId, versionId, 'SCREENING_SCORED', actor, {
      reason: score.severityBand,
    });
    await this.audit.record(
      ClinicalEvents.screeningScored({
        organizationId: this.tenant.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        recordId,
        versionId,
        score: {
          instrumentId: score.instrumentId,
          totalScore: score.totalScore,
          severityBand: score.severityBand,
        },
        correlationId: actor.correlationId,
      }),
    );
  }

  private async auditDiagnosisCoded(
    recordId: string,
    versionId: string,
    codes: readonly string[],
    actor: ClinicalActorContext,
  ): Promise<void> {
    await this.appendAccessEvent(recordId, versionId, 'DIAGNOSIS_CODED', actor, {
      reason: `codes:${codes.length}`,
    });
    await this.audit.record(
      ClinicalEvents.diagnosisCoded({
        organizationId: this.tenant.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        recordId,
        versionId,
        icd10Codes: codes,
        correlationId: actor.correlationId,
      }),
    );
  }

  // --- helpers: mapping / shapes --------------------------------------------

  private storageKeyFor(recordId: string, seq: number): string {
    return `clinical/${this.tenant.organizationId}/${recordId}/v${seq}`;
  }

  private retentionDueAt(): Date {
    const days = this.env.clinicalRetentionDefaultDays;
    return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  }

  private toSummary(
    record: ClinicalRecord,
    currentVersionSequence: number,
  ): ClinicalRecordSummaryDto {
    return {
      id: record.id,
      subjectKey: record.subjectKey,
      recordType: record.recordType,
      authorAccountId: record.authorAccountId,
      meetingId: record.meetingId,
      status: record.status,
      currentVersionSequence,
      legalHold: record.legalHold,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
    };
  }

  private toVersionSummary(v: ClinicalNoteVersion): ClinicalVersionSummaryDto {
    return {
      id: v.id,
      versionSequence: v.versionSequence,
      supersedesVersionId: v.supersedesVersionId,
      amendmentReason: v.amendmentReason,
      contentHash: v.contentHash,
      structuredScore: this.toStructuredScoreDto(v.structuredScore),
      icd10Codes: toCodeArray(v.icd10Codes),
      authorAccountId: v.authorAccountId,
      bodyAvailable: v.storageKey !== null,
      createdAt: v.createdAt.toISOString(),
    };
  }

  private toWriteResult(
    record: ClinicalRecord,
    version: ClinicalNoteVersion,
    score: InstrumentScore | null,
    icd10Codes: string[] | null,
  ): ClinicalWriteResultDto {
    return {
      recordId: record.id,
      versionId: version.id,
      versionSequence: version.versionSequence,
      recordType: record.recordType,
      contentHash: version.contentHash,
      structuredScore: score === null ? null : scoreToDto(score),
      icd10Codes,
      createdAt: version.createdAt.toISOString(),
    };
  }

  private toStructuredScoreDto(
    raw: Prisma.JsonValue | null,
  ): StructuredScoreDto | null {
    const score = scoreFromJson(raw);
    return score === null ? null : scoreToDto(score);
  }

  private notFound(): AppException {
    return new AppException(
      HttpStatus.NOT_FOUND,
      'CLINICAL_RECORD_NOT_FOUND',
      'Clinical record not found',
    );
  }
}

// --- module-local pure helpers ----------------------------------------------

function sha256(plaintext: string): string {
  return createHash('sha256').update(Buffer.from(plaintext, 'utf8')).digest('hex');
}

function encode(plaintext: string): Uint8Array {
  return new TextEncoder().encode(plaintext);
}

function decode(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

function toJson(score: InstrumentScore): Prisma.InputJsonValue {
  return {
    instrumentId: score.instrumentId,
    totalScore: score.totalScore,
    severityBand: score.severityBand,
    itemScores: score.itemScores,
  };
}

function scoreToDto(score: InstrumentScore): StructuredScoreDto {
  return {
    instrumentId: score.instrumentId,
    totalScore: score.totalScore,
    severityBand: score.severityBand,
    itemScores: { ...score.itemScores },
  };
}

function scoreFromJson(raw: Prisma.JsonValue | null): InstrumentScore | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const instrumentId = obj['instrumentId'];
  const totalScore = obj['totalScore'];
  const severityBand = obj['severityBand'];
  const itemScores = obj['itemScores'];
  if (
    typeof instrumentId !== 'string' ||
    typeof totalScore !== 'number' ||
    typeof severityBand !== 'string'
  ) {
    return null;
  }
  const scores: Record<string, number> = {};
  if (itemScores !== null && typeof itemScores === 'object' && !Array.isArray(itemScores)) {
    for (const [k, v] of Object.entries(itemScores as Record<string, unknown>)) {
      if (typeof v === 'number') scores[k] = v;
    }
  }
  return {
    instrumentId: instrumentId as InstrumentScore['instrumentId'],
    totalScore,
    severityBand,
    itemScores: scores,
  };
}

function toCodeArray(raw: Prisma.JsonValue | null): string[] | null {
  if (raw === null || !Array.isArray(raw)) return null;
  return raw.filter((c): c is string => typeof c === 'string');
}
