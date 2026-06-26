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
import { type Pool,withTransaction } from '@repo/novaflow-database';
import { envelope, NotFoundError, ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { mintScimToken } from '@repo/scim';

import type { AuditPort } from '../shared/audit-port';
import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { optEnum, rejectUnknownKeys } from '../shared/validate';
import { authorize } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { AUDIT_PORT, NOVAFLOW_POOL } from '../workspace.tokens';

/**
 * Admin Console backing routes (057 US7), ported from `routes-admin.ts`. Session list + revoke, SSO/SCIM
 * connection GET/PATCH, and SCIM-token rotation. Every privileged action is role-gated (member:manage for
 * sessions; sso:manage/scim:manage for connections), workspace-scoped, and audited — the three mutating
 * routes wrap the UPDATE + append in one transaction (the LMS AuditPort is tx-scoped). Secrets/digests are
 * NEVER returned (FR-046); a rotated SCIM token is shown exactly once. Typed errors, never a 500.
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class AdminController {
  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
  ) {}

  private assertWorkspace(paramId: string, principalWs: string): void {
    if (paramId !== principalWs) throw new NotFoundError('Workspace not found');
  }

  @Get('v1/workspaces/:id/admin/sessions')
  async sessions(@CurrentPrincipal() p: Principal, @Param('id') workspaceId: string) {
    this.assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'member:manage');
    const { rows } = await this.pool.query(
      `SELECT s.id, s.account_id AS "accountId", s.created, s.last_seen AS "lastSeen", s.expires, s.revoked
       FROM sessions s JOIN workspace_members m ON m.account_id = s.account_id
       WHERE m.workspace_id = $1 AND s.revoked = false AND s.expires > now()
       ORDER BY s.last_seen DESC`,
      [workspaceId],
    );
    return envelope(rows);
  }

  @Delete('v1/workspaces/:id/admin/sessions/:sessionId')
  async revokeSession(@CurrentPrincipal() p: Principal, @Param('id') workspaceId: string, @Param('sessionId') sessionId: string) {
    this.assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'member:manage');
    return envelope(
      await withTransaction(this.pool, async (client) => {
        const { rowCount } = await client.query(
          `UPDATE sessions SET revoked = true
           WHERE id = $1 AND account_id IN (SELECT account_id FROM workspace_members WHERE workspace_id = $2)`,
          [sessionId, workspaceId],
        );
        if ((rowCount ?? 0) === 0) throw new NotFoundError('Session not found');
        await this.audit.append(client, { workspaceId, actorId: p.accountId, action: 'session.revoke', target: sessionId });
        return { sessionId, revoked: true };
      }),
    );
  }

  @Get('v1/workspaces/:id/admin/sso-connections')
  async ssoConnections(@CurrentPrincipal() p: Principal, @Param('id') workspaceId: string) {
    this.assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'sso:manage');
    const { rows } = await this.pool.query(
      `SELECT id, slug, kind, jit_enabled AS "jitEnabled", default_role AS "defaultRole", enforced, status
       FROM sso_connections WHERE workspace_id = $1 ORDER BY created DESC`,
      [workspaceId],
    );
    return envelope(rows); // secret_enc is NEVER returned (FR-046)
  }

  @Patch('v1/workspaces/:id/admin/sso-connections/:connId')
  async updateSso(
    @CurrentPrincipal() p: Principal,
    @Param('id') workspaceId: string,
    @Param('connId') connId: string,
    @Body() body: { enforced?: boolean; jitEnabled?: boolean; status?: 'enabled' | 'disabled' },
  ) {
    this.assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'sso:manage');
    // Match the Fastify body schema: only enforced/jitEnabled (boolean) + status (enum), no extra keys.
    rejectUnknownKeys(body, ['enforced', 'jitEnabled', 'status']);
    if (body?.enforced !== undefined && typeof body.enforced !== 'boolean') {
      throw new ValidationFailedError('enforced must be a boolean', { field: 'enforced' });
    }
    if (body?.jitEnabled !== undefined && typeof body.jitEnabled !== 'boolean') {
      throw new ValidationFailedError('jitEnabled must be a boolean', { field: 'jitEnabled' });
    }
    optEnum(body?.status, 'status', ['enabled', 'disabled'] as const);
    const patch = body ?? {};
    await withTransaction(this.pool, async (client) => {
      const { rowCount } = await client.query(
        `UPDATE sso_connections SET enforced = COALESCE($3, enforced), jit_enabled = COALESCE($4, jit_enabled),
           status = COALESCE($5, status), updated = now() WHERE workspace_id = $1 AND id = $2`,
        [workspaceId, connId, patch.enforced ?? null, patch.jitEnabled ?? null, patch.status ?? null],
      );
      if ((rowCount ?? 0) === 0) throw new NotFoundError('SSO connection not found');
      await this.audit.append(client, { workspaceId, actorId: p.accountId, action: 'sso.connection.update', target: connId, payload: patch });
    });
    return envelope({ connId, ...patch });
  }

  @Get('v1/workspaces/:id/admin/scim-connections')
  async scimConnections(@CurrentPrincipal() p: Principal, @Param('id') workspaceId: string) {
    this.assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'scim:manage');
    const { rows } = await this.pool.query(
      `SELECT id, name, default_role AS "defaultRole", status, last_sync AS "lastSync"
       FROM scim_connections WHERE workspace_id = $1 ORDER BY created DESC`,
      [workspaceId],
    );
    return envelope(rows); // token_digest is NEVER returned (FR-046)
  }

  @Post('v1/workspaces/:id/admin/scim-connections/:connId/rotate-token')
  @HttpCode(201)
  async rotateScimToken(@CurrentPrincipal() p: Principal, @Param('id') workspaceId: string, @Param('connId') connId: string) {
    this.assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'scim:manage');
    const minted = mintScimToken();
    await withTransaction(this.pool, async (client) => {
      const { rowCount } = await client.query(
        `UPDATE scim_connections SET token_digest = $3, updated = now() WHERE workspace_id = $1 AND id = $2`,
        [workspaceId, connId, minted.digest],
      );
      if ((rowCount ?? 0) === 0) throw new NotFoundError('SCIM connection not found');
      await this.audit.append(client, { workspaceId, actorId: p.accountId, action: 'scim.token.rotate', target: connId });
    });
    return envelope({ connId, token: minted.token }); // shown once
  }
}
