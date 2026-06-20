import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@repo/database';
import type {
  ConsentPolicy,
  ConsentPolicyVersion,
  ConsentRecord,
  PrismaClient,
} from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { ConsentEvents } from '../audit/consent-events.js';
import { AppException } from '../common/app.exception.js';
import type { RequestActor } from '../common/request-actor.js';
import { buildPage, pageLimit, type Page } from '../common/pagination.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { ConsentEvaluator } from './consent-evaluator.service.js';
import {
  RETENTION_ERASURE_PORT,
  type RetentionErasurePort,
} from './retention-erasure.port.js';
import type {
  ConsentAcceptanceItemDto,
  ConsentAcceptanceListDto,
  ListAcceptancesQueryDto,
} from './dto/consent-evidence.dto.js';
import type {
  ConsentPolicyDetailDto,
  ConsentPolicyListDto,
  ConsentPolicySummaryDto,
  ConsentVersionDto,
  ConsentVersionInputDto,
  CreateConsentPolicyDto,
  ListConsentPoliciesQueryDto,
  PublishConsentVersionDto,
} from './dto/consent-policy.dto.js';
import type { ConsentDecisionResultDto } from './dto/consent-decision.dto.js';
import type {
  AdminWithdrawConsentDto as AdminWithdrawDto,
  ConsentErasureRequestDto as ErasureRequestDto,
  ErasureRequestResultDto as ErasureResultDto,
} from './dto/consent-withdrawal.dto.js';

/**
 * T034/T042/T057 — the admin policy service (feature 012) over the request-scoped
 * TenantPrismaService (auto tenant-scoped at the data-access layer, Article VII): author /
 * list / get / publishVersion / retire (monotonicity + >=1-localization on write; never
 * edits a prior version — additive insert only), acceptances read+export, and the
 * Admin-on-behalf withdrawal + erasure-request (actor distinct from subject). Audit through
 * the unchanged 009 recorder. Idempotent (Article XII): duplicate key ⇒ 409; re-retire ⇒
 * no-op; an invalid version transition ⇒ 409 CONSENT_VERSION_CONFLICT.
 */
