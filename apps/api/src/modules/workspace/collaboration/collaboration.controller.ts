import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Ip,
  Logger,
  Param,
  Patch,
  Post,
  UseFilters,
  UseGuards,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import {
  buildFollowerEvents,
  buildMentionEvents,
  foldReactions,
  groupReactionsByEmoji,
  orderCommentsChronologically,
  parseMentionHandles,
  type ReactionEdge,
  reconcileMentions,
  resolveFollowers,
  resolveMentions,
  resolveThreadRoot,
  validateCommentBody,
} from '@repo/collaboration';
import { captureUpdate, type CrdtService, text } from '@repo/crdt';
import type { GraphNode, GraphService } from '@repo/graph-core';
import type { NotificationOutbox } from '@repo/notifications';
import { type Pool, type Queryable,withTransaction } from '@repo/novaflow-database';
import { envelope, NotFoundError, RateLimitedError, uuidv7, ValidationFailedError } from '@repo/novaflow-shared-kernel';
import type { PolicyService } from '@repo/permissions';

import type { AuditPort } from '../shared/audit-port';
import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { authorize } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import {
  AUDIT_PORT,
  COLLAB_RATE_LIMITER,
  CRDT_SERVICE,
  GRAPH_SERVICE,
  NOVAFLOW_POOL,
  OUTBOX_PORT,
  POLICY_SERVICE,
} from '../workspace.tokens';
import { assertCanReadTarget, assertCommentOwnerOrAdmin } from './collab-guards';
import type { CollabRateLimiter } from './collab-rate-limit';

interface CommentOut {
  id: string;
  targetId: string;
  parentId: string | null;
  authorId: string | null;
  resolved: boolean;
  bodyDocId: string;
  body: string;
  created: string;
}

