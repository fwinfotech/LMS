import type { AuditService } from '@novaflow/audit';
import type { Pool } from '@novaflow/database';
import {
  type ScimAuditSink,
  ScimError,
  type ScimGroup,
  ScimGroupService,
  type ScimStore,
  type ScimUser,
  ScimUserService,
} from '@novaflow/scim';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import type { ScimPrincipal } from './context';
import { resolveScimPrincipal } from './resolve-scim';
import { PgScimStore } from './scim-pg';

export interface ScimRoutesDeps {
  pool: Pool;
  audit: AuditService;
}

/** Send a SCIM error body with its HTTP status (FR-043 — SCIM's own error schema, not the envelope). */
function sendScimError(reply: FastifyReply, err: unknown): FastifyReply {
  if (err instanceof ScimError) {
    return reply.code(err.httpStatus).type('application/scim+json').send(err.toBody());
  }
  // Unknown error: SCIM 500-shaped body (never leak a stack).
  return reply
    .code(500)
    .type('application/scim+json')
    .send({ schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'], status: '500', detail: 'Internal error' });
}

/** A SCIM audit sink that records each event with the SCIM connection as actor (FR-015). */
function scimAudit(audit: AuditService, principal: ScimPrincipal): ScimAuditSink {
  return {
    async record(event: { action: string; target: string; payload?: Record<string, unknown> }) {
      await audit.append({
        workspaceId: principal.workspaceId,
        actorId: principal.connectionId,
        action: event.action,
        target: event.target,
        ...(event.payload ? { payload: event.payload } : {}),
      });
    },
  };
}

/**
 * SCIM 2.0 routes (057 US2, FR-008/FR-009/FR-015/FR-043). Authenticated by the per-connection bearer
 * token (resolved to a {@link ScimPrincipal} distinct from a user session); every op is scoped to the
 * token's single workspace (Art. II). Errors use the SCIM error schema; never a 500 for a
 * well-formed-but-rejected request. Every provisioning event is audited with the connection as actor.
 */
export function registerScimRoutes(app: FastifyInstance, deps: ScimRoutesDeps): void {
  const { pool, audit } = deps;

  // SCIM clients send `application/scim+json` (RFC 7644). Fastify's default JSON parser only matches
  // `application/json`, so without this an otherwise-valid SCIM body is a 415. Parse it as JSON.
  if (!app.hasContentTypeParser('application/scim+json')) {
    app.addContentTypeParser('application/scim+json', { parseAs: 'string' }, (_req, body, done) => {
      try {
        done(null, body && (body as string).length > 0 ? JSON.parse(body as string) : {});
      } catch (err) {
        done(err as Error, undefined);
      }
    });
  }

  const auth = async (req: FastifyRequest, reply: FastifyReply): Promise<ScimPrincipal | null> => {
    const principal = await resolveScimPrincipal(req, pool);
    if (!principal) {
      sendScimError(reply, new ScimError(401, 'Invalid or missing SCIM bearer token'));
      return null;
    }
    return principal;
  };

  const userSvc = (p: ScimPrincipal): { svc: ScimUserService; store: ScimStore } => {
    const store = new PgScimStore(p.workspaceId, pool);
    return { svc: new ScimUserService(store, scimAudit(audit, p), p.defaultRole), store };
  };
  const groupSvc = (p: ScimPrincipal): ScimGroupService =>
    new ScimGroupService(new PgScimStore(p.workspaceId, pool), scimAudit(audit, p));

  // --- Users ---
  app.post('/v1/scim/v2/Users', async (req, reply) => {
    const p = await auth(req, reply);
    if (!p) return reply;
    try {
      const out = await userSvc(p).svc.create(req.body as ScimUser);
      return reply.code(201).type('application/scim+json').send(out);
    } catch (err) {
      return sendScimError(reply, err);
    }
  });

  app.get('/v1/scim/v2/Users/:id', async (req, reply) => {
    const p = await auth(req, reply);
    if (!p) return reply;
    try {
      const out = await userSvc(p).svc.get((req.params as { id: string }).id);
      return reply.type('application/scim+json').send(out);
    } catch (err) {
      return sendScimError(reply, err);
    }
  });

  app.put('/v1/scim/v2/Users/:id', async (req, reply) => {
    const p = await auth(req, reply);
    if (!p) return reply;
    try {
      const out = await userSvc(p).svc.replace((req.params as { id: string }).id, req.body as ScimUser);
      return reply.type('application/scim+json').send(out);
    } catch (err) {
      return sendScimError(reply, err);
    }
  });

  app.patch('/v1/scim/v2/Users/:id', async (req, reply) => {
    const p = await auth(req, reply);
    if (!p) return reply;
    try {
      const out = await userSvc(p).svc.patch((req.params as { id: string }).id, req.body);
      return reply.type('application/scim+json').send(out);
    } catch (err) {
      return sendScimError(reply, err);
    }
  });

  app.delete('/v1/scim/v2/Users/:id', async (req, reply) => {
    const p = await auth(req, reply);
    if (!p) return reply;
    try {
      await userSvc(p).svc.remove((req.params as { id: string }).id);
      return reply.code(204).send();
    } catch (err) {
      return sendScimError(reply, err);
    }
  });

  // --- Groups ---
  app.post('/v1/scim/v2/Groups', async (req, reply) => {
    const p = await auth(req, reply);
    if (!p) return reply;
    try {
      const out = await groupSvc(p).create(req.body as ScimGroup);
      return reply.code(201).type('application/scim+json').send(out);
    } catch (err) {
      return sendScimError(reply, err);
    }
  });

  app.get('/v1/scim/v2/Groups/:id', async (req, reply) => {
    const p = await auth(req, reply);
    if (!p) return reply;
    try {
      const out = await groupSvc(p).get((req.params as { id: string }).id);
      return reply.type('application/scim+json').send(out);
    } catch (err) {
      return sendScimError(reply, err);
    }
  });

  app.patch('/v1/scim/v2/Groups/:id', async (req, reply) => {
    const p = await auth(req, reply);
    if (!p) return reply;
    try {
      const out = await groupSvc(p).patch((req.params as { id: string }).id, req.body);
      return reply.type('application/scim+json').send(out);
    } catch (err) {
      return sendScimError(reply, err);
    }
  });

  app.delete('/v1/scim/v2/Groups/:id', async (req, reply) => {
    const p = await auth(req, reply);
    if (!p) return reply;
    try {
      await groupSvc(p).remove((req.params as { id: string }).id);
      return reply.code(204).send();
    } catch (err) {
      return sendScimError(reply, err);
    }
  });
}