@Injectable()
export class ConsentAdminService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
    private readonly evaluator: ConsentEvaluator,
    @Inject(RETENTION_ERASURE_PORT)
    private readonly erasure: RetentionErasurePort,
  ) {}

  async create(
    actor: RequestActor,
    dto: CreateConsentPolicyDto,
  ): Promise<ConsentPolicyDetailDto> {
    if (dto.version.version !== 1) {
      throw this.versionConflict('The initial version must be version 1');
    }
    this.requireLocalization(dto.version);

    const policy = await this.insertPolicy(actor, dto);
    const version = await this.tenantPrisma.tenant.consentPolicyVersion.create({
      data: this.versionData(policy.id, dto.version, actor.accountId),
    });

    await this.audit.record(
      ConsentEvents.policyPublished({
        organizationId: this.tenantPrisma.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        policyId: policy.id,
        key: policy.key,
        vertical: policy.vertical,
        audienceRole: policy.audienceRole,
        correlationId: actor.correlationId,
      }),
    );
    await this.audit.record(
      ConsentEvents.versionPublished({
        organizationId: this.tenantPrisma.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        policyId: policy.id,
        policyKey: policy.key,
        version: version.version,
        effectiveFrom: version.effectiveFrom.toISOString(),
        correlationId: actor.correlationId,
      }),
    );

    return this.toDetail(policy, [version]);
  }

  async list(query: ListConsentPoliciesQueryDto): Promise<ConsentPolicyListDto> {
    const where: Prisma.ConsentPolicyWhereInput = {
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.vertical !== undefined ? { vertical: query.vertical } : {}),
    };
    const rows = await this.tenantPrisma.tenant.consentPolicy.findMany({
      where,
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      include: { versions: { orderBy: { version: 'desc' } } },
    });
    const now = new Date();
    return {
      policies: rows.map((row) => this.toSummary(row, row.versions, now)),
    };
  }

  async get(id: string): Promise<ConsentPolicyDetailDto> {
    const policy = await this.tenantPrisma.tenant.consentPolicy.findUnique({
      where: { id },
      include: { versions: { orderBy: { version: 'asc' } } },
    });
    if (policy === null) throw this.notFound();
    return this.toDetail(policy, policy.versions);
  }

  async publishVersion(
    actor: RequestActor,
    id: string,
    dto: PublishConsentVersionDto,
  ): Promise<ConsentPolicyDetailDto> {
    this.requireLocalization(dto);
    const policy = await this.tenantPrisma.tenant.consentPolicy.findUnique({
      where: { id },
      include: { versions: { orderBy: { version: 'desc' } } },
    });
    if (policy === null) throw this.notFound();

    const latest = policy.versions[0];
    if (latest !== undefined && dto.version <= latest.version) {
      throw this.versionConflict(
        `Version ${dto.version} is not strictly greater than the current latest (${latest.version})`,
      );
    }

    let version: ConsentPolicyVersion;
    try {
      version = await this.tenantPrisma.tenant.consentPolicyVersion.create({
        data: this.versionData(policy.id, dto, actor.accountId),
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw this.versionConflict(`Version ${dto.version} already exists`);
      }
      throw error;
    }

    await this.audit.record(
      ConsentEvents.versionPublished({
        organizationId: this.tenantPrisma.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        policyId: policy.id,
        policyKey: policy.key,
        version: version.version,
        effectiveFrom: version.effectiveFrom.toISOString(),
        correlationId: actor.correlationId,
      }),
    );

    const fresh = await this.tenantPrisma.tenant.consentPolicy.findUniqueOrThrow({
      where: { id: policy.id },
      include: { versions: { orderBy: { version: 'asc' } } },
    });
    return this.toDetail(fresh, fresh.versions);
  }

  async retire(actor: RequestActor, id: string): Promise<ConsentPolicyDetailDto> {
    const policy = await this.tenantPrisma.tenant.consentPolicy.findUnique({
      where: { id },
      include: { versions: { orderBy: { version: 'asc' } } },
    });
    if (policy === null) throw this.notFound();
    if (policy.status === 'RETIRED') {
      return this.toDetail(policy, policy.versions); // idempotent no-op (Article XII).
    }
    const updated = await this.tenantPrisma.tenant.consentPolicy.update({
      where: { id },
      data: { status: 'RETIRED' },
      include: { versions: { orderBy: { version: 'asc' } } },
    });
    await this.audit.record(
      ConsentEvents.policyRetired({
        organizationId: this.tenantPrisma.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        policyId: policy.id,
        key: policy.key,
        correlationId: actor.correlationId,
      }),
    );
    return this.toDetail(updated, updated.versions);
  }

  // --- acceptances (US3) ------------------------------------------------------

  async acceptances(
    policyId: string,
    query: ListAcceptancesQueryDto,
  ): Promise<ConsentAcceptanceListDto> {
    const policy = await this.tenantPrisma.tenant.consentPolicy.findUnique({
      where: { id: policyId },
      select: { id: true, key: true },
    });
    if (policy === null) throw this.notFound();

    const versionFilterId = await this.versionFilterId(policyId, query.version);
    const limit = pageLimit(query.limit);
    const rows = await this.tenantPrisma.tenant.consentRecord.findMany({
      where: {
        policyId,
        ...(versionFilterId !== undefined ? { policyVersionId: versionFilterId } : {}),
        ...(query.decision !== undefined ? { decision: query.decision } : {}),
        ...(query.subjectKey !== undefined ? { subjectKey: query.subjectKey } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor !== undefined
        ? { cursor: { id: query.cursor }, skip: 1 }
        : {}),
      include: { policyVersion: { select: { version: true } } },
    });
    const page: Page<ConsentAcceptanceItemDto> = buildPage(rows, limit, (row) =>
      this.toAcceptanceItem(row, policy.key, row.policyVersion.version),
    );
    return { items: page.items, nextCursor: page.nextCursor };
  }

  /** The export rows (newest-first, all matching) — the caller serializes CSV/JSON. */
  async acceptancesForExport(
    policyId: string,
  ): Promise<{ policyKey: string; items: ConsentAcceptanceItemDto[] }> {
    const policy = await this.tenantPrisma.tenant.consentPolicy.findUnique({
      where: { id: policyId },
      select: { id: true, key: true },
    });
    if (policy === null) throw this.notFound();
    const rows = await this.tenantPrisma.tenant.consentRecord.findMany({
      where: { policyId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: { policyVersion: { select: { version: true } } },
    });
    return {
      policyKey: policy.key,
      items: rows.map((row) =>
        this.toAcceptanceItem(row, policy.key, row.policyVersion.version),
      ),
    };
  }

  // --- Admin-on-behalf withdrawal + erasure (US4) -----------------------------

  async withdrawOnBehalf(
    actor: RequestActor,
    policyId: string,
    dto: AdminWithdrawDto,
  ): Promise<ConsentDecisionResultDto> {
    const subjectKey = this.subjectKeyOf(dto.subjectType, dto.subjectAccountId, dto.subjectGuestId);
    const policy = await this.tenantPrisma.tenant.consentPolicy.findUnique({
      where: { id: policyId },
      select: { id: true },
    });
    if (policy === null) throw this.notFound();
    const effective = await this.evaluator.currentlyEffectiveVersion(
      this.tenantPrisma.organizationId,
      policyId,
      new Date(),
    );
    if (effective === null) {
      throw this.versionConflict('The policy has no currently-effective version');
    }

    // The record's actor (the Admin) is DISTINCT from the subject (the data principal).
    const record = await this.tenantPrisma.tenant.consentRecord.create({
      data: {
        organizationId: this.tenantPrisma.organizationId,
        policyId,
        policyVersionId: effective.id,
        decision: 'WITHDRAW',
        subjectType: dto.subjectType,
        subjectAccountId: dto.subjectAccountId ?? null,
        subjectGuestId: dto.subjectGuestId ?? null,
        subjectKey,
        actorType: 'ACCOUNT',
        actorAccountId: actor.accountId,
        actorGuestId: null,
        onBehalfBasis: dto.onBehalfBasis,
        relationship: dto.relationship ?? null,
        meetingId: null,
        occurrenceId: null,
        correlationId: actor.correlationId,
      },
    });
    await this.audit.record(
      ConsentEvents.withdrawn({
        organizationId: this.tenantPrisma.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        recordId: record.id,
        policyId,
        version: effective.version,
        subjectKey,
        onBehalfBasis: dto.onBehalfBasis,
        correlationId: actor.correlationId,
      }),
    );
    return {
      recordId: record.id,
      decision: 'WITHDRAW',
      policyId,
      version: effective.version,
      subjectKey,
      createdAt: record.createdAt.toISOString(),
      allSatisfied: false,
    };
  }

  async recordErasureRequest(
    actor: RequestActor,
    dto: ErasureRequestDto,
  ): Promise<ErasureResultDto> {
    const subjectKey = this.subjectKeyOf(dto.subjectType, dto.subjectAccountId, dto.subjectGuestId);
    // A stable request id keys the feature-020 executor's idempotency + the audit/response.
    const requestId = randomUUID();
    // Route to the erasure executor. Feature 020 binds the real orchestrator (replacing
    // the no-op), which pseudonymizes/deletes the subject's PII while RETAINING the
    // append-only consent + audit rows as pseudonymous references (DPDP s.12 / Article XIV).
    await this.erasure.routeErasure({
      organizationId: this.tenantPrisma.organizationId,
      requestId,
      subjectKey,
      subjectType: dto.subjectType,
      subjectAccountId: dto.subjectAccountId ?? null,
      subjectGuestId: dto.subjectGuestId ?? null,
      actorAccountId: actor.accountId,
      reason: dto.reason ?? null,
      correlationId: actor.correlationId,
    });
    await this.audit.record(
      ConsentEvents.erasureRequested({
        organizationId: this.tenantPrisma.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        requestId,
        subjectKey,
        routedTo: 'retention_erasure_seam',
        correlationId: actor.correlationId,
      }),
    );
    return {
      requestId,
      subjectKey,
      routedTo: 'retention_erasure_seam',
      recordedAt: new Date().toISOString(),
    };
  }

  // --- helpers ----------------------------------------------------------------

  private async insertPolicy(
    actor: RequestActor,
    dto: CreateConsentPolicyDto,
  ): Promise<ConsentPolicy> {
    try {
      return await this.tenantPrisma.tenant.consentPolicy.create({
        data: {
          organizationId: this.tenantPrisma.organizationId,
          key: dto.key,
          vertical: dto.vertical,
          audienceRole: dto.audienceRole ?? null,
          name: dto.name,
          description: dto.description ?? null,
          status: 'ACTIVE',
          createdByAccountId: actor.accountId,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw this.versionConflict(`A policy with key '${dto.key}' already exists`);
      }
      throw error;
    }
  }

  private async versionFilterId(
    policyId: string,
    version: string | undefined,
  ): Promise<string | undefined> {
    if (version === undefined) return undefined;
    const parsed = Number.parseInt(version, 10);
    if (!Number.isInteger(parsed)) return undefined;
    const row = await this.tenantPrisma.tenant.consentPolicyVersion.findFirst({
      where: { policyId, version: parsed },
      select: { id: true },
    });
    // A non-existent version filter ⇒ a sentinel that matches nothing.
    return row?.id ?? '00000000-0000-0000-0000-000000000000';
  }

  private requireLocalization(version: ConsentVersionInputDto): void {
    const locales = version.bodyByLocale;
    const hasOverride =
      locales !== undefined &&
      Object.values(locales).some((v) => typeof v === 'string' && v.length > 0);
    // At least one localization: an org override OR the base i18n key (always present —
    // the body is rendered from the i18n key when no override is supplied). The check
    // enforces that an explicitly-empty bodyByLocale object is not the SOLE localization
    // when none is meaningful; the bodyI18nKey is required by the DTO, so we accept it.
    if (version.bodyI18nKey.trim().length === 0 && !hasOverride) {
      throw new AppException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'VALIDATION_FAILED',
        'A consent version requires at least one localization (bodyI18nKey or bodyByLocale)',
      );
    }
  }

  /** Build the version create-data, omitting bodyByLocale when undefined
   * (exactOptionalPropertyTypes — a JSON field cannot be assigned `undefined` inline). The
   * TenantPrismaService wrapper injects organizationId from the scalar form. */
  private versionData(
    policyId: string,
    version: ConsentVersionInputDto,
    publishedByAccountId: string,
  ): Prisma.ConsentPolicyVersionUncheckedCreateInput {
    return {
      organizationId: this.tenantPrisma.organizationId,
      policyId,
      version: version.version,
      effectiveFrom: new Date(version.effectiveFrom),
      bodyI18nKey: version.bodyI18nKey,
      ...(version.bodyByLocale !== undefined
        ? { bodyByLocale: version.bodyByLocale as unknown as Prisma.InputJsonValue }
        : {}),
      acknowledgmentLabelI18nKey: version.acknowledgmentLabelI18nKey,
      publishedByAccountId,
    };
  }

  private subjectKeyOf(
    subjectType: 'ACCOUNT' | 'GUEST',
    accountId: string | undefined,
    guestId: string | undefined,
  ): string {
    if (subjectType === 'ACCOUNT') {
      if (accountId === undefined) {
        throw this.invalidSubject('subjectAccountId is required when subjectType=ACCOUNT');
      }
      return `acct:${accountId}`;
    }
    if (guestId === undefined) {
      throw this.invalidSubject('subjectGuestId is required when subjectType=GUEST');
    }
    return `guest:${guestId}`;
  }

  private toSummary(
    policy: ConsentPolicy,
    versions: ConsentPolicyVersion[],
    now: Date,
  ): ConsentPolicySummaryDto {
    const sorted = [...versions].sort((a, b) => b.version - a.version);
    const latest = sorted[0] ?? null;
    const effective = sorted.find((v) => v.effectiveFrom.getTime() <= now.getTime()) ?? null;
    return {
      id: policy.id,
      key: policy.key,
      vertical: policy.vertical,
      audienceRole: policy.audienceRole,
      name: policy.name,
      status: policy.status,
      latestVersion: latest?.version ?? null,
      latestEffectiveFrom: latest?.effectiveFrom.toISOString() ?? null,
      currentlyEffectiveVersion: effective?.version ?? null,
    };
  }

  private toDetail(
    policy: ConsentPolicy,
    versions: ConsentPolicyVersion[],
  ): ConsentPolicyDetailDto {
    return {
      id: policy.id,
      key: policy.key,
      vertical: policy.vertical,
      audienceRole: policy.audienceRole,
      name: policy.name,
      description: policy.description,
      status: policy.status,
      createdByAccountId: policy.createdByAccountId,
      createdAt: policy.createdAt.toISOString(),
      versions: [...versions]
        .sort((a, b) => a.version - b.version)
        .map((v) => this.toVersion(v)),
    };
  }

  private toVersion(v: ConsentPolicyVersion): ConsentVersionDto {
    return {
      id: v.id,
      version: v.version,
      effectiveFrom: v.effectiveFrom.toISOString(),
      bodyI18nKey: v.bodyI18nKey,
      bodyByLocale: this.bodyByLocaleView(v),
      acknowledgmentLabelI18nKey: v.acknowledgmentLabelI18nKey,
      publishedByAccountId: v.publishedByAccountId,
      createdAt: v.createdAt.toISOString(),
    };
  }

  private toAcceptanceItem(
    row: ConsentRecord,
    policyKey: string,
    version: number,
  ): ConsentAcceptanceItemDto {
    return {
      recordId: row.id,
      policyId: row.policyId,
      policyKey,
      version,
      decision: row.decision,
      subject: this.partyOf(row.subjectType, row.subjectAccountId, row.subjectGuestId),
      actor: this.partyOf(row.actorType, row.actorAccountId, row.actorGuestId),
      onBehalfBasis: row.onBehalfBasis,
      relationship: row.relationship,
      meetingId: row.meetingId,
      // Feature 023 — acknowledgment provenance (null-safe for legacy rows; the raw
      // acknowledgmentText is deliberately NOT surfaced — it stays on the record only).
      presentedLocale: row.presentedLocale,
      acknowledgmentMethod: row.acknowledgmentMethod,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private partyOf(
    type: 'ACCOUNT' | 'GUEST' | 'SYSTEM',
    accountId: string | null,
    guestId: string | null,
  ): ConsentAcceptanceItemDto['subject'] {
    if (type === 'GUEST') {
      return { type: 'GUEST', ...(guestId !== null ? { guestId } : {}) };
    }
    if (type === 'SYSTEM') return { type: 'SYSTEM' };
    return { type: 'ACCOUNT', ...(accountId !== null ? { accountId } : {}) };
  }

  private bodyByLocaleView(v: ConsentPolicyVersion): Record<string, string> | null {
    const raw = v.bodyByLocale;
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out: Record<string, string> = {};
    for (const [k, val] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof val === 'string') out[k] = val;
    }
    return out;
  }

  private versionConflict(message: string): AppException {
    return new AppException(HttpStatus.CONFLICT, 'CONSENT_VERSION_CONFLICT', message);
  }

  private invalidSubject(message: string): AppException {
    return new AppException(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION_FAILED', message);
  }

  private notFound(): AppException {
    return new AppException(
      HttpStatus.NOT_FOUND,
      'CONSENT_POLICY_NOT_FOUND',
      'Consent policy not found',
    );
  }
}
