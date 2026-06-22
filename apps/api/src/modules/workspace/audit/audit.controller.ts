import { Controller, Get, Inject, Query, UseFilters, UseGuards, VERSION_NEUTRAL } from '@nestjs/common';
import type { AuditListOptions, AuditRecord } from '@repo/audit';
import { envelope, ValidationFailedError } from '@repo/novaflow-shared-kernel';

import type { AuditPort } from '../shared/audit-port';
import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { authorize } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { AUDIT_PORT } from '../workspace.tokens';

/** Wire shape of one ledger entry (camelCase projection of AuditRecord). */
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

/** Parse the opaque seq cursor; a garbage/tampered cursor is a typed 422, never a 500. */
function parseCursor(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new ValidationFailedError('Invalid audit cursor', { cursor: raw });
  return n;
}

function parseLimit(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 200) throw new ValidationFailedError('Invalid limit', { limit: raw });
  return n;
}

const VERIFY_CAP = 50_000;

interface AuditQuery {
  actor?: string;
  action?: string;
  target?: string;
  from?: string;
  to?: string;
  limit?: string;
  cursor?: string;
}

/**
 * Audit ledger read + attestation (042 US2/US4), ported from `audit-routes.ts`. All three GETs are
 * role-gated on `audit:read` (org_admin+) and strictly workspace-scoped to the resolved principal —
 * a workspace can never read another's hash chain (Art. II). Literal /v1/* paths (VERSION_NEUTRAL).
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class AuditController {
  constructor(@Inject(AUDIT_PORT) private readonly audit: AuditPort) {}

  @Get('v1/audit')
  async list(@CurrentPrincipal() p: Principal, @Query() q: AuditQuery) {
    authorize(p, 'audit:read');
    const opts: AuditListOptions = {
      cursor: parseCursor(q.cursor) ?? null,
      ...(q.actor ? { actor: q.actor } : {}),
      ...(q.action ? { action: q.action } : {}),
      ...(q.target ? { target: q.target } : {}),
      ...(q.from ? { from: q.from } : {}),
      ...(q.to ? { to: q.to } : {}),
      ...(parseLimit(q.limit) !== undefined ? { limit: parseLimit(q.limit) } : {}),
    };
    const page = await this.audit.list(p.workspaceId, opts);
    return envelope(page.entries.map(toEntry), {
      nextCursor: page.nextCursor === null ? null : String(page.nextCursor),
    });
  }

  @Get('v1/audit/head')
  async head(@CurrentPrincipal() p: Principal) {
    authorize(p, 'audit:read');
    return envelope(await this.audit.head(p.workspaceId));
  }

  @Get('v1/audit/verify')
  async verify(@CurrentPrincipal() p: Principal) {
    authorize(p, 'audit:read');
    return envelope(await this.audit.verify(p.workspaceId, { maxEntries: VERIFY_CAP }));
  }
}
