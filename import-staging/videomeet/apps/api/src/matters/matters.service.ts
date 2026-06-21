import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Prisma, type Matter, type PrismaClient } from '@repo/database';
import { correlationId } from '@repo/shared';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import { buildPage, pageLimit, type Page } from '../common/pagination.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type {
  CreateMatterDto,
  CreateMatterLinkDto,
  ListMattersQueryDto,
  MatterDto,
  MatterLinkDto,
  MatterLinkListDto,
  MatterListDto,
  UpdateMatterDto,
} from './dto/matter.dto.js';
import { MatterEvents } from './matter-events.js';
import { toMatterDto, toMatterLinkDto } from './matters.mappers.js';

/**
 * Feature 036 (T010) — the matter aggregate service (US1; FR-001/FR-002/FR-008). Owns the
 * @OrgScoped matter lifecycle + the polymorphic links.
 *
 * - `create` is idempotent on caseNumber (a re-create returns the existing matter) and mints a
 *   GAP-FREE per-(org, year) referenceNumber via the MatterSequence counter under FOR UPDATE
 *   (the 024 InvoiceSequence precedent), all in one transaction with the matter.created audit.
 * - `addLink` ownership-verifies the target THROUGH the tenant client (a foreign/unknown target
 *   is 404, indistinguishable from nonexistent — tenant isolation, FR-002), then upserts the
 *   link idempotently (re-link returns the existing row) + matter.link_added, in-tx.
 * - `removeLink` deletes the link + matter.link_removed, in-tx.
 * - `close` is a guarded OPEN → CLOSED (already-CLOSED → 409, never coerced) + matter.closed.
 *
 * Every mutation reads/scopes through TenantPrismaService (a foreign org/id is 404 by
 * construction); the FOR UPDATE sequence + the in-tx writes run on the RAW client scoping by the
 * resolved organizationId explicitly (the 024 GST precedent — $queryRaw FOR UPDATE needs the raw
 * client). PII-free: audit carries ids / references / link facts only.
 */
