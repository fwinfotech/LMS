import { HttpStatus, Inject, Injectable, Scope } from '@nestjs/common';
import type { MeetingDelegation, PrismaClient } from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { MeetingEvents } from '../audit/meeting-events.js';
import { AppException } from '../common/app.exception.js';
import { buildPage, pageLimit, type Page } from '../common/pagination.js';
import type { RequestActor } from '../common/request-actor.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type {
  CreateDelegationRequestDto,
  DelegationDto,
  ListDelegationsQueryDto,
} from './dto/delegations.dto.js';
import { toDelegationDto } from './meetings.mappers.js';

const HOST_CAPABLE_ROLES = new Set(['OWNER', 'ADMIN', 'HOST']);

/**
 * T084 — Assistant→Host scheduling delegation (FR-027, R5/C5). A live
 * (non-revoked) row lets an Assistant create/edit/cancel for a host; the grant
 * is privileged (MFA-gated by the guard via `meeting:delegate:manage`).
 */
@Injectable({ scope: Scope.REQUEST })
export class DelegationsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly tenantPrisma: TenantPrismaService,
    private readonly audit: AuditRecorder,
  ) {}

  async grant(
    actor: RequestActor,
    dto: CreateDelegationRequestDto,
  ): Promise<DelegationDto> {
    const orgId = this.tenantPrisma.organizationId;
    if (dto.hostAccountId === dto.assistantAccountId) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'host and assistant must be different accounts',
      );
    }

    // Both must be ACTIVE org members (else 404 — tenant invisibility).
    const hostMembership = await this.prisma.membership.findFirst({
      where: { organizationId: orgId, accountId: dto.hostAccountId, status: 'ACTIVE' },
    });
    const assistantMembership = await this.prisma.membership.findFirst({
      where: {
        organizationId: orgId,
        accountId: dto.assistantAccountId,
        status: 'ACTIVE',
      },
    });
    if (hostMembership === null || assistantMembership === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
    if (!HOST_CAPABLE_ROLES.has(hostMembership.role)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'The host must hold a host-capable role',
      );
    }

    // Idempotent: a live grant returns the existing one. A revoked grant for
    // the same pair is re-activated (the @@unique blocks a second row).
    const existing = await this.prisma.meetingDelegation.findUnique({
      where: {
        organizationId_hostAccountId_assistantAccountId: {
          organizationId: orgId,
          hostAccountId: dto.hostAccountId,
          assistantAccountId: dto.assistantAccountId,
        },
      },
    });
    if (existing !== null && existing.revokedAt === null) {
      return toDelegationDto(existing);
    }

    const row = await this.prisma.$transaction(async (tx) => {
      const delegation: MeetingDelegation =
        existing !== null
          ? await tx.meetingDelegation.update({
              where: { id: existing.id },
              data: { revokedAt: null, grantedByAccountId: actor.accountId },
            })
          : await tx.meetingDelegation.create({
              data: {
                organizationId: orgId,
                hostAccountId: dto.hostAccountId,
                assistantAccountId: dto.assistantAccountId,
                grantedByAccountId: actor.accountId,
              },
            });
      await this.audit.record(
        MeetingEvents.delegationGranted({
          organizationId: orgId,
          actorAccountId: actor.accountId,
          delegationId: delegation.id,
          hostAccountId: dto.hostAccountId,
          assistantAccountId: dto.assistantAccountId,
          correlationId: actor.correlationId,
        }),
        tx,
      );
      return delegation;
    });
    return toDelegationDto(row);
  }

  async list(
    actor: RequestActor,
    query: ListDelegationsQueryDto,
  ): Promise<Page<DelegationDto>> {
    const limit = pageLimit(query.limit);
    const role = actor.membership?.role;
    // Owner/Admin see all; others see only delegations involving themselves.
    const selfScope =
      role === 'OWNER' || role === 'ADMIN'
        ? {}
        : {
            OR: [
              { hostAccountId: actor.accountId },
              { assistantAccountId: actor.accountId },
            ],
          };
    const rows = await this.tenantPrisma.tenant.meetingDelegation.findMany({
      where: {
        ...selfScope,
        ...(query.hostAccountId !== undefined
          ? { hostAccountId: query.hostAccountId }
          : {}),
        ...(query.assistantAccountId !== undefined
          ? { assistantAccountId: query.assistantAccountId }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor !== undefined
        ? { cursor: { id: query.cursor }, skip: 1 }
        : {}),
    });
    return buildPage(rows, limit, toDelegationDto);
  }

  async revoke(actor: RequestActor, delegationId: string): Promise<void> {
    const orgId = this.tenantPrisma.organizationId;
    const row = await this.tenantPrisma.tenant.meetingDelegation.findUnique({
      where: { id: delegationId },
    });
    if (row === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
    if (row.revokedAt !== null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'INVALID_MEETING_STATE',
        'The delegation is already revoked (Article XII)',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.meetingDelegation.update({
        where: { id: row.id },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(
        MeetingEvents.delegationRevoked({
          organizationId: orgId,
          actorAccountId: actor.accountId,
          delegationId: row.id,
          hostAccountId: row.hostAccountId,
          assistantAccountId: row.assistantAccountId,
          correlationId: actor.correlationId,
        }),
        tx,
      );
    });
  }
}
