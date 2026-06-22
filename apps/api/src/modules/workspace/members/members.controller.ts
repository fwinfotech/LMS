import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  UseFilters,
  UseGuards,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { mintInvitation } from '@repo/auth';
import type { GraphService } from '@repo/graph-core';
import type { Pool } from '@repo/novaflow-database';
import { ConflictError, envelope, ForbiddenError, NotFoundError, ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { canAssignRole, isRole, type MembershipRepository, type Role } from '@repo/permissions';

import type { AuditPort } from '../shared/audit-port';
import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { assertRole } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { AUDIT_PORT, GRAPH_SERVICE, NOVAFLOW_POOL, WORKSPACE_MEMBERSHIPS } from '../workspace.tokens';

interface InviteProps {
  email: string;
  role: Role;
  tokenDigest: string;
  status: 'pending' | 'accepted' | 'revoked';
}

/**
 * Member & invitation management (US4), ported from `routes-members.ts`. List/role-change/remove/invite are
 * gated on member:manage / role:manage; role grants are capped at the actor's own authority (FR-021); the
 * last org_owner can never be demoted or removed (INV-LAST-OWNER, FR-025). Invitations are single-use,
 * email-bound `Invitation` nodes. The public accept route lives in InviteAcceptController.
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class MembersController {
  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    @Inject(GRAPH_SERVICE) private readonly graph: GraphService,
    @Inject(WORKSPACE_MEMBERSHIPS) private readonly memberships: MembershipRepository,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
  ) {}

  private assertWorkspace(paramId: string, principalWs: string): void {
    if (paramId !== principalWs) throw new NotFoundError('Workspace not found');
  }

  private async ownerCount(workspaceId: string): Promise<number> {
    const { rows } = await this.pool.query<{ n: string }>(
      `SELECT count(*)::int AS n FROM workspace_members WHERE workspace_id = $1 AND role = 'org_owner'`,
      [workspaceId],
    );
    return Number(rows[0]?.n ?? 0);
  }

  @Get('v1/workspaces/:id/members')
  async list(@CurrentPrincipal() p: Principal, @Param('id') workspaceId: string) {
    this.assertWorkspace(workspaceId, p.workspaceId);
    assertRole(p, 'member:manage');
    return envelope(await this.memberships.listMembers(workspaceId));
  }

  @Patch('v1/workspaces/:id/members/:accountId')
  async changeRole(
    @CurrentPrincipal() p: Principal,
    @Param('id') workspaceId: string,
    @Param('accountId') accountId: string,
    @Body() body: { role?: string },
  ) {
    this.assertWorkspace(workspaceId, p.workspaceId);
    assertRole(p, 'role:manage');
    if (!body || !isRole(body.role ?? '')) throw new ValidationFailedError(`Unknown role '${body?.role}'`, { role: body?.role });
    const targetRole = body.role as Role;
    if (!canAssignRole(p.role, targetRole)) {
      throw new ForbiddenError('Cannot assign a role above your own authority', { actor: p.role, target: targetRole });
    }
    const current = await this.memberships.getRole(workspaceId, accountId);
    if (!current) throw new NotFoundError('Member not found');
    if (current === 'org_owner' && targetRole !== 'org_owner' && (await this.ownerCount(workspaceId)) <= 1) {
      throw new ConflictError('Cannot demote the last org_owner', { accountId });
    }
    await this.pool.query(`UPDATE workspace_members SET role = $3 WHERE workspace_id = $1 AND account_id = $2`, [
      workspaceId,
      accountId,
      targetRole,
    ]);
    await this.audit.append(this.pool, {
      workspaceId,
      actorId: p.accountId,
      action: 'member.role_change',
      target: accountId,
      payload: { from: current, to: targetRole },
    });
    return envelope({ accountId, workspaceId, role: targetRole });
  }

  @Delete('v1/workspaces/:id/members/:accountId')
  @HttpCode(204)
  async remove(
    @CurrentPrincipal() p: Principal,
    @Param('id') workspaceId: string,
    @Param('accountId') accountId: string,
  ): Promise<void> {
    this.assertWorkspace(workspaceId, p.workspaceId);
    assertRole(p, 'member:manage');
    const current = await this.memberships.getRole(workspaceId, accountId);
    if (!current) throw new NotFoundError('Member not found');
    if (current === 'org_owner' && (await this.ownerCount(workspaceId)) <= 1) {
      throw new ConflictError('Cannot remove the last org_owner', { accountId });
    }
    await this.pool.query(`DELETE FROM workspace_members WHERE workspace_id = $1 AND account_id = $2`, [
      workspaceId,
      accountId,
    ]);
    await this.audit.append(this.pool, {
      workspaceId,
      actorId: p.accountId,
      action: 'member.remove',
      target: accountId,
    });
  }

  @Post('v1/workspaces/:id/invites')
  @HttpCode(201)
  async invite(@CurrentPrincipal() p: Principal, @Param('id') workspaceId: string, @Body() body: { email?: string; role?: string }) {
    this.assertWorkspace(workspaceId, p.workspaceId);
    assertRole(p, 'member:manage');
    if (!body?.email || body.email.length < 3) throw new ValidationFailedError('A valid email is required', { field: 'email' });
    if (!isRole(body.role ?? '')) throw new ValidationFailedError(`Unknown role '${body?.role}'`, { role: body?.role });
    const inviteRole = body.role as Role;
    if (!canAssignRole(p.role, inviteRole)) {
      throw new ForbiddenError('Cannot invite at a role above your own authority', { actor: p.role, target: inviteRole });
    }
    const minted = mintInvitation();
    const props: InviteProps = { email: body.email.trim().toLowerCase(), role: inviteRole, tokenDigest: minted.tokenDigest, status: 'pending' };
    const node = await this.graph.createNode({
      workspaceId,
      type: 'Invitation',
      properties: props as unknown as Record<string, unknown>,
    });
    await this.audit.append(this.pool, {
      workspaceId,
      actorId: p.accountId,
      action: 'invite.create',
      target: node.id,
      payload: { email: props.email, role: inviteRole },
    });
    return envelope({ inviteId: node.id, email: props.email, role: inviteRole, token: minted.token });
  }
}
