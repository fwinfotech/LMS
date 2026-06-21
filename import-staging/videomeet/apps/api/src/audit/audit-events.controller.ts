import {
  Controller,
  Get,
  Header,
  HttpStatus,
  Inject,
  Param,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { AuditEvent, Prisma, PrismaClient } from '@repo/database';
import { AppException } from '../common/app.exception.js';
import { pageLimit } from '../common/pagination.js';
import type { ActorRequest } from '../common/request-actor.js';
import { PRISMA } from '../database/database.module.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { AuditChainService } from './audit-chain.service.js';
import { AuditEnricher } from './audit-enricher.service.js';
import { resolveRedactionProfile } from './audit-profile.js';
import { redactEventForViewer } from './audit-redaction.js';
import { resolveSessionKeys, sessionEventPredicate } from './audit-session.js';
import {
  AuditEventListResponseDto,
  AuditEventViewDto,
  AuditExportResponseDto,
  AuditViewQueryDto,
  ListAuditEventsQueryDto,
} from './dto/audit-events.dto.js';

/**
 * Feature 009 — the cross-feature audit explorer (generalized from the 001
 * identity-only list, contracts/audit-explorer.md). Reads go through the
 * tenant-scoped client (another org's events are unreachable by construction,
 * Article VII). Every returned item carries the chain `sequence` and is
 * redaction-aware (support → metadata only). NO write routes exist anywhere
 * under /audit/** — Auditor read-onlyness is structural (FR-024).
 */
@ApiTags('audit')
@Controller('orgs/:orgId/audit')
export class AuditEventsController {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly chain: AuditChainService,
    private readonly enricher: AuditEnricher,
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

  /** Builds the shared `where` for the explorer + export from the query. */
  private async buildWhere(
    query: ListAuditEventsQueryDto,
  ): Promise<Prisma.AuditEventWhereInput> {
    const targetOr =
      query.targetAccountId !== undefined
        ? await this.targetFilterFor(query.targetAccountId)
        : null;

    const sessionAnd: Prisma.AuditEventWhereInput[] = [];
    if (query.sessionRef !== undefined) {
      const keys = await resolveSessionKeys(
        this.tenantPrisma.tenant,
        query.sessionRef,
      );
      sessionAnd.push(sessionEventPredicate(query.sessionRef, keys));
    }
    if (query.meetingRef !== undefined) {
      // Events for a meeting: the meeting target, plus any session under it.
      const sessions = await this.tenantPrisma.tenant.mediaSession.findMany({
        where: { meetingId: query.meetingRef },
        select: { id: true },
      });
      const sessionIds = sessions.map((s) => s.id);
      sessionAnd.push({
        OR: [
          { targetType: 'Meeting', targetId: query.meetingRef },
          ...(sessionIds.length > 0
            ? [{ targetType: 'MediaSession', targetId: { in: sessionIds } }]
            : []),
        ],
      });
    }

    return {
      ...(query.action !== undefined && query.action.length > 0
        ? { action: { in: query.action } }
        : {}),
      ...(query.actorAccountId !== undefined
        ? { actorAccountId: query.actorAccountId }
        : {}),
      ...(query.actorGuestId !== undefined
        ? { actorGuestId: query.actorGuestId }
        : {}),
      ...(query.targetType !== undefined ? { targetType: query.targetType } : {}),
      ...(query.targetId !== undefined ? { targetId: query.targetId } : {}),
      ...(targetOr !== null ? { OR: targetOr } : {}),
      ...(sessionAnd.length > 0 ? { AND: sessionAnd } : {}),
      ...(query.from !== undefined || query.to !== undefined
        ? {
            createdAt: {
              ...(query.from !== undefined ? { gte: new Date(query.from) } : {}),
              ...(query.to !== undefined ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    };
  }

  // --- Identity-events subset (001 — public URL preserved) -------------------

  @OrgScoped()
  @RequirePermission('audit:read')
  @Get('identity-events')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Identity/access event history (newest first; org-scoped)' })
  @ApiOkResponse({ type: AuditEventListResponseDto })
  async listIdentity(
    @Req() request: ActorRequest,
    @Query() query: ListAuditEventsQueryDto,
  ): Promise<AuditEventListResponseDto> {
    return this.listEvents(request, query);
  }

  @OrgScoped()
  @RequirePermission('audit:read')
  @Get('identity-events/:eventId')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Single identity/access event (404 unknown/foreign)' })
  @ApiOkResponse({ type: AuditEventViewDto })
  async getIdentityOne(
    @Req() request: ActorRequest,
    @Param('eventId') eventId: string,
    @Query() viewQuery: AuditViewQueryDto,
  ): Promise<AuditEventViewDto> {
    return this.getEvent(request, eventId, viewQuery);
  }

  // --- Cross-feature explorer (US4/US6) --------------------------------------

  @OrgScoped()
  @RequirePermission('audit:read')
  @Get('events')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Cross-feature audit explorer (newest first; redacted by role; org-scoped)' })
  @ApiOkResponse({ type: AuditEventListResponseDto })
  async listEvents(
    @Req() request: ActorRequest,
    @Query() query: ListAuditEventsQueryDto,
  ): Promise<AuditEventListResponseDto> {
    const limit = pageLimit(query.limit);
    const where = await this.buildWhere(query);
    const rows = await this.tenantPrisma.tenant.auditEvent.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor !== undefined
        ? { cursor: { id: query.cursor }, skip: 1 }
        : {}),
    });

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const profile = resolveRedactionProfile(request, query.view);
    const items = (await this.enricher.enrich(page)).map((item) =>
      redactEventForViewer(item, profile),
    );
    const last = page[page.length - 1];
    return {
      items,
      nextCursor: hasMore && last !== undefined ? last.id : null,
    };
  }

  @OrgScoped()
  @RequirePermission('audit:read')
  @Get('events/export')
  @Header('Content-Disposition', 'attachment; filename="audit-events.json"')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Faithful filtered export anchored to the chain-verification result (a READ)' })
  @ApiOkResponse({ type: AuditExportResponseDto })
  async exportEvents(
    @Req() request: ActorRequest,
    @Query() query: ListAuditEventsQueryDto,
  ): Promise<AuditExportResponseDto> {
    const where = await this.buildWhere(query);
    const profile = resolveRedactionProfile(request, query.view);

    // Bounded internal paging — stream the full filtered set (no cursor param).
    const PAGE = 500;
    const all: AuditEvent[] = [];
    let cursor: string | undefined;
    for (;;) {
      const rows = await this.tenantPrisma.tenant.auditEvent.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: PAGE,
        ...(cursor !== undefined ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      if (rows.length === 0) break;
      all.push(...rows);
      const last = rows[rows.length - 1];
      if (rows.length < PAGE || last === undefined) break;
      cursor = last.id;
    }

    const events = (await this.enricher.enrich(all)).map((item) =>
      redactEventForViewer(item, profile),
    );
    const verification = await this.chain.verify(
      this.tenantPrisma.organizationId,
    );

    return {
      exportedAt: new Date().toISOString(),
      organizationId: this.tenantPrisma.organizationId,
      filter: this.filterEcho(query),
      verification,
      events,
    };
  }

  @OrgScoped()
  @RequirePermission('audit:read')
  @Get('events/:eventId')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Single cross-feature event (redacted; 404 unknown/foreign)' })
  @ApiOkResponse({ type: AuditEventViewDto })
  async getEvent(
    @Req() request: ActorRequest,
    @Param('eventId') eventId: string,
    @Query() viewQuery: AuditViewQueryDto,
  ): Promise<AuditEventViewDto> {
    const event = await this.tenantPrisma.tenant.auditEvent.findUnique({
      where: { id: eventId },
    });
    if (event === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
    const [view0] = await this.enricher.enrich([event]);
    if (view0 === undefined) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
    return redactEventForViewer(view0, resolveRedactionProfile(request, viewQuery.view));
  }

  /** Echoes the applied filter into the export envelope (metadata only). */
  private filterEcho(query: ListAuditEventsQueryDto): Record<string, unknown> {
    const echo: Record<string, unknown> = {};
    if (query.action !== undefined) echo['action'] = query.action;
    if (query.actorAccountId !== undefined) echo['actorAccountId'] = query.actorAccountId;
    if (query.actorGuestId !== undefined) echo['actorGuestId'] = query.actorGuestId;
    if (query.sessionRef !== undefined) echo['sessionRef'] = query.sessionRef;
    if (query.meetingRef !== undefined) echo['meetingRef'] = query.meetingRef;
    if (query.targetType !== undefined) echo['targetType'] = query.targetType;
    if (query.targetId !== undefined) echo['targetId'] = query.targetId;
    if (query.targetAccountId !== undefined) echo['targetAccountId'] = query.targetAccountId;
    if (query.from !== undefined) echo['from'] = query.from;
    if (query.to !== undefined) echo['to'] = query.to;
    return echo;
  }
}
