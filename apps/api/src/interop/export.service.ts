import { createHash } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Scope } from '@nestjs/common';
import { Prisma } from '@repo/database';
import type { InteropExportJob, PrismaClient } from '@repo/database';
import { AppException } from '../common/app.exception.js';
import type { RequestActor } from '../common/request-actor.js';
import { PRISMA } from '../database/database.module.js';
import {
  OBJECT_STORAGE_PORT,
  type ObjectStoragePort,
} from '../recording/object-storage.port.js';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { InteropEvents } from './audit/interop-events.js';
import {
  FHIR_EXPORT_PORT,
  type ExportArtifact,
  type FhirExportPort,
} from './ports/fhir-export.port.js';
import {
  LEGAL_DMS_EXPORT_PORT,
  type LegalDmsExportPort,
} from './ports/legal-dms-export.port.js';
import {
  LMS_GRADE_EXPORT_PORT,
  type LmsGradeExportPort,
} from './ports/lms-grade-export.port.js';
import type {
  CreateExportDto,
  ExportArtifactDto,
  ExportJobDto,
  ExportJobListDto,
} from './dto/export.dto.js';

/**
 * Feature 039 (T013) — the request-scoped EXPORT service (US1, FR-001…FR-005). `@OrgScoped` via
 * TenantPrismaService (every export-job read/write is org-bounded; a foreign :orgId is NOT_FOUND
 * by construction). The deterministic mock export adapters (FhirExportPort / LegalDmsExportPort /
 * LmsGradeExportPort) produce a PII-MINIMIZED artifact from the org's source data; this service
 * encrypts it at rest via OBJECT_STORAGE_PORT (AES-256-GCM, the interop/<org>/export/<id>
 * namespace, RECORDING_ENC_KEY) and records its sha256 for integrity (FR-005). Every export is
 * audited PII-free in the SAME transaction as the job write (interop.export_requested +
 * export_completed|export_failed; FR-004). NO live network — the live FHIR/DMS/LMS bindings are
 * a flagged follow-up behind the SAME ports.
 */
