import { Body, Controller, HttpCode, Inject, Param, Post, UseFilters, VERSION_NEUTRAL } from '@nestjs/common';
import { consumeInvitation, digestInviteToken, type InvitationRecord } from '@repo/auth';
import type { GraphService } from '@repo/graph-core';
import type { Pool } from '@repo/novaflow-database';
import { envelope, ValidationFailedError } from '@repo/novaflow-shared-kernel';
import type { Role } from '@repo/permissions';

import { WorkspaceAccountLinker } from '../identity/workspace-account-linker';
import type { AuditPort } from '../shared/audit-port';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { AUDIT_PORT, GRAPH_SERVICE, NOVAFLOW_POOL } from '../workspace.tokens';

interface InviteProps {
  email: string;
  role: Role;
  tokenDigest: string;
  status: 'pending' | 'accepted' | 'revoked';
}

/**
 * PUBLIC invite acceptance (US4), ported from `routes-members.ts`. INTENTIONALLY guard-less: the token IS
 * the binding (no logged-in principal). Single-use + email-bound via consumeInvitation (typed errors, never
 * 500); the (workspace_id, account_id) PK makes a retried accept idempotent (INV-SINGLE-USE-INVITE / FR-024).
 */
@Controller({ version: VERSION_NEUTRAL })
@UseFilters(WorkspaceExceptionFilter)
export class InviteAcceptController {
  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    @Inject(GRAPH_SERVICE) private readonly graph: GraphService,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(WorkspaceAccountLinker) private readonly linker: WorkspaceAccountLinker,
  ) {}

  @Post('v1/invites/:token/accept')
  @HttpCode(200)
  async accept(@Param('token') token: string, @Body() body: { email?: string }) {
    if (!body?.email || body.email.length < 3) throw new ValidationFailedError('A valid email is required', { field: 'email' });
    const email = body.email;
    const digest = digestInviteToken(token);
    const { rows } = await this.pool.query<{ id: string; workspace_id: string; properties: InviteProps }>(
      `SELECT id, workspace_id, properties FROM nodes
       WHERE type = 'Invitation' AND deleted IS NULL AND properties->>'tokenDigest' = $1 LIMIT 1`,
      [digest],
    );
    const row = rows[0];
    const record: InvitationRecord | null = row
      ? {
          workspaceId: row.workspace_id,
          email: row.properties.email,
          role: row.properties.role,
          tokenDigest: row.properties.tokenDigest,
          status: row.properties.status,
        }
      : null;
    // Pure single-use + email-bound check (throws typed errors; never 500).
    const consumed = consumeInvitation(token, record, email);
    const workspaceId = row!.workspace_id;

    const acct = await this.pool.query<{ id: string }>(
      `SELECT id FROM accounts WHERE lower(email) = lower($1) AND deleted IS NULL`,
      [email],
    );
    let accountId = acct.rows[0]?.id;
    if (!accountId) {
      const created = await this.pool.query<{ id: string }>(`INSERT INTO accounts (email) VALUES ($1) RETURNING id`, [email]);
      accountId = created.rows[0]!.id;
    }
    // Exactly-one membership: the (workspace_id, account_id) PK makes a retry idempotent (FR-024).
    await this.pool.query(
      `INSERT INTO workspace_members (workspace_id, account_id, role) VALUES ($1, $2, $3)
       ON CONFLICT (workspace_id, account_id) DO NOTHING`,
      [workspaceId, accountId, consumed.role],
    );
    // 092: ensure a same-tenant canonical LMS account + link for the accepted member (best-effort).
    await this.linker.link({ email, accountId, workspaceId });
    await this.graph.updateNode(workspaceId, row!.id, { status: 'accepted' });
    await this.audit.append(this.pool, {
      workspaceId,
      actorId: accountId,
      action: 'invite.accept',
      target: row!.id,
      payload: { email: consumed.email, role: consumed.role },
    });
    return envelope({ workspaceId, accountId, role: consumed.role });
  }
}
