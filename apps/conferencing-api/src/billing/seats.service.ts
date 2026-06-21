import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import { correlationId } from '@repo/conferencing-domain';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { BillingEvents } from './billing-events.js';
import type {
  SeatGrantRevokedDto,
  SeatGrantViewDto,
  SeatsViewDto,
} from './dto/billing-views.dto.js';
import type { CreateSeatGrantDto } from './dto/create-seat-grant.dto.js';

/**
 * T024 — the SeatsService (US1). Owns the base seat count + temporary/seasonal
 * grants. Every write enforces the seat floor against the active-member count
 * (a reduction/revocation below it → 409 SEAT_FLOOR_BREACH, nothing changes) and
 * emits its typed seat.* event in the same transaction. Temporary grants expire
 * server-side (the sweeper).
 */
@Injectable()
export class SeatsService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
  ) {}

  /** GET — base + grants + allowance + active members. */
  async getSeats(): Promise<SeatsViewDto> {
    const orgId = this.tenantPrisma.organizationId;
    const subscription = await this.prisma.subscription.findUnique({
      where: { organizationId: orgId },
    });
    const baseSeats = subscription?.seats ?? 0;
    const grants = await this.prisma.vmSeatGrant.findMany({
      where: { organizationId: orgId, status: 'ACTIVE' },
      orderBy: { createdAt: 'desc' },
    });
    const activeMembers = await this.countActiveMembers(orgId);
    const grantSeats = grants.reduce((sum, g) => sum + g.seats, 0);
    return {
      baseSeats,
      seatAllowance: baseSeats + grantSeats,
      activeMembers,
      grants: grants.map((g) => this.toGrantView(g)),
    };
  }

  /** PUT — set the base seat count (seat-floor validated). */
  async updateSeats(seats: number, actorAccountId: string): Promise<SeatsViewDto> {
    const orgId = this.tenantPrisma.organizationId;
    const cid = correlationId();

    await this.prisma.$transaction(async (tx) => {
      const subscription = await this.requireSubscription(tx, orgId);
      const grantSeats = await this.sumActiveGrantSeats(tx, orgId);
      const activeMembers = await this.countActiveMembers(orgId);
      if (seats + grantSeats < activeMembers) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'SEAT_FLOOR_BREACH',
          `Reducing to ${seats} seats (allowance ${seats + grantSeats}) is below the active member count (${activeMembers}); free a seat first`,
          { details: { allowance: seats + grantSeats, activeMembers } },
        );
      }
      const oldSeats = subscription.seats;
      await tx.subscription.update({
        where: { organizationId: orgId },
        data: { seats },
      });
      await this.audit.record(
        BillingEvents.seatCountChanged({
          organizationId: orgId,
          actorAccountId,
          correlationId: cid,
          oldValue: { seats: oldSeats },
          newValue: { seats },
        }),
        tx,
      );
    });

    return this.getSeats();
  }

  /** POST — place a temporary grant (future expiresAt, seats >= 1). */
  async placeGrant(dto: CreateSeatGrantDto, actorAccountId: string): Promise<SeatGrantViewDto> {
    const orgId = this.tenantPrisma.organizationId;
    const cid = correlationId();
    const expiresAt = new Date(dto.expiresAt);
    if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'expiresAt must be a future date-time',
      );
    }

    const grant = await this.prisma.$transaction(async (tx) => {
      const subscription = await this.requireSubscription(tx, orgId);
      const created = await tx.vmSeatGrant.create({
        data: {
          organizationId: orgId,
          subscriptionId: subscription.id,
          type: 'TEMPORARY',
          status: 'ACTIVE',
          seats: dto.seats,
          expiresAt,
          ...(dto.reason !== undefined ? { reason: dto.reason } : {}),
          grantedByAccountId: actorAccountId,
          correlationId: cid,
        },
      });
      await this.audit.record(
        BillingEvents.seatGrantPlaced({
          organizationId: orgId,
          actorAccountId,
          correlationId: cid,
          grantId: created.id,
          newValue: {
            seats: created.seats,
            expiresAt: created.expiresAt?.toISOString() ?? null,
            type: 'TEMPORARY',
          },
        }),
        tx,
      );
      return created;
    });

    return this.toGrantView(grant);
  }

  /** DELETE — revoke an ACTIVE grant (seat-floor respected). */
  async revokeGrant(grantId: string, actorAccountId: string): Promise<SeatGrantRevokedDto> {
    const orgId = this.tenantPrisma.organizationId;
    const cid = correlationId();

    const revoked = await this.prisma.$transaction(async (tx) => {
      const grant = await tx.vmSeatGrant.findFirst({
        where: { id: grantId, organizationId: orgId },
      });
      if (grant === null) {
        throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Seat grant not found');
      }
      if (grant.status !== 'ACTIVE') {
        throw new AppException(
          HttpStatus.CONFLICT,
          'SEAT_GRANT_STATE_CONFLICT',
          `Grant is ${grant.status}; only an ACTIVE grant can be revoked`,
        );
      }

      const subscription = await this.requireSubscription(tx, orgId);
      const otherGrantSeats = (
        await tx.vmSeatGrant.findMany({
          where: { organizationId: orgId, status: 'ACTIVE', id: { not: grantId } },
          select: { seats: true },
        })
      ).reduce((sum, g) => sum + g.seats, 0);
      const activeMembers = await this.countActiveMembers(orgId);
      if (subscription.seats + otherGrantSeats < activeMembers) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'SEAT_FLOOR_BREACH',
          `Revoking this grant drops the allowance (${subscription.seats + otherGrantSeats}) below the active member count (${activeMembers})`,
          { details: { allowance: subscription.seats + otherGrantSeats, activeMembers } },
        );
      }

      const now = new Date();
      const row = await tx.vmSeatGrant.update({
        where: { id: grantId },
        data: {
          status: 'REVOKED',
          revokedAt: now,
          revokedByAccountId: actorAccountId,
        },
      });
      await this.audit.record(
        BillingEvents.seatGrantExpired({
          organizationId: orgId,
          actor: { actorType: 'ACCOUNT', actorAccountId },
          correlationId: cid,
          grantId,
          newValue: { status: 'REVOKED' },
        }),
        tx,
      );
      return row;
    });

    return {
      id: revoked.id,
      status: revoked.status,
      revokedAt: revoked.revokedAt?.toISOString() ?? null,
    };
  }

  private async requireSubscription(
    tx: {
      subscription: {
        findUnique: (a: {
          where: { organizationId: string };
        }) => Promise<{ id: string; seats: number } | null>;
      };
    },
    orgId: string,
  ): Promise<{ id: string; seats: number }> {
    const subscription = await tx.subscription.findUnique({
      where: { organizationId: orgId },
    });
    if (subscription === null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'INVALID_SUBSCRIPTION_STATE',
        'No subscription configured; choose a plan first',
      );
    }
    return subscription;
  }

  private async sumActiveGrantSeats(
    tx: {
      vmSeatGrant: {
        findMany: (a: {
          where: Record<string, unknown>;
          select: { seats: true };
        }) => Promise<{ seats: number }[]>;
      };
    },
    orgId: string,
  ): Promise<number> {
    const grants = await tx.vmSeatGrant.findMany({
      where: { organizationId: orgId, status: 'ACTIVE' },
      select: { seats: true },
    });
    return grants.reduce((sum, g) => sum + g.seats, 0);
  }

  private async countActiveMembers(orgId: string): Promise<number> {
    return this.prisma.membership.count({
      where: { organizationId: orgId, status: 'ACTIVE' },
    });
  }

  private toGrantView(g: {
    id: string;
    type: string;
    status: string;
    seats: number;
    startsAt: Date;
    expiresAt: Date | null;
    reason: string | null;
  }): SeatGrantViewDto {
    return {
      id: g.id,
      type: g.type,
      status: g.status,
      seats: g.seats,
      startsAt: g.startsAt.toISOString(),
      expiresAt: g.expiresAt?.toISOString() ?? null,
      reason: g.reason,
    };
  }
}
