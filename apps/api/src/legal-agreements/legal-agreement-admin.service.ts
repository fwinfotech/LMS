import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@repo/database';
import type {
  LegalAgreement,
  LegalAgreementVersion,
  PrismaClient,
} from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { LegalAgreementEvents } from '../audit/legal-agreement-events.js';
import { AppException } from '../common/app.exception.js';
import type { RequestActor } from '../common/request-actor.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type {
  AcceptLegalAgreementDto,
  CreateLegalAgreementDto,
  LegalAgreementDetailDto,
  LegalAgreementListDto,
  LegalAgreementSummaryDto,
  LegalAgreementVersionDto,
  LegalAgreementVersionInputDto,
  ListLegalAgreementsQueryDto,
  PublishLegalAgreementVersionDto,
} from './dto/legal-agreement.dto.js';
import type { LegalAgreementAcceptanceItemDto } from './dto/legal-agreement-evidence.dto.js';

/**
 * Feature 026 — the admin legal-agreement service over the request-scoped
 * TenantPrismaService (auto tenant-scoped at the data-access layer, Article VII): author /
 * list / get / publishVersion / retire / accept / acceptances + export. A SIBLING of the
 * 012 ConsentAdminService that mirrors its versioning + append-only pattern 1:1. Never
 * edits a prior version (additive insert only). Audit through the unchanged 009 recorder
 * with PII-free payloads (never the signatory name/title or the body). Idempotent (Article
 * XII): a duplicate key ⇒ 409; a re-retire ⇒ no-op; an invalid version transition ⇒ 409
 * LEGAL_AGREEMENT_VERSION_CONFLICT. An accept pins to the currently-effective version; with
 * no currently-effective version ⇒ 409. Currently-effective = greatest version whose
 * effectiveFrom <= now.
 */
