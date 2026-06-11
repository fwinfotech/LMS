import {
  Controller,
  Get,
  HttpStatus,
  Inject,
  Param,
  Query,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { AuditEvent, PrismaClient } from '@repo/database';
import { AppException } from '../common/app.exception.js';
import { pageLimit } from '../common/pagination.js';
import { PRISMA } from '../database/database.module.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import {
  AuditEventListResponseDto,
  AuditEventViewDto,
  ListAuditEventsQueryDto,
} from './dto/audit-events.dto.js';

/**
 * T098 — read-only audit consumption surface (US7, contracts/audit-events.md).
 * Reads go through the tenant-scoped client (another org's events are
 * unreachable by construction). NO write routes exist anywhere under
 * /audit/** — Auditor read-onlyness is structural (US7-AS4).
 */
@ApiTags('audit')
@Controller('orgs/:orgId/audit/identity-events')
export class AuditEventsController {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
  ) {}

  /** Resolves the targetAccountId convenience filter to concrete target ids. */
  private async targetFilterFor(accountId: string) {
    const tenant = this.tenantPrisma.tenant;
    const account = await this.prisma.account.findUnique({
      where: { id: accountId },
      select: { email: true },
    });
    const memberships = await tenant.membership.findMany({
      where: { accountId },
      select: { id: true },
    });
    const invitations = await tenant.invitation.findMany({
      where: {
        OR: [
          { acceptedByAccountId: accountId },
          ...(account !== null ? [{ email: account.email }] : []),
        ],
      },
      select: { id: true },
    });
    return [
      { targetType: 'Account', targetId: accountId },
      ...(memberships.length > 0
        ? [
            {
              targetType: 'Membership',
              targetId: { in: memberships.map((m) => m.id) },
            },
          ]
        : []),
      ...(invitations.length > 0
        ? [
            {
              targetType: 'Invitation',
              targetId: { in: invitations.map((i) => i.id) },
            },
          ]
        : []),
    ];
  }

  private async enrich(events: AuditEvent[]): Promise<AuditEventViewDto[]> {
    const accountIds = new Set<string>();
    const guestIds = new Set<string>();
    const membershipIds = new Set<string>();
    for (const event of events) {
      if (event.actorAccountId !== null) accountIds.add(event.actorAccountId);
      if (event.actorGuestId !== null) guestIds.add(event.actorGuestId);
      if (event.targetType === 'Account' && event.targetId !== null) {
        accountIds.add(event.targetId);
      }
      if (event.targetType === 'Membership' && event.targetId !== null) {
        membershipIds.add(event.targetId);
      }
      if (event.targetType === 'GuestIdentity' && event.targetId !== null) {
        guestIds.add(event.targetId);
      }
    }

    const memberships =
      membershipIds.size > 0
        ? await this.tenantPrisma.tenant.membership.findMany({
            where: { id: { in: [...membershipIds] } },
            select: { id: true, accountId: true },
          })
        : [];
    for (const membership of memberships) accountIds.add(membership.accountId);
    const membershipAccount = new Map(
      memberships.map((m) => [m.id, m.accountId]),
    );

    const accounts =
      accountIds.size > 0
        ? await this.prisma.account.findMany({
            where: { id: { in: [...accountIds] } },
            select: { id: true, displayName: true, erasedAt: true },
          })
        : [];
    // Erased accounts already read "Erased user" (anonymized at erasure — C7).
    const accountName = new Map(accounts.map((a) => [a.id, a.displayName]));

    const guests =
      guestIds.size > 0
        ? await this.tenantPrisma.tenant.guestIdentity.findMany({
            where: { id: { in: [...guestIds] } },
            select: { id: true, displayName: true },
          })
        : [];
    const guestName = new Map(guests.map((g) => [g.id, g.displayName]));

    return events.map((event) => {
      const actor: AuditEventViewDto['actor'] =
        event.actorType === 'GUEST'
          ? {
              type: 'GUEST',
              kind: 'guest',
              ...(event.actorGuestId !== null
                ? {
                    guestId: event.actorGuestId,
                    ...(guestName.has(event.actorGuestId)
                      ? { displayName: guestName.get(event.actorGuestId) as string }
                      : {}),
                  }
                : {}),
            }
          : event.actorType === 'SYSTEM'
            ? { type: 'SYSTEM', kind: 'system' }
            : {
                type: 'ACCOUNT',
                kind: 'member',
                ...(event.actorAccountId !== null
                  ? {
                      accountId: event.actorAccountId,
                      ...(accountName.has(event.actorAccountId)
                        ? {
                            displayName: accountName.get(
                              event.actorAccountId,
                            ) as string,
                          }
                        : {}),
                    }
                  : {}),
              };

      let target: AuditEventViewDto['target'] = null;
      if (event.targetType !== null && event.targetId !== null) {
        const targetAccountId =
          event.targetType === 'Account'
            ? event.targetId
            : (membershipAccount.get(event.targetId) ?? undefined);
        const displayName =
          event.targetType === 'GuestIdentity'
            ? guestName.get(event.targetId)
            : targetAccountId !== undefined
              ? accountName.get(targetAccountId)
              : undefined;
        target = {
          type: event.targetType,
          id: event.targetId,
          ...(targetAccountId !== undefined &&
          event.targetType !== 'Account'
            ? { accountId: targetAccountId }
            : event.targetType === 'Account'
              ? { accountId: event.targetId }
              : {}),
          ...(displayName !== undefined ? { displayName } : {}),
        };
      }

      return {
        id: event.id,
        action: event.action,
        actor,
        target,
        oldValue: (event.oldValue as Record<string, unknown> | null) ?? null,
        newValue: (event.newValue as Record<string, unknown> | null) ?? null,
        correlationId: event.correlationId,
        createdAt: event.createdAt.toISOString(),
      };
    });
  }

  @OrgScoped()
  @RequirePermission('audit:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Identity/access event history (newest first; org-scoped by construction)' })
  @ApiOkResponse({ type: AuditEventListResponseDto })
  async list(
    @Query() query: ListAuditEventsQueryDto,
  ): Promise<AuditEventListResponseDto> {
    const limit = pageLimit(query.limit);

    const targetOr =
      query.targetAccountId !== undefined
        ? await this.targetFilterFor(query.targetAccountId)
        : null;

    const rows = await this.tenantPrisma.tenant.auditEvent.findMany({
      where: {
        ...(query.action !== undefined && query.action.length > 0
          ? { action: { in: query.action } }
          : {}),
        ...(query.actorAccountId !== undefined
          ? { actorAccountId: query.actorAccountId }
          : {}),
        ...(query.targetType !== undefined
          ? { targetType: query.targetType }
          : {}),
        ...(query.targetId !== undefined ? { targetId: query.targetId } : {}),
        ...(targetOr !== null ? { OR: targetOr } : {}),
        ...(query.from !== undefined || query.to !== undefined
          ? {
              createdAt: {
                ...(query.from !== undefined
                  ? { gte: new Date(query.from) }
                  : {}),
                ...(query.to !== undefined ? { lte: new Date(query.to) } : {}),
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

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const items = await this.enrich(page);
    const last = page[page.length - 1];
    return {
      items,
      nextCursor: hasMore && last !== undefined ? last.id : null,
    };
  }

  @OrgScoped()
  @RequirePermission('audit:read')
  @Get(':eventId')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Single event (404 unknown/foreign)' })
  @ApiOkResponse({ type: AuditEventViewDto })
  async getOne(
    @Param('eventId') eventId: string,
  ): Promise<AuditEventViewDto> {
    const event = await this.tenantPrisma.tenant.auditEvent.findUnique({
      where: { id: eventId },
    });
    if (event === null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'NOT_FOUND',
        'Resource not found',
      );
    }
    const [view] = await this.enrich([event]);
    if (view === undefined) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'NOT_FOUND',
        'Resource not found',
      );
    }
    return view;
  }
}
