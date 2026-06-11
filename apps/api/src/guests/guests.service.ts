import { HttpStatus, Inject, Injectable, Scope } from '@nestjs/common';
import type { GuestIdentity, PrismaClient } from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { IdentityEvents } from '../audit/identity-access-events.js';
import { TokenService } from '../auth/token.service.js';
import { AppException } from '../common/app.exception.js';
import type { RequestActor } from '../common/request-actor.js';
import { buildPage, pageLimit, type Page } from '../common/pagination.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type {
  GuestAuthorizationViewDto,
  GuestIdentityViewDto,
  ListGuestIdentitiesQueryDto,
} from './dto/guests.dto.js';

function toGuestIdentityView(row: GuestIdentity): GuestIdentityViewDto {
  return {
    id: row.id,
    displayName: row.displayName,
    meetingRef: row.meetingRef,
    joinAuthorizationId: row.joinAuthorizationId,
    createdAt: row.createdAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    kind: 'guest',
  };
}

/**
 * T063 — org-scoped guest surfaces (research R3). HOST actors operate in
 * "own" scope (FR-015): they see and revoke only authorizations they created
 * — enforced as query-level filters at the data-access layer (research R8).
 */
@Injectable({ scope: Scope.REQUEST })
export class GuestsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly tenantPrisma: TenantPrismaService,
    private readonly tokens: TokenService,
    private readonly audit: AuditRecorder,
  ) {}

  async createAuthorization(
    actor: RequestActor,
    meetingRef: string,
    expiresAt: Date,
  ): Promise<{ authorization: GuestAuthorizationViewDto; joinToken: string }> {
    const orgId = this.tenantPrisma.organizationId;
    if (expiresAt <= new Date()) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'expiresAt must be in the future',
      );
    }

    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.guestJoinAuthorization.create({
        data: {
          organizationId: orgId,
          meetingRef,
          createdByAccountId: actor.accountId,
          expiresAt,
        },
      });
      await this.audit.record(
        IdentityEvents.guestAuthorizationCreated({
          actorAccountId: actor.accountId,
          organizationId: orgId,
          authorizationId: created.id,
          meetingRef,
          expiresAt,
          correlationId: actor.correlationId,
        }),
        tx,
      );
      return created;
    });

    const joinToken = await this.tokens.signGuestJoinToken(
      { jti: row.id, org: orgId, meetingRef },
      expiresAt,
    );
    return {
      authorization: {
        id: row.id,
        meetingRef: row.meetingRef,
        expiresAt: row.expiresAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
      },
      joinToken,
    };
  }

  async revokeAuthorization(
    actor: RequestActor,
    authorizationId: string,
  ): Promise<void> {
    const orgId = this.tenantPrisma.organizationId;
    const row = await this.tenantPrisma.tenant.guestJoinAuthorization.findUnique(
      { where: { id: authorizationId } },
    );
    // HOST own-scope: another host's authorization is invisible (404).
    if (
      row === null ||
      (actor.membership?.role === 'HOST' &&
        row.createdByAccountId !== actor.accountId)
    ) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'NOT_FOUND',
        'Resource not found',
      );
    }
    if (row.revokedAt !== null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'GUEST_AUTHORIZATION_REVOKED',
        'The authorization is already revoked (Article XII)',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.guestJoinAuthorization.update({
        where: { id: row.id },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(
        IdentityEvents.guestAuthorizationRevoked({
          actorAccountId: actor.accountId,
          organizationId: orgId,
          authorizationId: row.id,
          correlationId: actor.correlationId,
        }),
        tx,
      );
    });
  }

  async listIdentities(
    actor: RequestActor,
    query: ListGuestIdentitiesQueryDto,
  ): Promise<Page<GuestIdentityViewDto>> {
    const limit = pageLimit(query.limit);
    const rows = await this.tenantPrisma.tenant.guestIdentity.findMany({
      where: {
        ...(query.meetingRef !== undefined
          ? { meetingRef: query.meetingRef }
          : {}),
        // HOST own-scope (FR-015): only guests of authorizations they created.
        ...(actor.membership?.role === 'HOST'
          ? {
              joinAuthorization: {
                createdByAccountId: actor.accountId,
              },
            }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor !== undefined
        ? { cursor: { id: query.cursor }, skip: 1 }
        : {}),
    });
    return buildPage(rows, limit, toGuestIdentityView);
  }

  /**
   * Org-mediated guest erasure (FR-042, C7). No HTTP surface in 001 — the
   * org-facing console arrives with feature 014 (recorded deferral); the
   * capability and audit event exist so rights requests can be honored.
   */
  async eraseGuestIdentity(
    actor: RequestActor,
    guestIdentityId: string,
  ): Promise<void> {
    const orgId = this.tenantPrisma.organizationId;
    const guest = await this.tenantPrisma.tenant.guestIdentity.findUnique({
      where: { id: guestIdentityId },
    });
    if (guest === null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'NOT_FOUND',
        'Resource not found',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.guestIdentity.update({
        where: { id: guest.id },
        data: { displayName: 'Erased guest', erasedAt: new Date() },
      });
      await this.audit.record(
        IdentityEvents.guestErased({
          actorAccountId: actor.accountId,
          organizationId: orgId,
          guestId: guest.id,
          correlationId: actor.correlationId,
        }),
        tx,
      );
    });
  }
}
