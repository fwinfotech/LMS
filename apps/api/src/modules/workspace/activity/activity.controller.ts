import { Controller, Get, Inject, Query, UseFilters, UseGuards, VERSION_NEUTRAL } from '@nestjs/common';
import { type ActivityItem, type CrdtOpInputRecord, mergeActivity } from '@repo/activity';
import type { Pool } from '@repo/novaflow-database';
import { envelope, ValidationFailedError } from '@repo/novaflow-shared-kernel';

import type { AuditPort } from '../shared/audit-port';
import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { authorize } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { AUDIT_PORT, NOVAFLOW_POOL } from '../workspace.tokens';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

function parseCursor(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new ValidationFailedError('Invalid activity cursor', { cursor: raw });
  return n;
}
function parseLimit(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) throw new ValidationFailedError('Invalid limit', { limit: raw });
  return n;
}

interface OpRow {
  server_seq: string;
  doc_id: string;
  client_id: string;
  created: Date | string;
}
const iso = (v: Date | string): string => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

/**
 * Workspace activity feed (042 US3), ported from `activity-routes.ts`. Read-only reverse-chronological
 * merge of the append-only audit trail + the CRDT op/version history (FR-014), gated on `node:read`
 * (any member) and strictly workspace-scoped to the resolved principal. Incremental seq-cursor paging.
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class ActivityController {
  constructor(
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
  ) {}

  @Get('v1/activity')
  async feed(@CurrentPrincipal() p: Principal, @Query() q: { limit?: string; cursor?: string }) {
    authorize(p, 'node:read');
    const cursor = parseCursor(q.cursor);
    const limit = parseLimit(q.limit) ?? DEFAULT_LIMIT;

    const auditPage = await this.audit.listDesc(p.workspaceId, { cursor: cursor ?? null, limit });

    // Include raw ops only when there are no doc.* audit entries yet (each commit lands a doc.op
    // audit entry; this is defensive for legacy ops committed before that wiring).
    const hasDocAudit = auditPage.entries.some((e) => e.action.startsWith('doc.'));
    let ops: CrdtOpInputRecord[] = [];
    if (!hasDocAudit) {
      const params: unknown[] = [p.workspaceId];
      if (cursor !== undefined) params.push(cursor);
      params.push(limit);
      const { rows } = await this.pool.query<OpRow>(
        `SELECT server_seq, doc_id, client_id, created FROM crdt_ops
         WHERE workspace_id = $1 ${cursor !== undefined ? 'AND server_seq < $2' : ''}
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

    return envelope(items, { nextCursor: auditPage.nextCursor === null ? null : String(auditPage.nextCursor) });
  }
}