@Injectable()
export class MattersService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
  ) {}

  /** List the org's matters (newest-first, cursor-paged, filtered) via the tenant client. */
  async list(query: ListMattersQueryDto): Promise<MatterListDto> {
    const limit = pageLimit(query.limit);
    const where: Prisma.MatterWhereInput = {
      ...(query.status !== undefined ? { status: query.status } : {}),
    };
    const rows = await this.tenantPrisma.tenant.matter.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor !== undefined
        ? { cursor: { id: query.cursor }, skip: 1 }
        : {}),
    });
    const counts = await this.exhibitCounts(rows.map((r) => r.id));
    const page: Page<MatterDto> = buildPage(rows, limit, (row) =>
      toMatterDto(row, counts.get(row.id) ?? 0),
    );
    return { items: page.items, nextCursor: page.nextCursor };
  }

  /** Get one matter (foreign/unknown → 404 via the tenant client). */
  async get(matterId: string): Promise<MatterDto> {
    const row = await this.requireMatter(matterId);
    const counts = await this.exhibitCounts([row.id]);
    return toMatterDto(row, counts.get(row.id) ?? 0);
  }

  /** Create a matter (idempotent on caseNumber) + a gap-free reference + audit, in-tx. */
  async create(dto: CreateMatterDto, actorAccountId: string): Promise<MatterDto> {
    const orgId = this.tenantPrisma.organizationId;

    // Idempotent: a re-create with the same caseNumber returns the existing matter.
    const existing = await this.tenantPrisma.tenant.matter.findUnique({
      where: { organizationId_caseNumber: { organizationId: orgId, caseNumber: dto.caseNumber } },
    });
    if (existing !== null) {
      const counts = await this.exhibitCounts([existing.id]);
      return toMatterDto(existing, counts.get(existing.id) ?? 0);
    }

    const cid = correlationId();
    const year = new Date().getUTCFullYear();

    const saved = await this.prisma.$transaction(async (tx) => {
      // Re-check inside the tx (a concurrent create races to the @@unique caseNumber).
      const next = await this.nextReferenceNumber(tx, orgId, year);
      let matter: Matter;
      try {
        matter = await tx.matter.create({
          data: {
            organizationId: orgId,
            caseNumber: dto.caseNumber,
            referenceNumber: next,
            referenceYear: year,
            title: dto.title,
            status: 'OPEN',
            openedByAccountId: actorAccountId,
            correlationId: cid,
          },
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          // A concurrent create won the caseNumber — return the committed row (idempotent).
          const winner = await tx.matter.findUniqueOrThrow({
            where: {
              organizationId_caseNumber: { organizationId: orgId, caseNumber: dto.caseNumber },
            },
          });
          return winner;
        }
        throw error;
      }

      await this.audit.record(
        MatterEvents.created({
          organizationId: orgId,
          actorAccountId,
          correlationId: cid,
          matterId: matter.id,
          caseNumber: matter.caseNumber,
          referenceNumber: matter.referenceNumber,
        }),
        tx,
      );
      return matter;
    });

    const counts = await this.exhibitCounts([saved.id]);
    return toMatterDto(saved, counts.get(saved.id) ?? 0);
  }

  /** Update a matter's editable fields + audit, in-tx (no-op fields are omitted). */
  async update(
    matterId: string,
    dto: UpdateMatterDto,
    actorAccountId: string,
  ): Promise<MatterDto> {
    const orgId = this.tenantPrisma.organizationId;
    const matter = await this.requireMatter(matterId);
    const cid = correlationId();

    const newTitle = dto.title;
    if (newTitle === undefined || newTitle === matter.title) {
      // Nothing changed — return current (no audit noise).
      const counts = await this.exhibitCounts([matter.id]);
      return toMatterDto(matter, counts.get(matter.id) ?? 0);
    }

    const saved = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.matter.update({
        where: { id: matterId, organizationId: orgId },
        data: { title: newTitle },
      });
      await this.audit.record(
        MatterEvents.updated({
          organizationId: orgId,
          actorAccountId,
          correlationId: cid,
          matterId,
          oldValue: { title: matter.title },
          newValue: { title: updated.title },
        }),
        tx,
      );
      return updated;
    });

    const counts = await this.exhibitCounts([saved.id]);
    return toMatterDto(saved, counts.get(saved.id) ?? 0);
  }

  /** Close a matter (guarded OPEN → CLOSED; already-CLOSED → 409) + audit, in-tx. */
  async close(matterId: string, actorAccountId: string): Promise<MatterDto> {
    const orgId = this.tenantPrisma.organizationId;
    const matter = await this.requireMatter(matterId);
    if (matter.status === 'CLOSED') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'MATTER_ALREADY_CLOSED',
        'This matter is already closed',
      );
    }
    const cid = correlationId();

    const saved = await this.prisma.$transaction(async (tx) => {
      // Guarded close: only an OPEN matter transitions (a concurrent close → count 0).
      const result = await tx.matter.updateMany({
        where: { id: matterId, organizationId: orgId, status: 'OPEN' },
        data: { status: 'CLOSED', closedByAccountId: actorAccountId, closedAt: new Date() },
      });
      if (result.count !== 1) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'MATTER_ALREADY_CLOSED',
          'This matter is already closed',
        );
      }
      await this.audit.record(
        MatterEvents.closed({
          organizationId: orgId,
          actorAccountId,
          correlationId: cid,
          matterId,
        }),
        tx,
      );
      return tx.matter.findUniqueOrThrow({ where: { id: matterId } });
    });

    const counts = await this.exhibitCounts([saved.id]);
    return toMatterDto(saved, counts.get(saved.id) ?? 0);
  }

  /** List a matter's links (foreign matter → 404). */
  async listLinks(matterId: string): Promise<MatterLinkListDto> {
    await this.requireMatter(matterId);
    const rows = await this.tenantPrisma.tenant.matterLink.findMany({
      where: { matterId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return { items: rows.map(toMatterLinkDto) };
  }

  /** Link a target to a matter (target ownership-verified; idempotent) + audit, in-tx. */
  async addLink(
    matterId: string,
    dto: CreateMatterLinkDto,
    actorAccountId: string,
  ): Promise<MatterLinkDto> {
    const orgId = this.tenantPrisma.organizationId;
    await this.requireMatter(matterId);
    await this.assertTargetBelongsToOrg(dto.linkType, dto.targetId);
    const cid = correlationId();

    // Idempotent: a re-link returns the existing row.
    const existing = await this.tenantPrisma.tenant.matterLink.findUnique({
      where: {
        matterId_linkType_targetId: {
          matterId,
          linkType: dto.linkType,
          targetId: dto.targetId,
        },
      },
    });
    if (existing !== null) return toMatterLinkDto(existing);

    const saved = await this.prisma.$transaction(async (tx) => {
      let link;
      try {
        link = await tx.matterLink.create({
          data: {
            organizationId: orgId,
            matterId,
            linkType: dto.linkType,
            targetId: dto.targetId,
            linkedByAccountId: actorAccountId,
            correlationId: cid,
          },
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          // A concurrent link won — return the committed row (idempotent).
          return tx.matterLink.findUniqueOrThrow({
            where: {
              matterId_linkType_targetId: {
                matterId,
                linkType: dto.linkType,
                targetId: dto.targetId,
              },
            },
          });
        }
        throw error;
      }
      await this.audit.record(
        MatterEvents.linkAdded({
          organizationId: orgId,
          actorAccountId,
          correlationId: cid,
          matterId,
          linkId: link.id,
          linkType: dto.linkType,
          targetId: dto.targetId,
        }),
        tx,
      );
      return link;
    });

    return toMatterLinkDto(saved);
  }

  /** Remove a link from a matter (foreign/unknown link → 404) + audit, in-tx. */
  async removeLink(
    matterId: string,
    linkId: string,
    actorAccountId: string,
  ): Promise<void> {
    const orgId = this.tenantPrisma.organizationId;
    await this.requireMatter(matterId);
    const link = await this.tenantPrisma.tenant.matterLink.findUnique({
      where: { id: linkId },
    });
    if (link === null || link.matterId !== matterId) {
      throw notFound('Link not found');
    }
    const cid = correlationId();

    await this.prisma.$transaction(async (tx) => {
      await tx.matterLink.deleteMany({ where: { id: linkId, organizationId: orgId } });
      await this.audit.record(
        MatterEvents.linkRemoved({
          organizationId: orgId,
          actorAccountId,
          correlationId: cid,
          matterId,
          linkId: link.id,
          linkType: link.linkType,
          targetId: link.targetId,
        }),
        tx,
      );
    });
  }

  // --- helpers ----------------------------------------------------------------

  /** Load a matter through the tenant client (foreign/unknown → 404). */
  async requireMatter(matterId: string): Promise<Matter> {
    const matter = await this.tenantPrisma.tenant.matter.findUnique({
      where: { id: matterId },
    });
    if (matter === null) throw notFound('Matter not found');
    return matter;
  }

  /** A matterId → exhibit-count map (a derived count for the DTO). */
  private async exhibitCounts(matterIds: string[]): Promise<Map<string, number>> {
    if (matterIds.length === 0) return new Map();
    const grouped = await this.tenantPrisma.tenant.exhibit.groupBy({
      by: ['matterId'],
      where: { matterId: { in: matterIds } },
      _count: { _all: true },
    });
    const out = new Map<string, number>();
    for (const g of grouped) out.set(g.matterId, g._count._all);
    return out;
  }

  /**
   * The gap-free per-(org, year) reference number via the MatterSequence counter advanced under
   * FOR UPDATE inside the caller's tx so concurrent creates serialize (no gap, no duplicate). The
   * sequence row is created on first use (P2002 ⇒ another tx created it first; retry the SELECT).
   * Returns e.g. 'MAT/2026/000001' (the 024 nextSeriesNumber precedent).
   */
  private async nextReferenceNumber(
    tx: Prisma.TransactionClient,
    organizationId: string,
    year: number,
  ): Promise<string> {
    const next = await this.advanceSequence(tx, organizationId, year);
    return `MAT/${year}/${String(next).padStart(6, '0')}`;
  }

  private async advanceSequence(
    tx: Prisma.TransactionClient,
    organizationId: string,
    year: number,
  ): Promise<number> {
    const locked = await tx.$queryRaw<{ id: string; lastNumber: number }[]>(
      Prisma.sql`SELECT "id", "lastNumber" FROM "matter_sequence"
        WHERE "organizationId" = ${organizationId}
          AND "year" = ${year}
        FOR UPDATE`,
    );
    if (locked.length > 0) {
      const row = locked[0];
      if (row === undefined) {
        throw new Error('matter_sequence FOR UPDATE returned an empty row');
      }
      const nextNumber = row.lastNumber + 1;
      await tx.matterSequence.update({
        where: { id: row.id },
        data: { lastNumber: nextNumber },
      });
      return nextNumber;
    }
    try {
      await tx.matterSequence.create({
        data: { organizationId, year, lastNumber: 1 },
      });
      return 1;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return this.advanceSequence(tx, organizationId, year);
      }
      throw error;
    }
  }

  /**
   * Ownership-verify a link/exhibit target THROUGH the tenant client (a foreign/unknown target is
   * indistinguishable from nonexistent → 404; tenant isolation, FR-002/SC-004). The polymorphic
   * target resolves to a tenant-owned model by linkType.
   */
  private async assertTargetBelongsToOrg(
    linkType: CreateMatterLinkDto['linkType'],
    targetId: string,
  ): Promise<void> {
    const t = this.tenantPrisma.tenant;
    let exists = false;
    switch (linkType) {
      case 'MEETING':
        exists = (await t.meeting.findUnique({ where: { id: targetId }, select: { id: true } })) !== null;
        break;
      case 'RECORDING':
        exists = (await t.recording.findUnique({ where: { id: targetId }, select: { id: true } })) !== null;
        break;
      case 'FILE':
        exists = (await t.file.findUnique({ where: { id: targetId }, select: { id: true } })) !== null;
        break;
      case 'MEDIA_SESSION':
        exists = (await t.mediaSession.findUnique({ where: { id: targetId }, select: { id: true } })) !== null;
        break;
      case 'SEALED_SESSION':
        exists = (await t.sealedSession.findUnique({ where: { id: targetId }, select: { id: true } })) !== null;
        break;
    }
    if (!exists) throw notFound('Link target not found');
  }
}

function notFound(message: string): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', message);
}
