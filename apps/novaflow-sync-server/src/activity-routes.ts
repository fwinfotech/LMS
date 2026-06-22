import { type ActivityItem, type CrdtOpInputRecord, mergeActivity } from '@repo/activity';
import type { Pool } from '@repo/novaflow-database';
import { envelope, ValidationFailedError } from '@repo/novaflow-shared-kernel';
import type { FastifyInstance } from 'fastify';

import type { AuditPort } from './audit-port';
import { authorize, requirePrincipal } from './guards';

/** Parse the opaque seq cursor (FR-016 incremental paging); garbage → 422, never 500. */
function parseCursor(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    throw new ValidationFailedError('Invalid activity cursor', { cursor: raw });
  }
  return n;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

interface OpRow {
  server_seq: string;
  doc_id: string;
  client_id: string;
  created: Date | string;
}

const iso = (v: Date | string): string => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

/**
 * Workspace activity feed (042 US3). A read-only projection merging the append-only audit trail with
 * the CRDT op/version history into one reverse-chronological stream (FR-014), with document items
 * deep-linking into time-travel (FR-015). Available to ANY workspace member (`node:read`) — it shows
 * only workspace-internal activity. Strictly workspace-scoped (FR-011, Art. II): both inputs are read
 * with the resolved principal's workspaceId, never a client value. Incremental older-item paging via a
 * seq cursor (FR-016); bad input → machine-readable code, never a 500 (Art. IX).
 */
export function registerActivityRoutes(
  app: FastifyInstance,
  deps: { audit: AuditPort; pool: Pool },
): void {
  const { audit, pool } = deps;

  app.get(
    '/v1/activity',
    {
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT },
            cursor: { type: 'string' },
          },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      authorize(p, 'node:read');
      const q = req.query as { limit?: number; cursor?: string };
      const cursor = parseCursor(q.cursor);
      const limit = q.limit ?? DEFAULT_LIMIT;

      // Audit records (newest-first, paged) — includes the doc.* items with their deep-links.
      const auditPage = await audit.listDesc(p.workspaceId, {
        cursor: cursor ?? null,
        limit,
      });

      // Raw CRDT ops for the workspace, scoped at the DB to the principal's workspace (Art. II). The
      // op log already lands a doc.op.committed audit entry per commit (US1), so to avoid duplicate
      // feed rows we include raw ops only when there are no doc.* audit entries yet (defensive: a
      // legacy op committed before wiring still surfaces in the feed).
      const hasDocAudit = auditPage.entries.some((e) => e.action.startsWith('doc.'));
      let ops: CrdtOpInputRecord[] = [];
      if (!hasDocAudit) {
        const opCursorClause = cursor !== undefined ? 'AND server_seq < $2' : '';
        const params: unknown[] = [p.workspaceId];
        if (cursor !== undefined) params.push(cursor);
        params.push(limit);
        const { rows } = await pool.query<OpRow>(
          `SELECT server_seq, doc_id, client_id, created FROM crdt_ops
           WHERE workspace_id = $1 ${opCursorClause}
           ORDER BY server_seq DESC LIMIT $${params.length}`,
          params,
        );
        ops = rows.map((r) => ({
          serverSeq: Number(r.server_seq),
          docId: r.doc_id,
          clientId: r.client_id,
          created: iso(r.created),
        }));
      }

      const items: ActivityItem[] = mergeActivity(
        auditPage.entries.map((e) => ({
          seq: e.seq,
          workspaceId: e.workspaceId,
          actorId: e.actorId,
          action: e.action,
          target: e.target,
          payload: e.payload,
          created: e.created,
        })),
        ops,
        { workspaceId: p.workspaceId },
      ).slice(0, limit);

      return envelope(items, {
        nextCursor: auditPage.nextCursor === null ? null : String(auditPage.nextCursor),
      });
    },
  );
}
