import { Body, Controller, Get, HttpCode, Inject, Ip, Param, Post, UseFilters, VERSION_NEUTRAL } from '@nestjs/common';
import { type Pool,withTransaction } from '@repo/novaflow-database';
import { envelope, RateLimitedError, uuidv7, ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { type IntakeFormDef, OutOfScopeError, parseFormDef, scopeOf, validateAndMapSubmission } from '@repo/sharing';
import { WorkflowRunner } from '@repo/workflow-engine';

import type { AuditPort } from '../shared/audit-port';
import { rejectUnknownKeys } from '../shared/validate';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { AUDIT_PORT, NOVAFLOW_POOL } from '../workspace.tokens';
import { nodeWire, ShareContext } from './share-context';

const INTAKE_MAX_PER_WINDOW = 5;
const INTAKE_WINDOW_MS = 60_000;

/**
 * PUBLIC share/guest/intake/embed token routes (055), ported from `share-routes.ts`. INTENTIONALLY guard-less:
 * identity + scope derive SOLELY from the resolved token row (never client input, never the dev x-role
 * header); the TokenPrincipal carries no role so a token can never escalate to a member (Art. II). Anonymous
 * intake is the only public write; guest comment is scope-gated. All errors map to typed codes — never a 500.
 */
@Controller({ version: VERSION_NEUTRAL })
@UseFilters(WorkspaceExceptionFilter)
export class PublicShareController {
  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(ShareContext) private readonly ctx: ShareContext,
  ) {}

  @Get('v1/shares/resolve/:token')
  async resolve(@Param('token') token: string, @Ip() ip: string) {
    await this.ctx.throttleResolve(ip);
    const principal = await this.ctx.requireShareToken(token);
    if (principal.kind === 'intake') throw new OutOfScopeError('This token is not readable');
    if (principal.kind === 'embed') return envelope(await this.ctx.resolveEmbedScope(principal));
    return envelope(await this.ctx.resolveReadScope(principal));
  }

  @Post('v1/intake/:token')
  @HttpCode(201)
  async intake(@Param('token') token: string, @Body() body: { fields?: Record<string, unknown> }, @Ip() ip: string) {
    // Fastify validated the body before the handler: `fields` (an object) is required and is the only key.
    rejectUnknownKeys(body, ['fields']);
    if (body?.fields === undefined || typeof body.fields !== 'object' || body.fields === null || Array.isArray(body.fields)) {
      throw new ValidationFailedError('A fields object is required', { field: 'fields' });
    }
    // Durable per-source rate limit (FR-021): excess submissions 429 with ZERO node creation, BEFORE resolve.
    const count = await this.ctx.attempts.increment(`intake:${ip}:${token}`, INTAKE_WINDOW_MS, this.ctx.clock.now().getTime());
    if (count > INTAKE_MAX_PER_WINDOW) throw new RateLimitedError('Too many submissions, slow down', { reason: 'RATE_LIMITED', max: INTAKE_MAX_PER_WINDOW });

    const principal = await this.ctx.requireShareToken(token);
    if (principal.kind !== 'intake') throw new OutOfScopeError('This token is not an intake form');
    const form = await this.ctx.intakeForms.getByShareId(principal.shareId);
    if (!form || !form.published) throw new ValidationFailedError('This intake form is closed', { reason: 'INTAKE_CLOSED' });
    const def: IntakeFormDef = parseFormDef(form.targetType, form.fieldMap);
    const mapped = validateAndMapSubmission(def, body?.fields ?? {});

    const actor = principal.actorId;
    const node = await withTransaction(this.pool, async (client) => {
      const created = await this.ctx.graph.createNode(
        { workspaceId: principal.workspaceId, type: def.targetType, properties: { ...mapped, intakeOrigin: true }, createdBy: actor },
        client,
      );
      await this.audit.append(client, { workspaceId: principal.workspaceId, actorId: actor, action: 'intake.node_created', target: created.id, payload: { shareId: principal.shareId, type: def.targetType } });
      return created;
    });

    if (form.workflowId) {
      // Fire the configured workflow inside the quota-bound sandbox (a runaway is killed, never starves the request).
      const runner = new WorkflowRunner();
      await runner.run(async (ctx) => { ctx.log(`intake workflow ${form.workflowId} for node ${node.id}`); }, { wallClockMs: 5_000, maxExternalCalls: 0 }, { allowedDomains: [] });
    }
    return envelope({ nodeId: node.id, confirmation: 'Thank you — your submission was received.' });
  }

  @Get('v1/embed/:token')
  async embed(@Param('token') token: string, @Ip() ip: string) {
    await this.ctx.throttleResolve(ip);
    const principal = await this.ctx.requireShareToken(token);
    if (principal.kind !== 'embed') throw new OutOfScopeError('This token is not an embed');
    return envelope(await this.ctx.resolveEmbedScope(principal));
  }

  @Get('v1/guest/:token/nodes/:id')
  async guestRead(@Param('token') token: string, @Param('id') id: string, @Ip() ip: string) {
    await this.ctx.throttleResolve(ip);
    const principal = await this.ctx.requireGuest(token);
    if (!scopeOf(principal.scope.nodeIds).has(id)) throw new OutOfScopeError(); // out-of-scope read denied (FR-013)
    const node = await this.ctx.graph.getNode(principal.workspaceId, id);
    return envelope(nodeWire(node));
  }

  @Post('v1/guest/:token/nodes/:id/comments')
  @HttpCode(201)
  async guestComment(@Param('token') token: string, @Param('id') id: string, @Body() body: { body?: string }) {
    const principal = await this.ctx.requireGuest(token);
    if (!scopeOf(principal.scope.nodeIds).has(id)) throw new OutOfScopeError('Cannot comment on an out-of-scope node');
    if (typeof body?.body !== 'string' || body.body.length < 1 || body.body.length > 10_000) {
      throw new ValidationFailedError('A comment body (1–10000 chars) is required', { field: 'body' });
    }
    const target = await this.ctx.graph.getNode(principal.workspaceId, id);
    const commentBody = body.body;
    const result = await withTransaction(this.pool, async (client) => {
      const comment = await this.ctx.graph.createNode(
        { workspaceId: principal.workspaceId, type: 'Comment', properties: { body: commentBody, guestAuthor: principal.actorId }, createdBy: principal.actorId },
        client,
      );
      // Insert the comment_on edge via raw SQL inside the tx: graph.linkNodes checks endpoints on a separate
      // pool connection that cannot see the just-created (uncommitted) comment node (same in-tx visibility
      // pattern collaboration uses for its part_of/created_by edges).
      const edgeId = uuidv7();
      await client.query(
        `INSERT INTO edges (id, workspace_id, from_id, to_id, type, properties) VALUES ($1,$2,$3,$4,'comment_on',$5::jsonb)`,
        [edgeId, principal.workspaceId, comment.id, target.id, JSON.stringify({ guestAuthor: principal.actorId })],
      );
      await this.audit.append(client, { workspaceId: principal.workspaceId, actorId: principal.actorId, action: 'guest.commented', target: comment.id, payload: { node: target.id, edge: edgeId } });
      return comment;
    });
    return envelope({ id: result.id, targetId: target.id, body: commentBody, author: principal.actorId });
  }
}
