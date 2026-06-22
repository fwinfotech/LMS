import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Ip,
  Param,
  Post,
  Query,
  UseFilters,
  UseGuards,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { CrdtService, encodeState, PgOpLogStore, type Update } from '@repo/crdt';
import { type Pool,withTransaction } from '@repo/novaflow-database';
import { envelope, ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { TemporalService } from '@repo/temporal';

import { auditSummary } from '../graph/audit-summary';
import type { AuditPort } from '../shared/audit-port';
import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { authorize } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { AUDIT_PORT, CRDT_SERVICE, NOVAFLOW_POOL, OPLOG_STORE, TEMPORAL_SERVICE } from '../workspace.tokens';

const b64encode = (u: Uint8Array): string => Buffer.from(u).toString('base64');
const b64decode = (s: string): Update => new Uint8Array(Buffer.from(s, 'base64'));

/** Parse a doc version to a non-negative integer; NaN/negative/non-integer is a typed 422 (FR-020). */
function parseVersionParam(raw: string): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new ValidationFailedError('Invalid document version', { version: raw });
  return n;
}

/**
 * CRDT documents + temporal time-travel (PRD §6.2, §7), ported from `routes.ts`. Workspace-scoped load
 * reconstructs from the op log; commit runs the op insert + audit append atomically (042 FR-008); restore
 * is a structure-preserving NEW op (never destructive, Art. V). Versions are validated (NEVER-500).
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class DocController {
  constructor(
    @Inject(CRDT_SERVICE) private readonly crdt: CrdtService,
    @Inject(OPLOG_STORE) private readonly store: PgOpLogStore,
    @Inject(TEMPORAL_SERVICE) private readonly temporal: TemporalService,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
  ) {}

  @Get('v1/docs/:docId')
  async load(@CurrentPrincipal() p: Principal, @Param('docId') docId: string) {
    const { doc, throughSeq } = await this.crdt.load(docId, p.workspaceId);
    return envelope({ docId, state: b64encode(encodeState(doc)), throughSeq });
  }

  @Post('v1/docs/:docId/ops')
  async commitOp(
    @CurrentPrincipal() p: Principal,
    @Param('docId') docId: string,
    @Body() body: { op?: string; clientId?: string },
    @Ip() ip: string,
  ) {
    if (!body || typeof body.op !== 'string' || typeof body.clientId !== 'string') {
      throw new ValidationFailedError('op and clientId are required', {});
    }
    const op = body.op;
    const clientId = body.clientId;
    const stored = await withTransaction(this.pool, async (client) => {
      const committed = await this.crdt.commit(
        { workspaceId: p.workspaceId, docId, op: b64decode(op), clientId },
        client,
      );
      await this.audit.append(client, {
        workspaceId: p.workspaceId,
        actorId: p.accountId,
        action: 'doc.op.committed',
        target: docId,
        payload: auditSummary.docOpCommitted(docId, committed.serverSeq),
        ip,
      });
      return committed;
    });
    return envelope({ ...stored, op: b64encode(stored.op) });
  }

  @Get('v1/docs/:docId/ops')
  async listOps(@CurrentPrincipal() p: Principal, @Param('docId') docId: string, @Query('since') since?: string) {
    const s = Number(since ?? 0);
    const ops = await this.store.listOps(docId, Number.isFinite(s) ? s : 0, p.workspaceId);
    return envelope(ops.map((o) => ({ ...o, op: b64encode(o.op) })));
  }

  @Get('v1/docs/:docId/history')
  async history(@CurrentPrincipal() p: Principal, @Param('docId') docId: string) {
    return envelope(await this.temporal.history(docId, p.workspaceId));
  }

  @Get('v1/docs/:docId/at/:version')
  async at(@CurrentPrincipal() p: Principal, @Param('docId') docId: string, @Param('version') version: string) {
    const v = parseVersionParam(version);
    const doc = await this.temporal.asOfVersion(docId, v, p.workspaceId);
    return envelope({ docId, version: v, state: b64encode(encodeState(doc)) });
  }

  @Post('v1/docs/:docId/restore')
  @HttpCode(200)
  async restore(
    @CurrentPrincipal() p: Principal,
    @Param('docId') docId: string,
    @Body() body: { version?: number; clientId?: string },
    @Ip() ip: string,
  ) {
    authorize(p, 'node:update');
    if (!body || typeof body.version !== 'number' || typeof body.clientId !== 'string') {
      throw new ValidationFailedError('version and clientId are required', {});
    }
    const v = parseVersionParam(String(body.version));
    const clientId = body.clientId;
    const restored = await withTransaction(this.pool, async (client) => {
      const result = await this.temporal.restoreDoc(p.workspaceId, docId, v, clientId, { executor: client });
      if (result !== null) {
        await this.audit.append(client, {
          workspaceId: p.workspaceId,
          actorId: p.accountId,
          action: 'doc.restored',
          target: docId,
          payload: auditSummary.docRestored(docId, v, true),
          ip,
        });
      }
      return result;
    });
    return envelope({ restored: restored !== null });
  }
}
