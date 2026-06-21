import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@repo/database';
import { correlationId } from '@repo/shared';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type {
  CertifyRecordingDto,
  RecordingCertificationDto,
  RecordingCertificationListDto,
} from './dto/matter.dto.js';
import { MatterEvents } from './matter-events.js';
import { MattersService } from './matters.service.js';
import { toRecordingCertificationDto } from './matters.mappers.js';

/**
 * Feature 036 (T012) — the §65B recording-certification service (US3; FR-005/FR-006). Certifies a
 * FINALIZED recording as a true & accurate electronic record: snapshots the recording's
 * contentHash at certification time, writes an APPEND-ONLY + immutable RecordingCertification, and
 * emits certification.recording_certified — all in one transaction.
 *
 * The gate (FR-005): the recording must belong to the org (foreign/unknown → 404 via the tenant
 * client), be FINALIZED with a non-null contentHash, and have NO integrity mismatch — else 409
 * RECORDING_NOT_CERTIFIABLE. ONE standing certification per recording (FR-006): the
 * @@unique([recordingId]) primitive makes a re-certify 409 RECORDING_ALREADY_CERTIFIED (P2002,
 * never coerced). PII-free: the certification records ids / the contentHash / the certifier only.
 */
@Injectable()
export class CertificationService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
    private readonly matters: MattersService,
  ) {}

  /** List a matter's certifications (foreign matter → 404). */
  async list(matterId: string): Promise<RecordingCertificationListDto> {
    await this.matters.requireMatter(matterId);
    const rows = await this.tenantPrisma.tenant.recordingCertification.findMany({
      where: { matterId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return { items: rows.map(toRecordingCertificationDto) };
  }

  /**
   * Certify a recording under a matter: verify the matter (OPEN) + the recording gate, snapshot
   * the contentHash, write the append-only certification + audit, all in-tx. Re-certify → 409.
   */
  async certify(
    matterId: string,
    dto: CertifyRecordingDto,
    actorAccountId: string,
  ): Promise<RecordingCertificationDto> {
    const orgId = this.tenantPrisma.organizationId;
    const matter = await this.matters.requireMatter(matterId);
    if (matter.status === 'CLOSED') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'MATTER_CLOSED',
        'Cannot certify a recording on a closed matter',
      );
    }

    // Foreign/unknown recording → 404 (tenant isolation). The FINALIZED + hash + no-mismatch gate.
    const recording = await this.tenantPrisma.tenant.recording.findUnique({
      where: { id: dto.recordingId },
      select: { id: true, status: true, contentHash: true, integrityMismatch: true },
    });
    if (recording === null) throw notFound('Recording not found');
    if (
      recording.status !== 'FINALIZED' ||
      recording.contentHash === null ||
      recording.integrityMismatch
    ) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'RECORDING_NOT_CERTIFIABLE',
        'The recording must be finalized with an intact content hash to be certified',
      );
    }
    const contentHash = recording.contentHash;

    // Idempotent guard before the tx (a clear 409 on re-certify; the @@unique is the race guard).
    const existing = await this.tenantPrisma.tenant.recordingCertification.findUnique({
      where: { recordingId: dto.recordingId },
    });
    if (existing !== null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'RECORDING_ALREADY_CERTIFIED',
        'This recording already has a standing certification',
      );
    }
    const cid = correlationId();

    const saved = await this.prisma.$transaction(async (tx) => {
      let certification;
      try {
        certification = await tx.recordingCertification.create({
          data: {
            organizationId: orgId,
            matterId,
            recordingId: dto.recordingId,
            contentHash,
            ...(dto.statementRef !== undefined ? { statementRef: dto.statementRef } : {}),
            certifiedByAccountId: actorAccountId,
            correlationId: cid,
          },
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          throw new AppException(
            HttpStatus.CONFLICT,
            'RECORDING_ALREADY_CERTIFIED',
            'This recording already has a standing certification',
          );
        }
        throw error;
      }

      await this.audit.record(
        MatterEvents.recordingCertified({
          organizationId: orgId,
          actorAccountId,
          correlationId: cid,
          certificationId: certification.id,
          matterId,
          recordingId: dto.recordingId,
          contentHash,
        }),
        tx,
      );
      return certification;
    });

    return toRecordingCertificationDto(saved);
  }
}

function notFound(message: string): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', message);
}
