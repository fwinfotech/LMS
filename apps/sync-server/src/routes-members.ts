import type { AuditService } from '@novaflow/audit';
import {
  consumeInvitation,
  digestInviteToken,
  type InvitationRecord,
  mintInvitation,
} from '@novaflow/auth';
import type { Pool } from '@novaflow/database';
import type { GraphService } from '@novaflow/graph-core';
import {
  canAssignRole,
  isRole,
  type Member,
  type MembershipRepository,
  PolicyService,
  type Role,
} from '@novaflow/permissions';
import {
  ConflictError,
  envelope,
  ForbiddenError,
  NotFoundError,
  ValidationFailedError,
} from '@novaflow/shared-kernel';
import type { FastifyInstance } from 'fastify';

import { policyPrincipal, requirePrincipal } from './guards';

export interface MemberRoutesDeps {
  pool: Pool;
  graph: GraphService;
  memberships: MembershipRepository;
  policy: PolicyService;
  audit: AuditService;
}

interface InviteProps {
  email: string;
  role: Role;
  tokenDigest: string;
  status: 'pending' | 'accepted' | 'revoked';
}

/** Count current org_owners in a workspace (for last-owner protection). */
async function ownerCount(pool: Pool, workspaceId: string): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(
    `SELECT count(*)::int AS n FROM workspace_members WHERE workspace_id = $1 AND role = 'org_owner'`,
    [workspaceId],
  );
  return Number(rows[0]?.n ?? 0);
}

/**
 * Member & invitation routes (US4). List/role-change/remove gated on `member:manage`/`role:manage`;
 * role grants are capped at the actor's own authority (FR-021); the last `org_owner` can never be
 * demoted or removed (INV-LAST-OWNER, FR-025). Invitations are single-use, email-bound `Invitation`
 * nodes (INV-SINGLE-USE-INVITE). All envelope + typed errors + audited.
 */
