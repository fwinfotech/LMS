import type { AuditListOptions, AuditRecord } from '@repo/audit';
import { envelope, ValidationFailedError } from '@repo/novaflow-shared-kernel';
import type { FastifyInstance } from 'fastify';

import type { AuditPort } from './audit-port';
import { authorize, requirePrincipal } from './guards';

/** Wire shape of one ledger entry (camelCase, the AuditRecord projected for the API). */
const toEntry = (r: AuditRecord): Record<string, unknown> => ({
  seq: r.seq,
  id: r.id,
  workspaceId: r.workspaceId,
  actorId: r.actorId,
  action: r.action,
  target: r.target,
  payload: r.payload,
  prevHash: r.prevHash,
  hash: r.hash,
  created: r.created,
});

/**
 * Parse the opaque seq cursor (FR-010). A garbage/tampered cursor (NaN, negative, non-integer) is a
 * typed VALIDATION_FAILED (422), never a 500 (Art. IX, edge case "pagination cursor tampering").
 */
function parseCursor(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    throw new ValidationFailedError('Invalid audit cursor', { cursor: raw });
  }
  return n;
}

/** Bound the verify cap so a very large chain cannot pin a request unboundedly. */
const VERIFY_CAP = 50_000;

/**
 * Audit ledger read + attestation routes (042 US2/US4). All three are role-gated on `audit:read`
 * (org_admin+, FR-012) and strictly workspace-scoped to the resolved principal's workspaceId
 * (FR-011, Art. II) — a workspace can never read another's chain. Every response is the `{ data, meta }`
 * envelope and bad input maps to a machine-readable code, never a 500 (Art. IX).
 */
export function registerAuditRoutes(app: FastifyInstance, deps: { audit: AuditPort }): void {
  const { audit } = deps;

  // GET /v1/audit — filtered, seq-cursor page (FR-009/FR-010).
  app.get(
    '/v1/audit',
    {
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            actor: { type: 'string', minLength: 1 },
            action: { type: 'string', minLength: 1 },
            target: { type: 'string', minLength: 1 },
            from: { type: 'string', minLength: 1 },
            to: { type: 'string', minLength: 1 },
            limit: { type: 'integer', minimum: 1, maximum: 200 },
            cursor: { type: 'string' },
          },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      authorize(p, 'audit:read');
      const q = req.query as {
        actor?: string;
        action?: string;
        target?: string;
        from?: string;
        to?: string;
        limit?: number;
        cursor?: string;
      };
      const opts: AuditListOptions = {
        cursor: parseCursor(q.cursor) ?? null,
        ...(q.actor ? { actor: q.actor } : {}),
        ...(q.action ? { action: q.action } : {}),
        ...(q.target ? { target: q.target } : {}),
        ...(q.from ? { from: q.from } : {}),
        ...(q.to ? { to: q.to } : {}),
        ...(q.limit !== undefined ? { limit: q.limit } : {}),
      };
      const page = await audit.list(p.workspaceId, opts);
      return envelope(page.entries.map(toEntry), {
        nextCursor: page.nextCursor === null ? null : String(page.nextCursor),
      });
    },
  );

  // GET /v1/audit/head — chain head-hash + entry count (FR-018/FR-020).
  app.get('/v1/audit/head', async (req) => {
    const p = requirePrincipal(req);
    authorize(p, 'audit:read');
    return envelope(await audit.head(p.workspaceId));
  });

  // GET /v1/audit/verify — recompute + verify the chain (FR-017).
  app.get('/v1/audit/verify', async (req) => {
    const p = requirePrincipal(req);
    authorize(p, 'audit:read');
    return envelope(await audit.verify(p.workspaceId, { maxEntries: VERIFY_CAP }));
  });
}
