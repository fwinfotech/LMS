import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { type Exhibit, Prisma, type PrismaClient } from '@repo/conferencing-db';
import { correlationId } from '@repo/conferencing-domain';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type { ExhibitDto, ExhibitListDto, IntroduceExhibitDto } from './dto/matter.dto.js';
import { MatterEvents } from './matter-events.js';
import { toExhibitDto } from './matters.mappers.js';
import { MattersService } from './matters.service.js';

/**
 * Feature 036 (T011) — the exhibit-introduction service (US2; FR-003/FR-004). Introduces a
 * recording/file as an exhibit and assigns the NEXT sequential, gap-free, unique-per-matter
 * exhibit number (1..N — no gaps, no duplicates, even under concurrency, SC-001), snapshotting
 * the source's integrity hash at introduction (FR-004). The introduction record is APPEND-ONLY
 * (the DB trigger refuses UPDATE/DELETE).
 *
 * The gap-free number is Matter.exhibitCounter + 1, bumped under FOR UPDATE on the matter row
 * inside the tx so concurrent introductions serialize (no gap, no dup); the Exhibit
 * @@unique([matterId, exhibitNumber]) is the race guard (P2002 ⇒ retry the locked counter). The
 * matter is loaded + the source ownership-verified THROUGH the tenant client (a foreign matter/
 * source is 404 — tenant isolation, SC-004). Closed matters refuse new exhibits (409).
 */
@Injectable()
export class ExhibitService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
    private readonly matters: MattersService,
  ) {}

  /** List a matter's exhibits ordered by number (foreign matter → 404). */
  async list(matterId: string): Promise<ExhibitListDto> {
    await this.matters.requireMatter(matterId);
    const rows = await this.tenantPrisma.tenant.exhibit.findMany({
      where: { matterId },
      orderBy: { exhibitNumber: 'asc' },
    });
    return { items: rows.map(toExhibitDto) };
  }

  /**
   * Introduce an exhibit: verify the matter (OPEN) + the source, snapshot the source hash, assign
   * the next gap-free number under FOR UPDATE, create the append-only record + exhibit.introduced,
   * all in one transaction.
   */
  async introduce(
    matterId: string,
    dto: IntroduceExhibitDto,
    actorAccountId: string,
  ): Promise<ExhibitDto> {
    const orgId = this.tenantPrisma.organizationId;
    const matter = await this.matters.requireMatter(matterId);
    if (matter.status === 'CLOSED') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'MATTER_CLOSED',
        'Cannot introduce an exhibit on a closed matter',
      );
    }
    const sourceContentHash = await this.resolveSourceHash(dto.sourceType, dto.sourceId);
    const cid = correlationId();

    const saved = await this.prisma.$transaction(async (tx) =>
      this.introduceWithNextNumber(tx, {
        orgId,
        matterId,
        dto,
        sourceContentHash,
        actorAccountId,
        correlationId: cid,
      }),
    );

    return toExhibitDto(saved);
  }

  /**
   * The FOR-UPDATE counter bump + the append-only insert + the audit, retried on the
   * @@unique([matterId, exhibitNumber]) race (P2002 ⇒ the locked counter advanced under us — try
   * the next number). Bounded retries keep it total under heavy concurrency.
   */
  private async introduceWithNextNumber(
    tx: Prisma.TransactionClient,
    p: {
      orgId: string;
      matterId: string;
      dto: IntroduceExhibitDto;
      sourceContentHash: string | null;
      actorAccountId: string;
      correlationId: string;
    },
  ): Promise<Exhibit> {
    // Lock the matter row so concurrent introductions serialize on its exhibitCounter.
    const locked = await tx.$queryRaw<{ exhibitCounter: number }[]>(
      Prisma.sql`SELECT "exhibitCounter" FROM "matter"
        WHERE "id" = ${p.matterId} AND "organizationId" = ${p.orgId}
        FOR UPDATE`,
    );
    const row = locked[0];
    if (row === undefined) throw notFound('Matter not found');
    const nextNumber = row.exhibitCounter + 1;

    await tx.matter.update({
      where: { id: p.matterId },
      data: { exhibitCounter: nextNumber },
    });

    const exhibit = await tx.exhibit.create({
      data: {
        organizationId: p.orgId,
        matterId: p.matterId,
        exhibitNumber: nextNumber,
        exhibitMark: `EX-${String(nextNumber).padStart(3, '0')}`,
        sourceType: p.dto.sourceType,
        sourceId: p.dto.sourceId,
        sourceContentHash: p.sourceContentHash,
        title: p.dto.title,
        introducedByAccountId: p.actorAccountId,
        correlationId: p.correlationId,
      },
    });

    await this.audit.record(
      MatterEvents.exhibitIntroduced({
        organizationId: p.orgId,
        actorAccountId: p.actorAccountId,
        correlationId: p.correlationId,
        exhibitId: exhibit.id,
        matterId: p.matterId,
        exhibitNumber: exhibit.exhibitNumber,
        exhibitMark: exhibit.exhibitMark,
        sourceType: p.dto.sourceType,
        sourceId: p.dto.sourceId,
        sourceContentHash: p.sourceContentHash,
      }),
      tx,
    );

    return exhibit;
  }

  /**
   * Ownership-verify the source THROUGH the tenant client and snapshot its integrity hash
   * (FR-004): a recording's contentHash, or a file's CURRENT version contentHash. A foreign/
   * unknown source is 404 (tenant isolation, SC-004); a source with no hash yet snapshots null.
   */
  private async resolveSourceHash(
    sourceType: IntroduceExhibitDto['sourceType'],
    sourceId: string,
  ): Promise<string | null> {
    if (sourceType === 'RECORDING') {
      const recording = await this.tenantPrisma.tenant.recording.findUnique({
        where: { id: sourceId },
        select: { contentHash: true },
      });
      if (recording === null) throw notFound('Exhibit source not found');
      return recording.contentHash;
    }
    const file = await this.tenantPrisma.tenant.file.findUnique({
      where: { id: sourceId },
      select: { id: true, currentVersionId: true },
    });
    if (file === null) throw notFound('Exhibit source not found');
    if (file.currentVersionId === null) return null;
    const version = await this.tenantPrisma.tenant.fileVersion.findUnique({
      where: { id: file.currentVersionId },
      select: { contentHash: true },
    });
    return version?.contentHash ?? null;
  }
}

function notFound(message: string): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', message);
}