export function registerMemberRoutes(app: FastifyInstance, deps: MemberRoutesDeps): void {
  const { pool, graph, memberships, policy, audit } = deps;

  const assertWorkspace = (paramId: string, principalWs: string): void => {
    if (paramId !== principalWs) throw new NotFoundError('Workspace not found');
  };

  // --- list members ---
  app.get('/v1/workspaces/:id/members', async (req) => {
    const p = requirePrincipal(req);
    const { id: workspaceId } = req.params as { id: string };
    assertWorkspace(workspaceId, p.workspaceId);
    policy.assertCan(policyPrincipal(p), 'member:manage');
    const members: Member[] = await memberships.listMembers(workspaceId);
    return envelope(members);
  });

  // --- change a member's role ---
  app.patch(
    '/v1/workspaces/:id/members/:accountId',
    {
      schema: {
        body: {
          type: 'object',
          required: ['role'],
          additionalProperties: false,
          properties: { role: { type: 'string' } },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      const { id: workspaceId, accountId } = req.params as { id: string; accountId: string };
      assertWorkspace(workspaceId, p.workspaceId);
      policy.assertCan(policyPrincipal(p), 'role:manage');

      const body = req.body as { role: string };
      if (!isRole(body.role)) {
        throw new ValidationFailedError(`Unknown role '${body.role}'`, { role: body.role });
      }
      const targetRole = body.role as Role;
      // No upward grant beyond the actor's own authority (FR-021).
      if (!canAssignRole(p.role, targetRole)) {
        throw new ForbiddenError('Cannot assign a role above your own authority', {
          actor: p.role,
          target: targetRole,
        });
      }

      const current = await memberships.getRole(workspaceId, accountId);
      if (!current) throw new NotFoundError('Member not found');

      // INV-LAST-OWNER: demoting the final owner is refused (FR-025).
      if (current === 'org_owner' && targetRole !== 'org_owner') {
        if ((await ownerCount(pool, workspaceId)) <= 1) {
          throw new ConflictError('Cannot demote the last org_owner', { accountId });
        }
      }

      await pool.query(
        `UPDATE workspace_members SET role = $3 WHERE workspace_id = $1 AND account_id = $2`,
        [workspaceId, accountId, targetRole],
      );
      await audit.append({
        workspaceId,
        actorId: p.accountId,
        action: 'member.role_change',
        target: accountId,
        payload: { from: current, to: targetRole },
      });
      return envelope({ accountId, workspaceId, role: targetRole });
    },
  );

  // --- remove a member ---
  app.delete('/v1/workspaces/:id/members/:accountId', async (req, reply) => {
    const p = requirePrincipal(req);
    const { id: workspaceId, accountId } = req.params as { id: string; accountId: string };
    assertWorkspace(workspaceId, p.workspaceId);
    policy.assertCan(policyPrincipal(p), 'member:manage');

    const current = await memberships.getRole(workspaceId, accountId);
    if (!current) throw new NotFoundError('Member not found');

    // INV-LAST-OWNER: removing the final owner is refused (FR-025).
    if (current === 'org_owner' && (await ownerCount(pool, workspaceId)) <= 1) {
      throw new ConflictError('Cannot remove the last org_owner', { accountId });
    }

    await pool.query(`DELETE FROM workspace_members WHERE workspace_id = $1 AND account_id = $2`, [
      workspaceId,
      accountId,
    ]);
    await audit.append({
      workspaceId,
      actorId: p.accountId,
      action: 'member.remove',
      target: accountId,
    });
    return reply.code(204).send();
  });

  // --- invite by email ---
  app.post(
    '/v1/workspaces/:id/invites',
    {
      schema: {
        body: {
          type: 'object',
          required: ['email', 'role'],
          additionalProperties: false,
          properties: { email: { type: 'string', minLength: 3 }, role: { type: 'string' } },
        },
      },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      const { id: workspaceId } = req.params as { id: string };
      assertWorkspace(workspaceId, p.workspaceId);
      policy.assertCan(policyPrincipal(p), 'member:manage');

      const body = req.body as { email: string; role: string };
      if (!isRole(body.role)) {
        throw new ValidationFailedError(`Unknown role '${body.role}'`, { role: body.role });
      }
      const inviteRole = body.role as Role;
      if (!canAssignRole(p.role, inviteRole)) {
        throw new ForbiddenError('Cannot invite at a role above your own authority', {
          actor: p.role,
          target: inviteRole,
        });
      }

      const minted = mintInvitation();
      const props: InviteProps = {
        email: body.email.trim().toLowerCase(),
        role: inviteRole,
        tokenDigest: minted.tokenDigest,
        status: 'pending',
      };
      const node = await graph.createNode({
        workspaceId,
        type: 'Invitation',
        properties: props as unknown as Record<string, unknown>,
      });
      await audit.append({
        workspaceId,
        actorId: p.accountId,
        action: 'invite.create',
        target: node.id,
        payload: { email: props.email, role: inviteRole },
      });
      reply.code(201);
      // The token is delivered once (out of band in production); returned here for the flow.
      return envelope({ inviteId: node.id, email: props.email, role: inviteRole, token: minted.token });
    },
  );

  // --- accept an invite (creates exactly one membership) ---
  app.post(
    '/v1/invites/:token/accept',
    {
      schema: {
        body: {
          type: 'object',
          required: ['email'],
          additionalProperties: false,
          properties: { email: { type: 'string', minLength: 3 } },
        },
      },
    },
    async (req) => {
      const { token } = req.params as { token: string };
      const body = req.body as { email: string };

      // Find the pending invitation node by token digest across workspaces (the token IS the binding).
      const digest = digestInviteToken(token);
      const { rows } = await pool.query<{ id: string; workspace_id: string; properties: InviteProps }>(
        `SELECT id, workspace_id, properties FROM nodes
         WHERE type = 'Invitation' AND deleted IS NULL AND properties->>'tokenDigest' = $1
         LIMIT 1`,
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
      const consumed = consumeInvitation(token, record, body.email);
      const workspaceId = row!.workspace_id;

      // Resolve or create the accepting account by email.
      const acct = await pool.query<{ id: string }>(
        `SELECT id FROM accounts WHERE lower(email) = lower($1) AND deleted IS NULL`,
        [body.email],
      );
      let accountId = acct.rows[0]?.id;
      if (!accountId) {
        const created = await pool.query<{ id: string }>(
          `INSERT INTO accounts (email) VALUES ($1) RETURNING id`,
          [body.email],
        );
        accountId = created.rows[0]!.id;
      }

      // Exactly-one membership: the (workspace_id, account_id) PK makes a retry idempotent (FR-024).
      await pool.query(
        `INSERT INTO workspace_members (workspace_id, account_id, role) VALUES ($1, $2, $3)
         ON CONFLICT (workspace_id, account_id) DO NOTHING`,
        [workspaceId, accountId, consumed.role],
      );

      // Mark the invite accepted (single-use). Idempotent if already accepted by this same email.
      await graph.updateNode(workspaceId, row!.id, { status: 'accepted' });
      await audit.append({
        workspaceId,
        actorId: accountId,
        action: 'invite.accept',
        target: row!.id,
        payload: { email: consumed.email, role: consumed.role },
      });

      return envelope({ workspaceId, accountId, role: consumed.role });
    },
  );
}
