import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  UseFilters,
  UseGuards,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { type Pool,withTransaction } from '@repo/novaflow-database';
import { EntitlementDeniedError, envelope, ForbiddenError, NotFoundError, ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { atLeast } from '@repo/permissions';
import { buildShareScopeIds, generateToken, isShareKind, parseFormDef } from '@repo/sharing';

import type { AuditPort } from '../shared/audit-port';
import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { policyPrincipal } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { AUDIT_PORT, ENTITLEMENT_GATE, NOVAFLOW_POOL } from '../workspace.tokens';
import { ShareContext } from './share-context';

/** Narrow entitlement-flag port (the monetization EntitlementService, hasFlag only) for the embed gate. */
interface EntitlementGate {
  hasFlag(workspaceId: string, flag: 'marketplace'): Promise<boolean>;
}

/**
 * Authed share CRUD (055), ported from `share-routes.ts`. Create a public_read | guest | intake | embed
 * share with a leak-proof node scope built EXCLUSIVELY via ShareScope.forShare (a node the sharer cannot
 * read is silently dropped; an empty effective scope is a typed 422). Embeds are plan-gated (FR-026) via
 * the monetization ENTITLEMENT_GATE — allowed only when the workspace has the `marketplace` entitlement,
 * else ENTITLEMENT_DENIED (PLAN_REQUIRED). List/get/revoke gated at member; revoke is owner-or-admin. The
 * PUBLIC token routes live in PublicShareController.
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class ShareController {
  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(ShareContext) private readonly ctx: ShareContext,
    @Inject(ENTITLEMENT_GATE) private readonly entitlements: EntitlementGate,
  ) {}

  @Post('v1/shares')
  @HttpCode(201)
  async create(
    @CurrentPrincipal() p: Principal,
    @Body() body: { kind?: string; nodeIds?: string[]; query?: string; expiresAt?: string; targetType?: string; fields?: unknown[]; workflowId?: string },
  ) {
    if (!atLeast(p.role, 'member')) throw new ForbiddenError(`Role '${p.role}' may not create shares`, { role: p.role });
    if (!isShareKind(body?.kind ?? '')) throw new ValidationFailedError('Invalid share kind', { kind: body?.kind });
    const kind = body.kind as 'public_read' | 'guest' | 'intake' | 'embed';

    // Embeds are plan-gated (FR-026): allowed only when the workspace carries the `marketplace` entitlement
    // (mirrors the Fastify gate), else ENTITLEMENT_DENIED (PLAN_REQUIRED) before anything is created.
    if (kind === 'embed' && !(await this.entitlements.hasFlag(p.workspaceId, 'marketplace'))) {
      throw new EntitlementDeniedError('Your plan does not include public embeds', { entitlement: 'public_embeds', reason: 'PLAN_REQUIRED' });
    }

    const candidateIds = body.nodeIds ?? [];
    let scopeNodeIds: string[] = [];
    if (candidateIds.length > 0) {
      const loaded = await this.ctx.loadReadableNodeRefs(p.workspaceId, candidateIds);
      scopeNodeIds = buildShareScopeIds(policyPrincipal(p), this.ctx.policy, loaded);
    } else if (kind === 'public_read' || kind === 'guest') {
      throw new ValidationFailedError('A share must scope at least one node', { reason: 'EMPTY_SCOPE' });
    }

    const token = generateToken();
    const created = await withTransaction(this.pool, async (client) => {
      const share = await this.ctx.shares.create(
        {
          workspaceId: p.workspaceId,
          kind,
          token,
          createdBy: p.accountId,
          scope: { nodeIds: scopeNodeIds, ...(body.query ? { query: body.query } : {}) },
          expiresAt: body.expiresAt ?? null,
        },
        client,
      );
      if (kind === 'intake') {
        const def = parseFormDef(body.targetType, { fields: body.fields ?? [] });
        await this.ctx.intakeForms.create(
          { workspaceId: p.workspaceId, shareId: share.id, targetType: def.targetType, fieldMap: { fields: def.fields }, workflowId: body.workflowId ?? null, published: true },
          client,
        );
      }
      await this.audit.append(client, {
        workspaceId: p.workspaceId,
        actorId: p.accountId,
        action: kind === 'guest' ? 'share.guest_invited' : 'share.created',
        target: share.id,
        payload: { kind, scope: scopeNodeIds, expiresAt: body.expiresAt ?? null },
      });
      return share;
    });
    return envelope(created);
  }

  @Get('v1/shares')
  async list(@CurrentPrincipal() p: Principal) {
    if (!atLeast(p.role, 'member')) throw new ForbiddenError('You may not list shares', { role: p.role });
    return envelope(await this.ctx.shares.listForWorkspace(p.workspaceId));
  }

  @Get('v1/shares/:id')
  async get(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    if (!atLeast(p.role, 'member')) throw new ForbiddenError('You may not read shares', { role: p.role });
    const share = await this.ctx.shares.getById(p.workspaceId, id);
    if (!share) throw new NotFoundError(`Share ${id} not found`, { id });
    return envelope(share);
  }

  @Delete('v1/shares/:id')
  @HttpCode(204)
  async revoke(@CurrentPrincipal() p: Principal, @Param('id') id: string): Promise<void> {
    const share = await this.ctx.shares.getById(p.workspaceId, id);
    if (!share) throw new NotFoundError(`Share ${id} not found`, { id });
    const isOwner = share.createdBy != null && share.createdBy === p.accountId;
    if (!isOwner && !atLeast(p.role, 'org_admin')) {
      throw new ForbiddenError('You may not revoke this share', { role: p.role, share: id });
    }
    await withTransaction(this.pool, async (client) => {
      await this.ctx.shares.revoke(p.workspaceId, id, client);
      await this.audit.append(client, { workspaceId: p.workspaceId, actorId: p.accountId, action: 'share.revoked', target: id, payload: {} });
    });
  }
}
