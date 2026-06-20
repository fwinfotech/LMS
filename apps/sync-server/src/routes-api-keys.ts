import type { AuditService } from '@novaflow/audit';
import { mintApiKey, validateScopes } from '@novaflow/auth';
import type { GraphService } from '@novaflow/graph-core';
import { canAssignRole, isRole, PolicyService, type Role } from '@novaflow/permissions';
import {
  envelope,
  ForbiddenError,
  NotFoundError,
  ValidationFailedError,
} from '@novaflow/shared-kernel';
import type { FastifyInstance } from 'fastify';

import { policyPrincipal, requirePrincipal } from './guards';

export interface ApiKeyRoutesDeps {
  graph: GraphService;
  policy: PolicyService;
  audit: AuditService;
}

interface ApiKeyProps {
  name: string;
  prefix: string;
  digest: string;
  role: Role;
  scopes: string[];
  revoked: boolean;
  accountId: string;
  lastUsed?: string | null;
}

const publicView = (id: string, p: ApiKeyProps): Record<string, unknown> => ({
  id,
  name: p.name,
  prefix: p.prefix,
  role: p.role,
  scopes: p.scopes,
  revoked: p.revoked,
  lastUsed: p.lastUsed ?? null,
});

/**
 * API-key routes (US3). Create/list/revoke, gated on `member:manage`. A key is persisted as an
 * `ApiKey` graph node (workspace-scoped, Art. II) carrying only the digest — never the plaintext.
 * The plaintext is returned exactly once on create (SC-005). Scopes are validated against the
 * `Action` union (unknown → VALIDATION_FAILED, never a 500). Honors `Idempotency-Key`.
 */
export function registerApiKeyRoutes(app: FastifyInstance, deps: ApiKeyRoutesDeps): void {
  const { graph, policy, audit } = deps;

  // --- create ---
  app.post(
    '/v1/workspaces/:id/api-keys',
    {
      schema: {
        body: {
          type: 'object',
          required: ['name', 'role', 'scopes'],
          additionalProperties: false,
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 200 },
            role: { type: 'string' },
            scopes: { type: 'array', items: { type: 'string' }, minItems: 1 },
          },
        },
      },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      const { id: workspaceId } = req.params as { id: string };
      if (workspaceId !== p.workspaceId) {
        throw new NotFoundError('Workspace not found');
      }
      policy.assertCan(policyPrincipal(p), 'member:manage');

      const body = req.body as { name: string; role: string; scopes: string[] };
      if (!isRole(body.role)) {
        throw new ValidationFailedError(`Unknown role '${body.role}'`, { role: body.role });
      }
      // A key's role may not exceed the creator's own authority (no escalation, FR-016/FR-021).
      // Mirrors the members/invite routes' cap: an org_admin cannot mint an org_owner/super_admin key.
      const keyRole = body.role as Role;
      if (!canAssignRole(p.role, keyRole)) {
        throw new ForbiddenError('Cannot mint a key at a role above your own authority', {
          actor: p.role,
          target: keyRole,
        });
      }
      // Validate scopes against the Action union (typed error, never 500).
      const scopes = validateScopes(body.scopes);

      const minted = mintApiKey();
      const props: ApiKeyProps = {
        name: body.name,
        prefix: minted.prefix,
        digest: minted.digest,
        role: keyRole,
        scopes,
        revoked: false,
        accountId: p.accountId,
        lastUsed: null,
      };
      const node = await graph.createNode({
        workspaceId,
        type: 'ApiKey',
        properties: props as unknown as Record<string, unknown>,
      });

      await audit.append({
        workspaceId,
        actorId: p.accountId,
        action: 'apikey.create',
        target: node.id,
        payload: { prefix: minted.prefix, role: keyRole, scopes },
      });

      reply.code(201);
      // The plaintext is returned ONCE and never persisted.
      return envelope({ ...publicView(node.id, props), secret: minted.plaintext });
    },
  );

  // --- list (metadata only; never the secret) ---
  app.get('/v1/workspaces/:id/api-keys', async (req) => {
    const p = requirePrincipal(req);
    const { id: workspaceId } = req.params as { id: string };
    if (workspaceId !== p.workspaceId) throw new NotFoundError('Workspace not found');
    policy.assertCan(policyPrincipal(p), 'member:manage');

    const nodes = await graph.query(workspaceId, { type: 'ApiKey' });
    return envelope(
      nodes.map((n) => publicView(n.id, n.properties as unknown as ApiKeyProps)),
    );
  });

  // --- revoke ---
  app.delete('/v1/workspaces/:id/api-keys/:keyId', async (req, reply) => {
    const p = requirePrincipal(req);
    const { id: workspaceId, keyId } = req.params as { id: string; keyId: string };
    if (workspaceId !== p.workspaceId) throw new NotFoundError('Workspace not found');
    policy.assertCan(policyPrincipal(p), 'member:manage');

    const node = await graph.getNode(workspaceId, keyId);
    if (node.type !== 'ApiKey') throw new NotFoundError('API key not found');
    await graph.updateNode(workspaceId, keyId, { revoked: true });
    await audit.append({
      workspaceId,
      actorId: p.accountId,
      action: 'apikey.revoke',
      target: keyId,
    });
    return reply.code(204).send();
  });
}
