import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  LegalHoldScopeType,
  LegalHoldStatus,
  RetentionDataClass,
  type LegalHold,
  type Prisma,
  type PrismaClient,
} from '@repo/database';
import { correlationId } from '@repo/shared';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import { buildPage, pageLimit, type Page } from '../common/pagination.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { AdminEvents } from './admin-events.js';
import type {
  LegalHoldDto,
  LegalHoldListDto,
  ListLegalHoldsQueryDto,
  LiftLegalHoldDto,
  PlaceLegalHoldDto,
} from './dto/legal-holds.dto.js';

/**
 * T033 — the legal-hold administration service (US5; FR-012…FR-015/FR-028). Places /
 * lifts a hold that SUPPRESSES retention deletion, flipping the EXISTING per-row
 * `legalHold` columns (ChatMessage/Recording/File) the data-class sweeps already
 * exclude — so a held item is not deleted even past retention until the hold is lifted
 * (the hold wins while active).
 *
 * - `place` validates the scope belongs to the acting org (foreign/unknown → 404),
 *   upserts the ACTIVE hold idempotently (re-place returns the existing row), flips the
 *   in-scope columns, and emits `admin.legal_hold.placed` — all in one transaction.
 * - `lift` loads the hold (foreign/unknown → 404; already LIFTED → 409
 *   LEGAL_HOLD_CONFLICT, never coerced), sets LIFTED, UNFLIPS the columns only if no
 *   other ACTIVE hold covers the row, and emits `admin.legal_hold.lifted` — all in-tx.
 *
 * The column flip is the ONLY write to the owning features' tables and touches ONLY
 * the existing `legalHold` boolean. Attendance/audit-log holds record preservation
 * (the never-due / append-only defaults already preserve those classes).
 */