/**
 * Collaboration routes (050): comments, @mentions, reactions, followers — ported from
 * `routes-collaboration.ts`. A thin adapter over the shared GraphService / CrdtService / PolicyService /
 * AuditPort + the durable outbox and rate limiter. Every route requires a principal, authorizes
 * read-of-target (the single chokepoint, FR-025), is workspace-scoped, writes one append-only audit row in
 * its tx (FR-026), and rate-limits the write surfaces (FR-027). Mentions/follows enqueue deduped outbox
 * events (FR-008); read-access-suppressed mentions are audited (FR-010).
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class CollaborationController {
  private readonly logger = new Logger('collaboration.metric');

  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    @Inject(GRAPH_SERVICE) private readonly graph: GraphService,
    @Inject(CRDT_SERVICE) private readonly crdt: CrdtService,
    @Inject(POLICY_SERVICE) private readonly policy: PolicyService,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: NotificationOutbox,
    @Inject(COLLAB_RATE_LIMITER) private readonly limiter: CollabRateLimiter,
  ) {}

  private bump(fields: Record<string, number | string>) {
    this.logger.log(fields);
  }

  private async enforceRateLimit(principal: string, surface: string): Promise<void> {
    if (!(await this.limiter.check(principal, surface))) {
      this.bump({ surface, rateLimitDenied: 1 });
      throw new RateLimitedError(`Rate limit exceeded for ${surface}`, { surface });
    }
  }

  private async loadComment(workspaceId: string, id: string): Promise<GraphNode> {
    const node = await this.graph.getNode(workspaceId, id);
    if (node.type !== 'Comment') throw new NotFoundError(`Comment ${id} not found`, { id });
    return node;
  }

  private async resolveHandle(workspaceId: string, handle: string): Promise<string | null> {
    const { rows } = await this.pool.query<{ account_id: string }>(
      `SELECT m.account_id FROM workspace_members m JOIN accounts a ON a.id = m.account_id
       WHERE m.workspace_id = $1
         AND (a.id::text = $2 OR lower(split_part(a.email,'@',1)) = lower($2) OR lower(a.display_name) = lower($2))
       LIMIT 1`,
      [workspaceId, handle],
    );
    return rows[0]?.account_id ?? null;
  }

  private async accountCanRead(workspaceId: string, accountId: string): Promise<boolean> {
    const { rows } = await this.pool.query<{ role: string }>(
      `SELECT role FROM workspace_members WHERE workspace_id=$1 AND account_id=$2`,
      [workspaceId, accountId],
    );
    const role = rows[0]?.role;
    return role != null && role !== 'guest';
  }

  private commentParentId(node: GraphNode): string | null {
    const p = node.properties['parentId'];
    return typeof p === 'string' ? p : null;
  }

  private async readBody(workspaceId: string, bodyDocId: string): Promise<string> {
    const { doc } = await this.crdt.load(bodyDocId, workspaceId);
    return text(doc).toString();
  }

  private async toCommentOut(node: GraphNode): Promise<CommentOut> {
    const bodyDocId = (node.properties['bodyDocId'] as string) ?? '';
    return {
      id: node.id,
      targetId: this.commentParentId(node) ?? '',
      parentId: this.commentParentId(node),
      authorId: node.createdBy,
      resolved: node.properties['resolved'] === true,
      bodyDocId,
      body: bodyDocId ? await this.readBody(node.workspaceId, bodyDocId) : '',
      created: node.created,
    };
  }

  private async commitBody(client: Queryable, workspaceId: string, docId: string, newText: string): Promise<void> {
    const { doc } = await this.crdt.load(docId, workspaceId);
    const current = text(doc);
    const op = captureUpdate(doc, () => {
      if (current.length > 0) current.delete(0, current.length);
      current.insert(0, newText);
    });
    if (op.length === 0) return;
    await this.crdt.commit({ workspaceId, docId, op, clientId: 'server-collab' }, client);
  }

  private async reconcileAndNotifyMentions(
    client: Queryable,
    ip: string,
    workspaceId: string,
    actorId: string,
    commentId: string,
    body: string,
  ): Promise<{ unresolved: string[]; enqueued: number; suppressed: number }> {
    const handles = parseMentionHandles(body);
    const resolvedPairs = await Promise.all(handles.map(async (h) => [h, await this.resolveHandle(workspaceId, h)] as const));
    const handleToAccount = new Map(resolvedPairs);
    const { resolved, unresolved } = resolveMentions(handles, (h) => handleToAccount.get(h) ?? null);

    const currentRows = await client.query<{ recipient: string }>(
      `SELECT properties->>'recipient' AS recipient FROM edges
       WHERE workspace_id=$1 AND from_id=$2 AND type='mentions' AND deleted IS NULL`,
      [workspaceId, commentId],
    );
    const { toAdd, toRemove } = reconcileMentions(currentRows.rows.map((r) => r.recipient), resolved);

    for (const recipient of toRemove) {
      await client.query(
        `UPDATE edges SET deleted = now() WHERE workspace_id=$1 AND from_id=$2 AND type='mentions' AND properties->>'recipient'=$3 AND deleted IS NULL`,
        [workspaceId, commentId, recipient],
      );
    }
    for (const recipient of toAdd) {
      await client.query(
        `INSERT INTO edges (id, workspace_id, from_id, to_id, type, properties) VALUES ($1,$2,$3,$3,'mentions',$4::jsonb)`,
        [uuidv7(), workspaceId, commentId, JSON.stringify({ recipient })],
      );
    }

    const events = buildMentionEvents({ workspaceId, commentId, actorId, recipients: toAdd });
    let enqueued = 0;
    let suppressed = 0;
    for (const ev of events) {
      if (!(await this.accountCanRead(workspaceId, ev.recipientId))) {
        suppressed++;
        await this.audit.append(client, {
          workspaceId,
          actorId,
          action: 'mention.suppressed',
          target: commentId,
          payload: { recipient: ev.recipientId, reason: 'no_read_access' },
          ip,
        });
        continue;
      }
      const r = await this.outbox.enqueue(ev, client);
      if (r.inserted) enqueued++;
    }
    this.bump({ surface: 'mention', mentionsEnqueued: enqueued, mentionsSuppressed: suppressed });
    return { unresolved, enqueued, suppressed };
  }

  private async directFollowers(workspaceId: string, nodeId: string): Promise<string[]> {
    const { rows } = await this.pool.query<{ actor: string }>(
      `SELECT properties->>'actor' AS actor FROM edges WHERE workspace_id=$1 AND to_id=$2 AND type='subscribed_to' AND deleted IS NULL`,
      [workspaceId, nodeId],
    );
    return rows.map((r) => r.actor).filter((a): a is string => a != null);
  }

  private async parentOf(workspaceId: string, nodeId: string): Promise<string | null> {
    const { rows } = await this.pool.query<{ to_id: string }>(
      `SELECT to_id FROM edges WHERE workspace_id=$1 AND from_id=$2 AND type='part_of' AND deleted IS NULL LIMIT 1`,
      [workspaceId, nodeId],
    );
    return rows[0]?.to_id ?? null;
  }

  private async fanOutFollowers(
    client: Queryable,
    input: { workspaceId: string; targetId: string; actorId: string; activityId: string; activityKind: string },
  ): Promise<void> {
    const { recipients, truncated } = await resolveFollowers(
      { directFollowers: (id) => this.directFollowers(input.workspaceId, id), parentOf: (id) => this.parentOf(input.workspaceId, id) },
      { targetId: input.targetId, actorId: input.actorId },
    );
    const events = buildFollowerEvents({
      workspaceId: input.workspaceId,
      targetId: input.targetId,
      actorId: input.actorId,
      recipients,
      activityId: input.activityId,
      activityKind: input.activityKind,
    });
    let enqueued = 0;
    for (const ev of events) {
      const r = await this.outbox.enqueue(ev, client);
      if (r.inserted) enqueued++;
    }
    this.bump({ surface: 'follow', followerEventsEnqueued: enqueued, fanOutTruncated: truncated ? 1 : 0 });
  }

  // --- US1 comments ---

  @Post('v1/nodes/:id/comments')
  @HttpCode(201)
  async createComment(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() body: { body?: string; parentId?: string }, @Ip() ip: string) {
    authorize(p, 'node:create');
    await this.enforceRateLimit(`${p.accountId}:${p.workspaceId}`, 'comment');
    const bodyText = validateCommentBody(body?.body ?? '');
    const parentTargetId = body.parentId ?? id;
    const parentNode = await this.graph.getNode(p.workspaceId, parentTargetId);
    assertCanReadTarget(this.policy, p, parentNode);
    await resolveThreadRoot(parentTargetId, async (nid) => {
      const n = await this.graph.getNode(p.workspaceId, nid).catch(() => null);
      if (!n) return null;
      return { id: n.id, type: n.type, parentId: n.type === 'Comment' ? this.commentParentId(n) : null };
    });

    const bodyDocId = uuidv7();
    const created = await withTransaction(this.pool, async (client) => {
      const node = await this.graph.createNode(
        { workspaceId: p.workspaceId, type: 'Comment', properties: { bodyDocId, parentId: parentTargetId, resolved: false }, createdBy: p.accountId },
        client,
      );
      await client.query(`INSERT INTO edges (id, workspace_id, from_id, to_id, type) VALUES ($1,$2,$3,$4,'part_of')`, [uuidv7(), p.workspaceId, node.id, parentTargetId]);
      await client.query(`INSERT INTO edges (id, workspace_id, from_id, to_id, type, properties) VALUES ($1,$2,$3,$3,'created_by',$4::jsonb)`, [uuidv7(), p.workspaceId, node.id, JSON.stringify({ actor: p.accountId })]);
      await this.commitBody(client, p.workspaceId, bodyDocId, bodyText);
      await this.audit.append(client, { workspaceId: p.workspaceId, actorId: p.accountId, action: 'comment.created', target: node.id, payload: { target: parentTargetId, bodyDocId }, ip });
      const mention = await this.reconcileAndNotifyMentions(client, ip, p.workspaceId, p.accountId, node.id, bodyText);
      await this.fanOutFollowers(client, { workspaceId: p.workspaceId, targetId: parentTargetId, actorId: p.accountId, activityId: `comment:${node.id}`, activityKind: 'comment' });
      return { node, unresolved: mention.unresolved };
    });
    return envelope(await this.toCommentOut(created.node), { unresolvedMentions: created.unresolved });
  }

  @Get('v1/nodes/:id/comments')
  async listComments(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    authorize(p, 'node:read');
    const target = await this.graph.getNode(p.workspaceId, id);
    assertCanReadTarget(this.policy, p, target);
    const collected: GraphNode[] = [];
    let frontier = [id];
    const seen = new Set<string>();
    for (let depth = 0; depth < 64 && frontier.length > 0; depth++) {
      const inbound = await this.pool.query<{ from_id: string }>(
        `SELECT from_id FROM edges WHERE workspace_id=$1 AND to_id = ANY($2) AND type='part_of' AND deleted IS NULL`,
        [p.workspaceId, frontier],
      );
      const next: string[] = [];
      for (const row of inbound.rows) {
        if (seen.has(row.from_id)) continue;
        seen.add(row.from_id);
        const node = await this.graph.getNode(p.workspaceId, row.from_id).catch(() => null);
        if (node && node.type === 'Comment' && node.deleted == null) {
          collected.push(node);
          next.push(node.id);
        }
      }
      frontier = next;
    }
    const ordered = orderCommentsChronologically(collected);
    return envelope(await Promise.all(ordered.map((n) => this.toCommentOut(n))));
  }

  @Patch('v1/comments/:id')
  async updateComment(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() patch: { body?: string; resolved?: boolean }, @Ip() ip: string) {
    authorize(p, 'node:update');
    await this.enforceRateLimit(`${p.accountId}:${p.workspaceId}`, 'comment');
    const comment = await this.loadComment(p.workspaceId, id);
    assertCommentOwnerOrAdmin(p, comment);
    const bodyDocId = comment.properties['bodyDocId'] as string;
    const newText = patch?.body !== undefined ? validateCommentBody(patch.body) : undefined;
    await withTransaction(this.pool, async (client) => {
      if (patch?.resolved !== undefined) await this.graph.updateNode(p.workspaceId, id, { resolved: patch.resolved }, client);
      if (newText !== undefined) {
        await this.commitBody(client, p.workspaceId, bodyDocId, newText);
        await this.reconcileAndNotifyMentions(client, ip, p.workspaceId, p.accountId, id, newText);
      }
      await this.audit.append(client, { workspaceId: p.workspaceId, actorId: p.accountId, action: 'comment.updated', target: id, payload: { bodyEdited: newText !== undefined, resolved: patch?.resolved }, ip });
    });
    // Read AFTER commit so the projection reflects the persisted state (the in-tx getNode reads a separate
    // pool connection that cannot see the uncommitted update).
    return envelope(await this.toCommentOut(await this.graph.getNode(p.workspaceId, id)));
  }

  @Delete('v1/comments/:id')
  @HttpCode(204)
  async deleteComment(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Ip() ip: string): Promise<void> {
    authorize(p, 'node:delete');
    const comment = await this.loadComment(p.workspaceId, id);
    assertCommentOwnerOrAdmin(p, comment);
    await withTransaction(this.pool, async (client) => {
      await this.graph.deleteNode(p.workspaceId, id, client);
      await this.audit.append(client, { workspaceId: p.workspaceId, actorId: p.accountId, action: 'comment.deleted', target: id, payload: { soft: true }, ip });
    });
  }

  // --- US2 mentions inbox ---

  @Get('v1/mentions/inbox')
  async mentionsInbox(@CurrentPrincipal() p: Principal) {
    authorize(p, 'node:read');
    const { rows } = await this.pool.query<{ from_id: string }>(
      `SELECT from_id, created FROM edges WHERE workspace_id=$1 AND type='mentions' AND properties->>'recipient'=$2 AND deleted IS NULL ORDER BY created DESC`,
      [p.workspaceId, p.accountId],
    );
    const out: CommentOut[] = [];
    for (const row of rows) {
      const node = await this.graph.getNode(p.workspaceId, row.from_id).catch(() => null);
      if (node && node.type === 'Comment' && node.deleted == null) out.push(await this.toCommentOut(node));
    }
    return envelope(out);
  }

  // --- US3 followers ---

  @Post('v1/nodes/:id/follow')
  @HttpCode(201)
  async follow(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Ip() ip: string) {
    authorize(p, 'edge:create');
    const target = await this.graph.getNode(p.workspaceId, id);
    assertCanReadTarget(this.policy, p, target);
    const edge = await withTransaction(this.pool, async (client) => {
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM edges WHERE workspace_id=$1 AND to_id=$2 AND type='subscribed_to' AND properties->>'actor'=$3 AND deleted IS NULL`,
        [p.workspaceId, id, p.accountId],
      );
      if (existing.rows[0]) return { id: existing.rows[0].id };
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO edges (id, workspace_id, from_id, to_id, type, properties) VALUES ($1,$2,$3,$3,'subscribed_to',$4::jsonb)
         ON CONFLICT (workspace_id, to_id, (properties->>'actor')) WHERE type='subscribed_to' AND deleted IS NULL DO NOTHING RETURNING id`,
        [uuidv7(), p.workspaceId, id, JSON.stringify({ actor: p.accountId })],
      );
      if (inserted.rows[0]) {
        await this.audit.append(client, { workspaceId: p.workspaceId, actorId: p.accountId, action: 'follow.created', target: id, payload: { node: id }, ip });
        return { id: inserted.rows[0].id };
      }
      const after = await client.query<{ id: string }>(
        `SELECT id FROM edges WHERE workspace_id=$1 AND to_id=$2 AND type='subscribed_to' AND properties->>'actor'=$3 AND deleted IS NULL`,
        [p.workspaceId, id, p.accountId],
      );
      return { id: after.rows[0]!.id };
    });
    return envelope({ id: edge.id, node: id, following: true });
  }

  @Delete('v1/nodes/:id/follow')
  @HttpCode(204)
  async unfollow(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Ip() ip: string): Promise<void> {
    authorize(p, 'edge:create');
    await withTransaction(this.pool, async (client) => {
      const res = await client.query(
        `UPDATE edges SET deleted = now() WHERE workspace_id=$1 AND to_id=$2 AND type='subscribed_to' AND properties->>'actor'=$3 AND deleted IS NULL`,
        [p.workspaceId, id, p.accountId],
      );
      if ((res.rowCount ?? 0) > 0) {
        await this.audit.append(client, { workspaceId: p.workspaceId, actorId: p.accountId, action: 'follow.deleted', target: id, payload: { node: id }, ip });
      }
    });
  }

  @Get('v1/subscriptions')
  async subscriptions(@CurrentPrincipal() p: Principal) {
    authorize(p, 'node:read');
    const { rows } = await this.pool.query<{ to_id: string; created: string }>(
      `SELECT to_id, created FROM edges WHERE workspace_id=$1 AND type='subscribed_to' AND properties->>'actor'=$2 AND deleted IS NULL ORDER BY created DESC`,
      [p.workspaceId, p.accountId],
    );
    return envelope(rows.map((r) => ({ nodeId: r.to_id, since: r.created })));
  }

  // --- US4 reactions ---

  @Post('v1/nodes/:id/reactions')
  @HttpCode(201)
  async addReaction(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() body: { emoji?: string }, @Ip() ip: string) {
    authorize(p, 'edge:create');
    const emoji = body?.emoji;
    if (typeof emoji !== 'string' || emoji.length < 1 || emoji.length > 32) {
      throw new ValidationFailedError('An emoji (1–32 chars) is required', { field: 'emoji' });
    }
    await this.enforceRateLimit(`${p.accountId}:${p.workspaceId}`, 'react');
    const target = await this.graph.getNode(p.workspaceId, id);
    assertCanReadTarget(this.policy, p, target);
    const edge = await withTransaction(this.pool, async (client) => {
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM edges WHERE workspace_id=$1 AND to_id=$2 AND type='reacted_to' AND properties->>'actor'=$3 AND properties->>'emoji'=$4 AND deleted IS NULL`,
        [p.workspaceId, id, p.accountId, emoji],
      );
      if (existing.rows[0]) return { id: existing.rows[0].id };
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO edges (id, workspace_id, from_id, to_id, type, properties) VALUES ($1,$2,$3,$3,'reacted_to',$4::jsonb)
         ON CONFLICT (workspace_id, to_id, (properties->>'actor'), (properties->>'emoji')) WHERE type='reacted_to' AND deleted IS NULL DO NOTHING RETURNING id`,
        [uuidv7(), p.workspaceId, id, JSON.stringify({ actor: p.accountId, emoji })],
      );
      if (inserted.rows[0]) {
        await this.audit.append(client, { workspaceId: p.workspaceId, actorId: p.accountId, action: 'reaction.added', target: id, payload: { node: id, emoji }, ip });
        await this.fanOutFollowers(client, { workspaceId: p.workspaceId, targetId: id, actorId: p.accountId, activityId: `reaction:${inserted.rows[0].id}`, activityKind: 'reaction' });
        return { id: inserted.rows[0].id };
      }
      const after = await client.query<{ id: string }>(
        `SELECT id FROM edges WHERE workspace_id=$1 AND to_id=$2 AND type='reacted_to' AND properties->>'actor'=$3 AND properties->>'emoji'=$4 AND deleted IS NULL`,
        [p.workspaceId, id, p.accountId, emoji],
      );
      return { id: after.rows[0]!.id };
    });
    return envelope({ id: edge.id, node: id, emoji });
  }

  @Delete('v1/nodes/:id/reactions')
  @HttpCode(204)
  async removeReaction(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() body: { emoji?: string }, @Ip() ip: string): Promise<void> {
    authorize(p, 'edge:create');
    const emoji = body?.emoji;
    if (typeof emoji !== 'string' || emoji.length < 1) throw new ValidationFailedError('An emoji is required', { field: 'emoji' });
    await withTransaction(this.pool, async (client) => {
      const res = await client.query(
        `UPDATE edges SET deleted = now() WHERE workspace_id=$1 AND to_id=$2 AND type='reacted_to' AND properties->>'actor'=$3 AND properties->>'emoji'=$4 AND deleted IS NULL`,
        [p.workspaceId, id, p.accountId, emoji],
      );
      if ((res.rowCount ?? 0) > 0) {
        await this.audit.append(client, { workspaceId: p.workspaceId, actorId: p.accountId, action: 'reaction.removed', target: id, payload: { node: id, emoji }, ip });
      }
    });
  }

  @Get('v1/nodes/:id/reactions')
  async listReactions(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    authorize(p, 'node:read');
    const target = await this.graph.getNode(p.workspaceId, id);
    assertCanReadTarget(this.policy, p, target);
    const { rows } = await this.pool.query<{ id: string; actor: string; emoji: string; deleted: string | null }>(
      `SELECT id, properties->>'actor' AS actor, properties->>'emoji' AS emoji, deleted FROM edges WHERE workspace_id=$1 AND to_id=$2 AND type='reacted_to'`,
      [p.workspaceId, id],
    );
    const edges: ReactionEdge[] = rows
      .filter((r) => r.actor != null && r.emoji != null)
      .map((r) => ({ id: r.id, reactor: r.actor, emoji: r.emoji, removed: r.deleted != null }));
    return envelope(groupReactionsByEmoji(foldReactions(edges)));
  }
}