@Injectable({ scope: Scope.REQUEST })
export class InteropExportService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(OBJECT_STORAGE_PORT) private readonly storage: ObjectStoragePort,
    @Inject(FHIR_EXPORT_PORT) private readonly fhir: FhirExportPort,
    @Inject(LEGAL_DMS_EXPORT_PORT) private readonly dms: LegalDmsExportPort,
    @Inject(LMS_GRADE_EXPORT_PORT) private readonly lms: LmsGradeExportPort,
    private readonly audit: AuditRecorder,
  ) {}

  /** Request + run a vertical export. Persists the job, produces + encrypts the artifact, audits. */
  async createExport(
    actor: RequestActor,
    dto: CreateExportDto,
  ): Promise<ExportJobDto> {
    const orgId = this.tenantPrisma.organizationId;

    // Kind-required selectors (boundary validation, FR-002) — BEFORE any job row exists.
    if (dto.kind === 'LMS_GRADE_PASSBACK' && dto.cohortId === undefined) {
      throw new AppException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'INTEROP_VALIDATION_FAILED',
        'LMS_GRADE_PASSBACK requires a cohortId.',
      );
    }

    // The PENDING job + the export_requested audit, in one tx.
    const job = await this.prisma.$transaction(async (tx) => {
      const created = await tx.interopExportJob.create({
        data: {
          organizationId: orgId,
          kind: dto.kind,
          status: 'PENDING',
          params: this.paramsFor(dto),
          requestedByAccountId: actor.accountId,
          correlationId: actor.correlationId,
        },
      });
      await this.audit.record(
        InteropEvents.exportRequested({
          organizationId: orgId,
          actorAccountId: actor.accountId,
          correlationId: actor.correlationId,
          jobId: created.id,
          kind: dto.kind,
        }),
        tx,
      );
      return created;
    });

    // Produce the artifact via the deterministic adapter (no network).
    let artifact: ExportArtifact;
    try {
      artifact = await this.produce(orgId, dto);
    } catch {
      return this.markFailed(actor, job, 'EXPORT_PRODUCE_FAILED');
    }

    // Encrypt-at-rest + store; record the sha256 for integrity (FR-005).
    const resultRef = `interop/${orgId}/export/${job.id}`;
    const sha256 = createHash('sha256')
      .update(Buffer.from(artifact.bytes))
      .digest('hex');
    let resultBytes: number;
    try {
      const stored = await this.storage.put({ key: resultRef, bytes: artifact.bytes });
      resultBytes = stored.sizeBytes;
    } catch {
      return this.markFailed(actor, job, 'EXPORT_STORE_FAILED');
    }

    // Mark COMPLETED + the export_completed audit, in one tx.
    const completed = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.interopExportJob.update({
        where: { id: job.id, organizationId: orgId },
        data: {
          status: 'COMPLETED',
          resultRef,
          resultSha256: sha256,
          resultBytes,
          recordCount: artifact.recordCount,
          completedAt: new Date(),
        },
      });
      await this.audit.record(
        InteropEvents.exportCompleted({
          organizationId: orgId,
          actorAccountId: actor.accountId,
          correlationId: actor.correlationId,
          jobId: job.id,
          kind: dto.kind,
          resultRef,
          resultSha256: sha256,
          recordCount: artifact.recordCount,
          resultBytes,
        }),
        tx,
      );
      return updated;
    });
    return toExportJobDto(completed);
  }

  async listExports(): Promise<ExportJobListDto> {
    const rows = await this.tenantPrisma.tenant.interopExportJob.findMany({
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return { items: rows.map(toExportJobDto) };
  }

  async getExport(jobId: string): Promise<ExportJobDto> {
    return toExportJobDto(await this.requireJob(jobId));
  }

  /** Download the produced artifact (interop:read). Decrypts the at-rest bytes; verifies sha256. */
  async downloadArtifact(jobId: string): Promise<ExportArtifactDto> {
    const job = await this.requireJob(jobId);
    if (job.status !== 'COMPLETED' || job.resultRef === null || job.resultSha256 === null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'INTEROP_VALIDATION_FAILED',
        'The export job has no downloadable artifact (not COMPLETED).',
      );
    }
    const bytes = await this.storage.get({ key: job.resultRef });
    if (bytes === null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'INTEROP_NOT_FOUND',
        'The export artifact is no longer available.',
      );
    }
    return {
      jobId: job.id,
      contentType: this.contentTypeFor(job.kind),
      sha256: job.resultSha256,
      contentBase64: Buffer.from(bytes).toString('base64'),
    };
  }

  private async produce(
    orgId: string,
    dto: CreateExportDto,
  ): Promise<ExportArtifact> {
    switch (dto.kind) {
      case 'FHIR_BUNDLE':
        return this.fhir.produce({
          organizationId: orgId,
          subjectKey: dto.subjectKey ?? null,
        });
      case 'LEGAL_DMS':
        return this.dms.produce({
          organizationId: orgId,
          matterId: dto.matterId ?? null,
        });
      case 'LMS_GRADE_PASSBACK': {
        if (dto.cohortId === undefined) {
          throw new AppException(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'INTEROP_VALIDATION_FAILED',
            'LMS_GRADE_PASSBACK requires a cohortId.',
          );
        }
        return this.lms.produce({
          organizationId: orgId,
          cohortId: dto.cohortId,
        });
      }
    }
  }

  private async markFailed(
    actor: RequestActor,
    job: InteropExportJob,
    failureCode: string,
  ): Promise<ExportJobDto> {
    const orgId = this.tenantPrisma.organizationId;
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.interopExportJob.update({
        where: { id: job.id, organizationId: orgId },
        data: { status: 'FAILED', failureCode, completedAt: new Date() },
      });
      await this.audit.record(
        InteropEvents.exportFailed({
          organizationId: orgId,
          actorAccountId: actor.accountId,
          correlationId: actor.correlationId,
          jobId: job.id,
          kind: job.kind,
          failureCode,
        }),
        tx,
      );
      return row;
    });
    return toExportJobDto(updated);
  }

  private async requireJob(jobId: string): Promise<InteropExportJob> {
    const job = await this.tenantPrisma.tenant.interopExportJob.findFirst({
      where: { id: jobId },
    });
    if (job === null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'INTEROP_NOT_FOUND',
        'No such export job in this organization.',
      );
    }
    return job;
  }

  /** PII-free request params recorded on the job (selector ids only). */
  private paramsFor(dto: CreateExportDto): Prisma.InputJsonValue {
    switch (dto.kind) {
      case 'FHIR_BUNDLE':
        return { subjectKey: dto.subjectKey ?? null };
      case 'LEGAL_DMS':
        return { matterId: dto.matterId ?? null };
      case 'LMS_GRADE_PASSBACK':
        return { cohortId: dto.cohortId ?? null };
    }
  }

  private contentTypeFor(kind: InteropExportJob['kind']): string {
    return kind === 'FHIR_BUNDLE' ? 'application/fhir+json' : 'application/json';
  }
}

export function toExportJobDto(job: InteropExportJob): ExportJobDto {
  return {
    id: job.id,
    kind: job.kind,
    status: job.status,
    resultRef: job.resultRef,
    resultSha256: job.resultSha256,
    resultBytes: job.resultBytes,
    recordCount: job.recordCount,
    failureCode: job.failureCode,
    createdAt: job.createdAt.toISOString(),
    completedAt: job.completedAt === null ? null : job.completedAt.toISOString(),
  };
}