@Injectable()
export class LegalHoldsService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
  ) {}

  /** List the org's holds (newest-first, cursor-paged, filtered) via the tenant client. */
  async list(query: ListLegalHoldsQueryDto): Promise<LegalHoldListDto> {
    const limit = pageLimit(query.limit);
    const where: Prisma.LegalHoldWhereInput = {
      ...(query.dataClass !== undefined
        ? { dataClass: query.dataClass as RetentionDataClass }
        : {}),
      ...(query.status !== undefined
        ? { status: query.status as LegalHoldStatus }
        : {}),
      ...(query.scopeType !== undefined
        ? { scopeType: query.scopeType as LegalHoldScopeType }
        : {}),
      ...(query.scopeId !== undefined ? { scopeId: query.scopeId } : {}),
    };
    const rows = await this.tenantPrisma.tenant.legalHold.findMany({
      where,
      orderBy: [{ placedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor !== undefined
        ? { cursor: { id: query.cursor }, skip: 1 }
        : {}),
    });
    const page: Page<LegalHoldDto> = buildPage(rows, limit, (row) => this.toDto(row));
    return { items: page.items, nextCursor: page.nextCursor };
  }

  /** Place a hold (idempotent on the ACTIVE scope) + flip columns + audit, in-tx. */
  async place(dto: PlaceLegalHoldDto, actorAccountId: string): Promise<LegalHoldDto> {
    const orgId = this.tenantPrisma.organizationId;
    await this.assertScopeBelongsToOrg(orgId, dto.scopeType, dto.scopeId);
    const cid = correlationId();

    const saved = await this.prisma.$transaction(async (tx) => {
      // Idempotent: re-placing an already-ACTIVE hold returns the existing row.
      const existing = await tx.legalHold.findUnique({
        where: {
          organizationId_dataClass_scopeType_scopeId_status: {
            organizationId: orgId,
            dataClass: dto.dataClass as RetentionDataClass,
            scopeType: dto.scopeType as LegalHoldScopeType,
            scopeId: dto.scopeId,
            status: 'ACTIVE',
          },
        },
      });
      if (existing !== null) return existing;

      const hold = await tx.legalHold.create({
        data: {
          organizationId: orgId,
          dataClass: dto.dataClass as RetentionDataClass,
          scopeType: dto.scopeType as LegalHoldScopeType,
          scopeId: dto.scopeId,
          status: 'ACTIVE',
          reason: dto.reason ?? null,
          placedByAccountId: actorAccountId,
          correlationId: cid,
        },
      });

      // Flip the in-scope per-row `legalHold` columns the sweeper reads.
      await this.setHoldColumns(tx, orgId, dto.dataClass, dto.scopeType, dto.scopeId, true);

      await this.audit.record(
        AdminEvents.legalHoldPlaced({
          organizationId: orgId,
          actorAccountId,
          correlationId: cid,
          holdId: hold.id,
          dataClass: dto.dataClass,
          scopeType: dto.scopeType,
          scopeId: dto.scopeId,
        }),
        tx,
      );
      return hold;
    });

    return this.toDto(saved);
  }

  /** Lift a hold + unflip columns (only if no other ACTIVE hold covers the row) + audit. */
  async lift(
    holdId: string,
    dto: LiftLegalHoldDto,
    actorAccountId: string,
  ): Promise<LegalHoldDto> {
    const orgId = this.tenantPrisma.organizationId;
    const cid = correlationId();

    // Foreign/unknown id → 404 via the tenant client (cross-tenant indistinguishable).
    const hold = await this.tenantPrisma.tenant.legalHold.findUnique({
      where: { id: holdId },
    });
    if (hold === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Legal hold not found');
    }
    if (hold.status === 'LIFTED') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'LEGAL_HOLD_CONFLICT',
        'The hold is already lifted',
      );
    }

    const saved = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.legalHold.update({
        where: { id: holdId },
        data: {
          status: 'LIFTED',
          liftedAt: new Date(),
          liftedByAccountId: actorAccountId,
          ...(dto.reason !== undefined ? { reason: dto.reason } : {}),
        },
      });

      // Unflip only if no OTHER ACTIVE hold still covers the same scope row.
      const stillHeld = await tx.legalHold.count({
        where: {
          organizationId: orgId,
          dataClass: hold.dataClass,
          scopeType: hold.scopeType,
          scopeId: hold.scopeId,
          status: 'ACTIVE',
          id: { not: holdId },
        },
      });
      if (stillHeld === 0) {
        await this.setHoldColumns(
          tx,
          orgId,
          hold.dataClass,
          hold.scopeType,
          hold.scopeId,
          false,
        );
      }

      await this.audit.record(
        AdminEvents.legalHoldLifted({
          organizationId: orgId,
          actorAccountId,
          correlationId: cid,
          holdId,
        }),
        tx,
      );
      return updated;
    });

    return this.toDto(saved);
  }

  /**
   * Flip the per-row `legalHold` columns for CHAT/RECORDING/FILE. SESSION scope keys on
   * the mediaSessionId (chat + recording denormalize it); FILE scope keys on the fileId.
   * ATTENDANCE/AUDIT_LOG have no per-row flip (the never-due / append-only defaults
   * already preserve them) — the hold ROW records the preservation.
   */
  private async setHoldColumns(
    tx: Prisma.TransactionClient,
    organizationId: string,
    dataClass: PlaceLegalHoldDto['dataClass'],
    scopeType: PlaceLegalHoldDto['scopeType'],
    scopeId: string,
    legalHold: boolean,
  ): Promise<void> {
    if (dataClass === 'RECORDING' && scopeType === 'SESSION') {
      await tx.recording.updateMany({
        where: { organizationId, mediaSessionId: scopeId },
        data: { legalHold },
      });
    } else if (dataClass === 'CHAT' && scopeType === 'SESSION') {
      await tx.chatMessage.updateMany({
        where: { organizationId, mediaSessionId: scopeId },
        data: { legalHold },
      });
    } else if (dataClass === 'FILE' && scopeType === 'FILE') {
      await tx.file.updateMany({
        where: { organizationId, id: scopeId },
        data: { legalHold },
      });
    }
    // CHAT/FILE under a non-natural scope, ATTENDANCE, AUDIT_LOG: no per-row column —
    // the hold row alone records the preservation intent.
  }

  /**
   * Validate the scope id belongs to the acting org THROUGH the tenant client — a
   * foreign/unknown SESSION (mediaSessionId) or FILE (fileId) is indistinguishable from
   * nonexistent (404; tenant isolation, FR-030).
   */
  private async assertScopeBelongsToOrg(
    organizationId: string,
    scopeType: PlaceLegalHoldDto['scopeType'],
    scopeId: string,
  ): Promise<void> {
    void organizationId;
    if (scopeType === 'SESSION') {
      const session = await this.tenantPrisma.tenant.mediaSession.findUnique({
        where: { id: scopeId },
        select: { id: true },
      });
      if (session === null) {
        throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Session not found');
      }
      return;
    }
    const file = await this.tenantPrisma.tenant.file.findUnique({
      where: { id: scopeId },
      select: { id: true },
    });
    if (file === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'File not found');
    }
  }

  private toDto(row: LegalHold): LegalHoldDto {
    return {
      id: row.id,
      dataClass: row.dataClass,
      scopeType: row.scopeType,
      scopeId: row.scopeId,
      status: row.status,
      reason: row.reason,
      placedByAccountId: row.placedByAccountId,
      placedAt: row.placedAt.toISOString(),
      liftedByAccountId: row.liftedByAccountId,
      liftedAt: row.liftedAt === null ? null : row.liftedAt.toISOString(),
    };
  }
}