@Injectable()
export class LegalAgreementAdminService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
  ) {}

  async create(
    actor: RequestActor,
    dto: CreateLegalAgreementDto,
  ): Promise<LegalAgreementDetailDto> {
    if (dto.version.version !== 1) {
      throw this.versionConflict('The initial version must be version 1');
    }

    const agreement = await this.insertAgreement(actor, dto);
    const version =
      await this.tenantPrisma.tenant.legalAgreementVersion.create({
        data: this.versionData(agreement.id, dto.version, actor.accountId),
      });

    await this.audit.record(
      LegalAgreementEvents.agreementPublished({
        organizationId: this.tenantPrisma.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        agreementId: agreement.id,
        key: agreement.key,
        agreementType: agreement.agreementType,
        correlationId: actor.correlationId,
      }),
    );
    await this.audit.record(
      LegalAgreementEvents.versionPublished({
        organizationId: this.tenantPrisma.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        agreementId: agreement.id,
        key: agreement.key,
        agreementType: agreement.agreementType,
        version: version.version,
        effectiveFrom: version.effectiveFrom.toISOString(),
        correlationId: actor.correlationId,
      }),
    );

    return this.toDetail(agreement, [version]);
  }

  async list(
    query: ListLegalAgreementsQueryDto,
  ): Promise<LegalAgreementListDto> {
    const where: Prisma.LegalAgreementWhereInput = {
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.agreementType !== undefined
        ? { agreementType: query.agreementType }
        : {}),
    };
    const rows = await this.tenantPrisma.tenant.legalAgreement.findMany({
      where,
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      include: { versions: { orderBy: { version: 'desc' } } },
    });
    const now = new Date();
    return {
      agreements: rows.map((row) => this.toSummary(row, row.versions, now)),
    };
  }

  async get(id: string): Promise<LegalAgreementDetailDto> {
    const agreement = await this.tenantPrisma.tenant.legalAgreement.findUnique({
      where: { id },
      include: { versions: { orderBy: { version: 'asc' } } },
    });
    if (agreement === null) throw this.notFound();
    return this.toDetail(agreement, agreement.versions);
  }

  async publishVersion(
    actor: RequestActor,
    id: string,
    dto: PublishLegalAgreementVersionDto,
  ): Promise<LegalAgreementDetailDto> {
    const agreement = await this.tenantPrisma.tenant.legalAgreement.findUnique({
      where: { id },
      include: { versions: { orderBy: { version: 'desc' } } },
    });
    if (agreement === null) throw this.notFound();

    const latest = agreement.versions[0];
    if (latest !== undefined && dto.version <= latest.version) {
      throw this.versionConflict(
        `Version ${dto.version} is not strictly greater than the current latest (${latest.version})`,
      );
    }

    let version: LegalAgreementVersion;
    try {
      version = await this.tenantPrisma.tenant.legalAgreementVersion.create({
        data: this.versionData(agreement.id, dto, actor.accountId),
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
      LegalAgreementEvents.versionPublished({
        organizationId: this.tenantPrisma.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        agreementId: agreement.id,
        key: agreement.key,
        agreementType: agreement.agreementType,
        version: version.version,
        effectiveFrom: version.effectiveFrom.toISOString(),
        correlationId: actor.correlationId,
      }),
    );

    const fresh =
      await this.tenantPrisma.tenant.legalAgreement.findUniqueOrThrow({
        where: { id: agreement.id },
        include: { versions: { orderBy: { version: 'asc' } } },
      });
    return this.toDetail(fresh, fresh.versions);
  }

  async retire(
    actor: RequestActor,
    id: string,
  ): Promise<LegalAgreementDetailDto> {
    const agreement = await this.tenantPrisma.tenant.legalAgreement.findUnique({
      where: { id },
      include: { versions: { orderBy: { version: 'asc' } } },
    });
    if (agreement === null) throw this.notFound();
    if (agreement.status === 'RETIRED') {
      return this.toDetail(agreement, agreement.versions); // idempotent no-op (Article XII).
    }
    const updated = await this.tenantPrisma.tenant.legalAgreement.update({
      where: { id },
      data: { status: 'RETIRED' },
      include: { versions: { orderBy: { version: 'asc' } } },
    });
    await this.audit.record(
      LegalAgreementEvents.agreementRetired({
        organizationId: this.tenantPrisma.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        agreementId: agreement.id,
        key: agreement.key,
        agreementType: agreement.agreementType,
        correlationId: actor.correlationId,
      }),
    );
    return this.toDetail(updated, updated.versions);
  }

  /**
   * Record the org's acceptance of the agreement's CURRENTLY-EFFECTIVE version — pinned to
   * that exact version, append-only (FR-004). With no currently-effective version ⇒ 409.
   */
  async accept(
    actor: RequestActor,
    id: string,
    dto: AcceptLegalAgreementDto,
  ): Promise<LegalAgreementAcceptanceItemDto> {
    const agreement = await this.tenantPrisma.tenant.legalAgreement.findUnique({
      where: { id },
      include: { versions: { orderBy: { version: 'desc' } } },
    });
    if (agreement === null) throw this.notFound();

    const effective = this.currentlyEffective(agreement.versions, new Date());
    if (effective === null) {
      throw this.versionConflict(
        'The agreement has no currently-effective version to accept',
      );
    }

    const acceptance =
      await this.tenantPrisma.tenant.legalAgreementAcceptance.create({
        data: {
          organizationId: this.tenantPrisma.organizationId,
          agreementId: agreement.id,
          agreementVersionId: effective.id,
          acceptedByAccountId: actor.accountId,
          signerName: dto.signerName ?? null,
          signerTitle: dto.signerTitle ?? null,
          correlationId: actor.correlationId,
        },
      });

    await this.audit.record(
      LegalAgreementEvents.accepted({
        organizationId: this.tenantPrisma.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        acceptanceId: acceptance.id,
        agreementId: agreement.id,
        key: agreement.key,
        agreementType: agreement.agreementType,
        version: effective.version,
        correlationId: actor.correlationId,
      }),
    );

    return this.toAcceptanceItem(
      acceptance,
      agreement.key,
      agreement.agreementType,
      effective.version,
    );
  }

  // --- acceptances (evidence, read-only) --------------------------------------

  async acceptances(
    agreementId: string,
  ): Promise<{ items: LegalAgreementAcceptanceItemDto[] }> {
    const { items } = await this.acceptancesForExport(agreementId);
    return { items };
  }

  /** The export rows (newest-first, all matching) — the caller serializes CSV/JSON. */
  async acceptancesForExport(
    agreementId: string,
  ): Promise<{ agreementKey: string; items: LegalAgreementAcceptanceItemDto[] }> {
    const agreement = await this.tenantPrisma.tenant.legalAgreement.findUnique({
      where: { id: agreementId },
      select: { id: true, key: true, agreementType: true },
    });
    if (agreement === null) throw this.notFound();
    const rows =
      await this.tenantPrisma.tenant.legalAgreementAcceptance.findMany({
        where: { agreementId },
        orderBy: [{ acceptedAt: 'desc' }, { id: 'desc' }],
        include: { agreementVersion: { select: { version: true } } },
      });
    return {
      agreementKey: agreement.key,
      items: rows.map((row) =>
        this.toAcceptanceItem(
          row,
          agreement.key,
          agreement.agreementType,
          row.agreementVersion.version,
        ),
      ),
    };
  }

  // --- helpers ----------------------------------------------------------------

  private async insertAgreement(
    actor: RequestActor,
    dto: CreateLegalAgreementDto,
  ): Promise<LegalAgreement> {
    try {
      return await this.tenantPrisma.tenant.legalAgreement.create({
        data: {
          organizationId: this.tenantPrisma.organizationId,
          key: dto.key,
          agreementType: dto.agreementType,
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
        throw this.versionConflict(
          `An agreement with key '${dto.key}' already exists`,
        );
      }
      throw error;
    }
  }

  /** The currently-effective version: greatest version whose effectiveFrom <= now. */
  private currentlyEffective(
    versions: LegalAgreementVersion[],
    now: Date,
  ): LegalAgreementVersion | null {
    return (
      [...versions]
        .sort((a, b) => b.version - a.version)
        .find((v) => v.effectiveFrom.getTime() <= now.getTime()) ?? null
    );
  }

  /** Build the version create-data, omitting bodyByLocale when undefined
   * (exactOptionalPropertyTypes — a JSON field cannot be assigned `undefined` inline). The
   * TenantPrismaService wrapper injects organizationId from the scalar form. */
  private versionData(
    agreementId: string,
    version: LegalAgreementVersionInputDto,
    publishedByAccountId: string,
  ): Prisma.LegalAgreementVersionUncheckedCreateInput {
    return {
      organizationId: this.tenantPrisma.organizationId,
      agreementId,
      version: version.version,
      effectiveFrom: new Date(version.effectiveFrom),
      bodyI18nKey: version.bodyI18nKey,
      ...(version.bodyByLocale !== undefined
        ? {
            bodyByLocale: version.bodyByLocale as unknown as Prisma.InputJsonValue,
          }
        : {}),
      publishedByAccountId,
    };
  }

  private toSummary(
    agreement: LegalAgreement,
    versions: LegalAgreementVersion[],
    now: Date,
  ): LegalAgreementSummaryDto {
    const sorted = [...versions].sort((a, b) => b.version - a.version);
    const latest = sorted[0] ?? null;
    const effective = this.currentlyEffective(versions, now);
    return {
      id: agreement.id,
      key: agreement.key,
      agreementType: agreement.agreementType,
      name: agreement.name,
      status: agreement.status,
      latestVersion: latest?.version ?? null,
      latestEffectiveFrom: latest?.effectiveFrom.toISOString() ?? null,
      currentlyEffectiveVersion: effective?.version ?? null,
    };
  }

  private toDetail(
    agreement: LegalAgreement,
    versions: LegalAgreementVersion[],
  ): LegalAgreementDetailDto {
    const effective = this.currentlyEffective(versions, new Date());
    return {
      id: agreement.id,
      key: agreement.key,
      agreementType: agreement.agreementType,
      name: agreement.name,
      description: agreement.description,
      status: agreement.status,
      createdByAccountId: agreement.createdByAccountId,
      createdAt: agreement.createdAt.toISOString(),
      currentlyEffectiveVersion: effective?.version ?? null,
      versions: [...versions]
        .sort((a, b) => a.version - b.version)
        .map((v) => this.toVersion(v)),
    };
  }

  private toVersion(v: LegalAgreementVersion): LegalAgreementVersionDto {
    return {
      id: v.id,
      version: v.version,
      effectiveFrom: v.effectiveFrom.toISOString(),
      bodyI18nKey: v.bodyI18nKey,
      bodyByLocale: this.bodyByLocaleView(v.bodyByLocale),
      publishedByAccountId: v.publishedByAccountId,
      createdAt: v.createdAt.toISOString(),
    };
  }

  private toAcceptanceItem(
    row: {
      id: string;
      agreementId: string;
      acceptedByAccountId: string;
      signerName: string | null;
      signerTitle: string | null;
      acceptedAt: Date;
    },
    agreementKey: string,
    agreementType: string,
    version: number,
  ): LegalAgreementAcceptanceItemDto {
    return {
      acceptanceId: row.id,
      agreementId: row.agreementId,
      agreementKey,
      agreementType,
      version,
      acceptedByAccountId: row.acceptedByAccountId,
      signerName: row.signerName,
      signerTitle: row.signerTitle,
      acceptedAt: row.acceptedAt.toISOString(),
    };
  }

  private bodyByLocaleView(raw: unknown): Record<string, string> | null {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }
    const out: Record<string, string> = {};
    for (const [k, val] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof val === 'string') out[k] = val;
    }
    return out;
  }

  private versionConflict(message: string): AppException {
    return new AppException(
      HttpStatus.CONFLICT,
      'LEGAL_AGREEMENT_VERSION_CONFLICT',
      message,
    );
  }

  private notFound(): AppException {
    return new AppException(
      HttpStatus.NOT_FOUND,
      'LEGAL_AGREEMENT_NOT_FOUND',
      'Legal agreement not found',
    );
  }
}
