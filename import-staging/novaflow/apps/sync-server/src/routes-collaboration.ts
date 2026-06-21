import { AuditService } from '@novaflow/audit';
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
} from '@novaflow/collaboration';
import { captureUpdate, CrdtService, PgOpLogStore, text } from '@novaflow/crdt';
import type { Pool, Queryable } from '@novaflow/database';
import { withTransaction } from '@novaflow/database';
import {
  type GraphNode,
  GraphService,
  NodeTypeRegistry,
  PgEdgeRepository,
  PgNodeRepository,
  SYSTEM_NODE_TYPES,
} from '@novaflow/graph-core';
import { type NotificationOutbox,PgNotificationOutbox } from '@novaflow/notifications';
import { PolicyService } from '@novaflow/permissions';
import { envelope, NotFoundError, RateLimitedError, systemClock, uuidv7 } from '@novaflow/shared-kernel';
import type { FastifyInstance, FastifyRequest } from 'fastify';

import { AuditServiceAdapter } from './audit-port';
import { assertCanReadTarget, assertCommentOwnerOrAdmin } from './collab-guards';
import { authorize, requirePrincipal } from './guards';
import {
  allowAllCollabRateLimiter,
  type CollabRateLimiter,
  PgCollabRateLimiter,
} from './rate-limit';

/** Default collaborative-write budget per principal per surface per minute (FR-027, SC-009). */
const RATE_LIMIT_MAX = 100;
const RATE_LIMIT_WINDOW_MS = 60_000;

export interface CollaborationRoutesDeps {
  /** Override the rate limiter (tests inject a tighter/no-op one). */
  rateLimiter?: CollabRateLimiter;
  /** Override the outbox (tests). */
  outbox?: NotificationOutbox;
}

/** The wire shape of a comment returned to clients. */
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
 * Collaboration routes (050): comments, @mentions, reactions, followers. A thin adapter (Art. X) over
 * GraphService / CrdtService / PolicyService / AuditService + the durable outbox and rate limiter. Every
 * route: requires a principal, authorizes read-of-target (the single chokepoint, FR-025), is
 * workspace-scoped (Art. II), uses the { data, meta } envelope with machine-readable codes (Art. IX),
 * writes exactly one append-only audit row inside the mutation transaction (FR-026), and rate-limits the
 * write surfaces (FR-027). Mention/follow activity enqueues durable, deduped outbox events (FR-008).
 */
export function registerCollaborationRoutes(
  app: FastifyInstance,
  pool: Pool,
  deps: CollaborationRoutesDeps = {},
): void {
  const nodeTypes = new NodeTypeRegistry(SYSTEM_NODE_TYPES);
  const edgeRepo = new PgEdgeRepository(pool);
  const graph = new GraphService({ nodes: new PgNodeRepository(pool), edges: edgeRepo, nodeTypes });
  const crdt = new CrdtService({ store: new PgOpLogStore(pool), snapshotEvery: 50 });
  const policy = new PolicyService();
  const audit = new AuditServiceAdapter(new AuditService(pool));
  const outbox = deps.outbox ?? new PgNotificationOutbox(pool);
  const limiter =
    deps.rateLimiter ??
    (process.env.NODE_ENV === 'test'
      ? allowAllCollabRateLimiter
      : new PgCollabRateLimiter(pool, { max: RATE_LIMIT_MAX, windowMs: RATE_LIMIT_WINDOW_MS, clock: systemClock }));

  /** Observability counters (T054): bumped per request; emitted in structured logs. */
  const bump = (req: FastifyRequest, fields: Record<string, number | string>) => {
    req.log.info({ reqId: req.id, ...fields }, 'collaboration.metric');
  };

  /** Enforce the durable per-principal rate limit; over-limit → a typed 429 (never a 500). */
  const enforceRateLimit = async (req: FastifyRequest, principal: string, surface: string) => {
    const allowed = await limiter.check(principal, surface);
    if (!allowed) {
      bump(req, { surface, rateLimitDenied: 1 });
      throw new RateLimitedError(`Rate limit exceeded for ${surface}`, { surface });
    }
  };

  /** Load a Comment node workspace-scoped; typed 404 if absent/wrong-type/cross-workspace. */
  const loadComment = async (workspaceId: string, id: string): Promise<GraphNode> => {
    const node = await graph.getNode(workspaceId, id);
    if (node.type !== 'Comment') throw new NotFoundError(`Comment ${id} not found`, { id });
    return node;
  };

  /** Resolve a mention handle to a workspace-member account id (FR-007), or null when not a member. */
  const resolveHandle = async (workspaceId: string, handle: string): Promise<string | null> => {
    // A handle may be an account id directly, the local part of an email, or a display name. We resolve
    // against workspace_members joined to accounts. Case-insensitive on email-local / display_name.
    const { rows } = await pool.query<{ account_id: string }>(
      `SELECT m.account_id FROM workspace_members m JOIN accounts a ON a.id = m.account_id
       WHERE m.workspace_id = $1
         AND (a.id::text = $2 OR lower(split_part(a.email,'@',1)) = lower($2) OR lower(a.display_name) = lower($2))
       LIMIT 1`,
      [workspaceId, handle],
    );
    return rows[0]?.account_id ?? null;
  };

  /** True when an account can read a target node (mention suppression / FR-010). */
  const accountCanRead = async (workspaceId: string, accountId: string): Promise<boolean> => {
    const { rows } = await pool.query<{ role: string }>(
      `SELECT role FROM workspace_members WHERE workspace_id=$1 AND account_id=$2`,
      [workspaceId, accountId],
    );
    const role = rows[0]?.role;
    // A member+ of the workspace can read any node in it (mirrors PolicyService.canReadNode); a guest or
    // a non-member cannot, so the mention is suppressed to avoid leaking node existence.
    return role != null && role !== 'guest';
  };

  /** The denormalized parentId for a comment node (its part_of target). */
  const commentParentId = (node: GraphNode): string | null => {
    const p = node.properties['parentId'];
    return typeof p === 'string' ? p : null;
  };

  /** Read a comment's body text from its CRDT doc. */
  const readBody = async (workspaceId: string, bodyDocId: string): Promise<string> => {
    const { doc } = await crdt.load(bodyDocId, workspaceId);
    return text(doc).toString();
  };

  /** Project a comment node + body to the wire shape. */
  const toCommentOut = async (node: GraphNode): Promise<CommentOut> => {
    const bodyDocId = (node.properties['bodyDocId'] as string) ?? '';
    return {
      id: node.id,
      targetId: commentParentId(node) ?? '',
      parentId: commentParentId(node),
      authorId: node.createdBy,
      resolved: node.properties['resolved'] === true,
      bodyDocId,
      body: bodyDocId ? await readBody(node.workspaceId, bodyDocId) : '',
      created: node.created,
    };
  };

  /** Apply initial/edited body text to a CRDT doc as one op, committed inside the caller's tx. */
  const commitBody = async (
    client: Queryable,
    workspaceId: string,
    docId: string,
    newText: string,
  ): Promise<void> => {
    // Load current state (pool path), compute the delta op against a fresh doc that mirrors it, commit
    // the op inside the transaction so the body write + audit + edges are atomic (042 pattern).
    const { doc } = await crdt.load(docId, workspaceId);
    const current = text(doc);
    const op = captureUpdate(doc, () => {
      if (current.length > 0) current.delete(0, current.length);
      current.insert(0, newText);
    });
    if (op.length === 0) return;
    await crdt.commit({ workspaceId, docId, op, clientId: 'server-collab' }, client);
  };

  /**
   * Reconcile mentions for a comment body and enqueue exactly-one deduped outbox event per NEW resolved
   * mention (FR-007, FR-008, FR-010, FR-011, FR-012). Runs inside the comment create/edit tx. Returns
   * the unresolved handles for the response meta. Read-access suppression is audited (FR-010).
   */
  const reconcileAndNotifyMentions = async (
    client: Queryable,
    req: FastifyRequest,
    workspaceId: string,
    actorId: string,
    commentId: string,
    body: string,
  ): Promise<{ unresolved: string[]; enqueued: number; suppressed: number }> => {
    const handles = parseMentionHandles(body);
    const resolvedPairs = await Promise.all(
      handles.map(async (h) => [h, await resolveHandle(workspaceId, h)] as const),
    );
    const handleToAccount = new Map(resolvedPairs);
    const { resolved, unresolved } = resolveMentions(handles, (h) => handleToAccount.get(h) ?? null);

    // Current live mentions on this comment (recipients in properties).
    const currentRows = await client.query<{ recipient: string }>(
      `SELECT properties->>'recipient' AS recipient FROM edges
       WHERE workspace_id=$1 AND from_id=$2 AND type='mentions' AND deleted IS NULL`,
      [workspaceId, commentId],
    );
    const current = currentRows.rows.map((r) => r.recipient);
    const { toAdd, toRemove } = reconcileMentions(current, resolved);

    // Remove edges for de-referenced members (tombstone, Art. V).
    for (const recipient of toRemove) {
      await client.query(
        `UPDATE edges SET deleted = now() WHERE workspace_id=$1 AND from_id=$2 AND type='mentions' AND properties->>'recipient'=$3 AND deleted IS NULL`,
        [workspaceId, commentId, recipient],
      );
    }
    // Add edges for newly referenced members (self-edge on the comment; recipient in properties).
    for (const recipient of toAdd) {
      await client.query(
        `INSERT INTO edges (id, workspace_id, from_id, to_id, type, properties)
         VALUES ($1,$2,$3,$3,'mentions',$4::jsonb)`,
        [uuidv7(), workspaceId, commentId, JSON.stringify({ recipient })],
      );
    }

    // Enqueue one deduped event per NEW resolved mention, suppressing the actor + recipients who cannot
    // read the target (FR-010). Suppression is audited.
    const events = buildMentionEvents({ workspaceId, commentId, actorId, recipients: toAdd });
    let enqueued = 0;
    let suppressed = 0;
    for (const ev of events) {
      if (!(await accountCanRead(workspaceId, ev.recipientId))) {
        suppressed++;
        await audit.append(client, {
          workspaceId,
          actorId,
          action: 'mention.suppressed',
          target: commentId,
          payload: { recipient: ev.recipientId, reason: 'no_read_access' },
          ip: req.ip,
        });
        continue;
      }
      const r = await outbox.enqueue(ev, client);
      if (r.inserted) enqueued++;
    }
    bump(req, { surface: 'mention', mentionsEnqueued: enqueued, mentionsSuppressed: suppressed });
    return { unresolved, enqueued, suppressed };
  };

  /** Direct live followers (account ids) of a node. */
  const directFollowers = async (workspaceId: string, nodeId: string): Promise<string[]> => {
    const { rows } = await pool.query<{ actor: string }>(
      `SELECT properties->>'actor' AS actor FROM edges
       WHERE workspace_id=$1 AND to_id=$2 AND type='subscribed_to' AND deleted IS NULL`,
      [workspaceId, nodeId],
    );
    return rows.map((r) => r.actor).filter((a): a is string => a != null);
  };

  /** The part_of parent of a node (for the cascade walk), or null. */
  const parentOf = async (workspaceId: string, nodeId: string): Promise<string | null> => {
    const { rows } = await pool.query<{ to_id: string }>(
      `SELECT to_id FROM edges WHERE workspace_id=$1 AND from_id=$2 AND type='part_of' AND deleted IS NULL LIMIT 1`,
      [workspaceId, nodeId],
    );
    return rows[0]?.to_id ?? null;
  };

  /**
   * Fan out a follower notification for an activity, off the request path's critical work but inside the
   * same tx for durability (FR-015, FR-016, FR-017). Bounded recipient set; one deduped event each.
   */
  const fanOutFollowers = async (
    client: Queryable,
    req: FastifyRequest,
    input: { workspaceId: string; targetId: string; actorId: string; activityId: string; activityKind: string },
  ): Promise<void> => {
    const { recipients, truncated } = await resolveFollowers(
      {
        directFollowers: (id) => directFollowers(input.workspaceId, id),
        parentOf: (id) => parentOf(input.workspaceId, id),
      },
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
      const r = await outbox.enqueue(ev, client);
      if (r.inserted) enqueued++;
    }
    bump(req, { surface: 'follow', followerEventsEnqueued: enqueued, fanOutTruncated: truncated ? 1 : 0 });
  };

  // ----------------------------------------------------------------------------------------------
  // US1 — Comments
  // ----------------------------------------------------------------------------------------------

  // POST /v1/nodes/:id/comments — create a comment (or reply) on a readable node/comment.
  app.post(
    '/v1/nodes/:id/comments',
    {
      schema: {
        params: { type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'string', minLength: 1 } } },
        body: {
          type: 'object',
          required: ['body'],
          additionalProperties: false,
          properties: { body: { type: 'string' }, parentId: { type: 'string', minLength: 1 } },
        },
      },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      authorize(p, 'node:create');
      const { id } = req.params as { id: string };
      const body = req.body as { body: string; parentId?: string };
      await enforceRateLimit(req, `${p.accountId}:${p.workspaceId}`, 'comment');
      const bodyText = validateCommentBody(body.body);

      // The immediate parent: a reply parent (a Comment) when parentId is supplied, else the node :id.
      const parentTargetId = body.parentId ?? id;
      const parentNode = await graph.getNode(p.workspaceId, parentTargetId); // typed 404 / cross-ws
      assertCanReadTarget(policy, p, parentNode);
      // Thread root resolution (INV-5): the root must resolve to exactly one non-Comment node.
      await resolveThreadRoot(parentTargetId, async (nid) => {
        const n = await graph.getNode(p.workspaceId, nid).catch(() => null);
        if (!n) return null;
        return { id: n.id, type: n.type, parentId: n.type === 'Comment' ? commentParentId(n) : null };
      });

      const bodyDocId = uuidv7();
      const created = await withTransaction(pool, async (client) => {
        const node = await graph.createNode(
          {
            workspaceId: p.workspaceId,
            type: 'Comment',
            properties: { bodyDocId, parentId: parentTargetId, resolved: false },
            createdBy: p.accountId,
          },
          client,
        );
        // part_of → parent target (node or parent comment); created_by self-edge for graph traceability.
        await client.query(
          `INSERT INTO edges (id, workspace_id, from_id, to_id, type) VALUES ($1,$2,$3,$4,'part_of')`,
          [uuidv7(), p.workspaceId, node.id, parentTargetId],
        );
        await client.query(
          `INSERT INTO edges (id, workspace_id, from_id, to_id, type, properties) VALUES ($1,$2,$3,$3,'created_by',$4::jsonb)`,
          [uuidv7(), p.workspaceId, node.id, JSON.stringify({ actor: p.accountId })],
        );
        await commitBody(client, p.workspaceId, bodyDocId, bodyText);
        await audit.append(client, {
          workspaceId: p.workspaceId,
          actorId: p.accountId,
          action: 'comment.created',
          target: node.id,
          payload: { target: parentTargetId, bodyDocId },
          ip: req.ip,
        });
        const mention = await reconcileAndNotifyMentions(client, req, p.workspaceId, p.accountId, node.id, bodyText);
        // Follower fan-out: a new comment is tracked activity on its target node (FR-015).
        await fanOutFollowers(client, req, {
          workspaceId: p.workspaceId,
          targetId: parentTargetId,
          actorId: p.accountId,
          activityId: `comment:${node.id}`,
          activityKind: 'comment',
        });
        return { node, unresolved: mention.unresolved };
      });
      reply.code(201);
      return envelope(await toCommentOut(created.node), { unresolvedMentions: created.unresolved });
    },
  );

  // GET /v1/nodes/:id/comments — list a node's comments (+ threaded replies), chronological.
  app.get(
    '/v1/nodes/:id/comments',
    {
      schema: { params: { type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'string', minLength: 1 } } } },
    },
    async (req) => {
      const p = requirePrincipal(req);
      authorize(p, 'node:read');
      const { id } = req.params as { id: string };
      const target = await graph.getNode(p.workspaceId, id); // typed 404 / cross-workspace isolation
      assertCanReadTarget(policy, p, target);
      // All comment nodes whose part_of resolves (directly or transitively) to this target. We collect
      // comments part_of the target, then comments part_of those comments, breadth-first (bounded).
      const collected: GraphNode[] = [];
      let frontier = [id];
      const seen = new Set<string>();
      for (let depth = 0; depth < 64 && frontier.length > 0; depth++) {
        const inbound = await pool.query<{ from_id: string }>(
          `SELECT from_id FROM edges WHERE workspace_id=$1 AND to_id = ANY($2) AND type='part_of' AND deleted IS NULL`,
          [p.workspaceId, frontier],
        );
        const next: string[] = [];
        for (const row of inbound.rows) {
          if (seen.has(row.from_id)) continue;
          seen.add(row.from_id);
          const node = await graph.getNode(p.workspaceId, row.from_id).catch(() => null);
          if (node && node.type === 'Comment' && node.deleted == null) {
            collected.push(node);
            next.push(node.id);
          }
        }
        frontier = next;
      }
      const ordered = orderCommentsChronologically(collected);
      const out = await Promise.all(ordered.map(toCommentOut));
      return envelope(out);
    },
  );

  // PATCH /v1/comments/:id — author-or-admin edit (body as a CRDT op) + toggle resolved (LWW).
  app.patch(
    '/v1/comments/:id',
    {
      schema: {
        params: { type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'string', minLength: 1 } } },
        body: { type: 'object', additionalProperties: false, properties: { body: { type: 'string' }, resolved: { type: 'boolean' } } },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      authorize(p, 'node:update');
      const { id } = req.params as { id: string };
      const patch = req.body as { body?: string; resolved?: boolean };
      await enforceRateLimit(req, `${p.accountId}:${p.workspaceId}`, 'comment');
      const comment = await loadComment(p.workspaceId, id);
      assertCommentOwnerOrAdmin(p, comment);
      const bodyDocId = comment.properties['bodyDocId'] as string;

      const newText = patch.body !== undefined ? validateCommentBody(patch.body) : undefined;
      const updated = await withTransaction(pool, async (client) => {
        if (patch.resolved !== undefined) {
          await graph.updateNode(p.workspaceId, id, { resolved: patch.resolved }, client);
        }
        if (newText !== undefined) {
          await commitBody(client, p.workspaceId, bodyDocId, newText);
          await reconcileAndNotifyMentions(client, req, p.workspaceId, p.accountId, id, newText);
        }
        await audit.append(client, {
          workspaceId: p.workspaceId,
          actorId: p.accountId,
          action: 'comment.updated',
          target: id,
          payload: { bodyEdited: newText !== undefined, resolved: patch.resolved },
          ip: req.ip,
        });
        return graph.getNode(p.workspaceId, id);
      });
      return envelope(await toCommentOut(updated));
    },
  );

  // DELETE /v1/comments/:id — tombstone soft-delete (history preserved, thread root kept).
  app.delete(
    '/v1/comments/:id',
    {
      schema: { params: { type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'string', minLength: 1 } } } },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      authorize(p, 'node:delete');
      const { id } = req.params as { id: string };
      const comment = await loadComment(p.workspaceId, id);
      assertCommentOwnerOrAdmin(p, comment);
      await withTransaction(pool, async (client) => {
        await graph.deleteNode(p.workspaceId, id, client); // soft-delete (tombstone, Art. V)
        await audit.append(client, {
          workspaceId: p.workspaceId,
          actorId: p.accountId,
          action: 'comment.deleted',
          target: id,
          payload: { soft: true },
          ip: req.ip,
        });
      });
      return reply.code(204).send();
    },
  );

  // ----------------------------------------------------------------------------------------------
  // US2 — Mentions inbox
  // ----------------------------------------------------------------------------------------------

  // GET /v1/mentions/inbox — every comment that mentions the requester, newest first, workspace-scoped.
  app.get('/v1/mentions/inbox', async (req) => {
    const p = requirePrincipal(req);
    authorize(p, 'node:read');
    const { rows } = await pool.query<{ from_id: string; created: string }>(
      `SELECT from_id, created FROM edges
       WHERE workspace_id=$1 AND type='mentions' AND properties->>'recipient'=$2 AND deleted IS NULL
       ORDER BY created DESC`,
      [p.workspaceId, p.accountId],
    );
    const out: CommentOut[] = [];
    for (const row of rows) {
      const node = await graph.getNode(p.workspaceId, row.from_id).catch(() => null);
      if (node && node.type === 'Comment' && node.deleted == null) out.push(await toCommentOut(node));
    }
    return envelope(out);
  });

  // ----------------------------------------------------------------------------------------------
  // US3 — Followers / subscriptions
  // ----------------------------------------------------------------------------------------------

  // POST /v1/nodes/:id/follow — idempotent follow.
  app.post(
    '/v1/nodes/:id/follow',
    {
      schema: { params: { type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'string', minLength: 1 } } } },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      authorize(p, 'edge:create');
      const { id } = req.params as { id: string };
      const target = await graph.getNode(p.workspaceId, id);
      assertCanReadTarget(policy, p, target);
      const edge = await withTransaction(pool, async (client) => {
        // Idempotent via the 0012 unique index: reuse a live edge, else insert one.
        const existing = await client.query<{ id: string }>(
          `SELECT id FROM edges WHERE workspace_id=$1 AND to_id=$2 AND type='subscribed_to' AND properties->>'actor'=$3 AND deleted IS NULL`,
          [p.workspaceId, id, p.accountId],
        );
        if (existing.rows[0]) return { id: existing.rows[0].id, reused: true };
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO edges (id, workspace_id, from_id, to_id, type, properties)
           VALUES ($1,$2,$3,$3,'subscribed_to',$4::jsonb)
           ON CONFLICT (workspace_id, to_id, (properties->>'actor')) WHERE type='subscribed_to' AND deleted IS NULL DO NOTHING
           RETURNING id`,
          [uuidv7(), p.workspaceId, id, JSON.stringify({ actor: p.accountId })],
        );
        if (inserted.rows[0]) {
          await audit.append(client, {
            workspaceId: p.workspaceId,
            actorId: p.accountId,
            action: 'follow.created',
            target: id,
            payload: { node: id },
            ip: req.ip,
          });
          return { id: inserted.rows[0].id, reused: false };
        }
        // Lost the race to a concurrent follow → reuse the now-existing edge.
        const after = await client.query<{ id: string }>(
          `SELECT id FROM edges WHERE workspace_id=$1 AND to_id=$2 AND type='subscribed_to' AND properties->>'actor'=$3 AND deleted IS NULL`,
          [p.workspaceId, id, p.accountId],
        );
        return { id: after.rows[0]!.id, reused: true };
      });
      reply.code(201);
      return envelope({ id: edge.id, node: id, following: true });
    },
  );

  // DELETE /v1/nodes/:id/follow — unfollow (tombstone the edge).
  app.delete(
    '/v1/nodes/:id/follow',
    {
      schema: { params: { type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'string', minLength: 1 } } } },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      authorize(p, 'edge:create');
      const { id } = req.params as { id: string };
      await withTransaction(pool, async (client) => {
        const res = await client.query(
          `UPDATE edges SET deleted = now() WHERE workspace_id=$1 AND to_id=$2 AND type='subscribed_to' AND properties->>'actor'=$3 AND deleted IS NULL`,
          [p.workspaceId, id, p.accountId],
        );
        if ((res.rowCount ?? 0) > 0) {
          await audit.append(client, {
            workspaceId: p.workspaceId,
            actorId: p.accountId,
            action: 'follow.deleted',
            target: id,
            payload: { node: id },
            ip: req.ip,
          });
        }
      });
      return reply.code(204).send();
    },
  );

  // GET /v1/subscriptions — the requester's followed nodes, workspace-scoped.
  app.get('/v1/subscriptions', async (req) => {
    const p = requirePrincipal(req);
    authorize(p, 'node:read');
    const { rows } = await pool.query<{ to_id: string; created: string }>(
      `SELECT to_id, created FROM edges
       WHERE workspace_id=$1 AND type='subscribed_to' AND properties->>'actor'=$2 AND deleted IS NULL
       ORDER BY created DESC`,
      [p.workspaceId, p.accountId],
    );
    return envelope(rows.map((r) => ({ nodeId: r.to_id, since: r.created })));
  });

  // ----------------------------------------------------------------------------------------------
  // US4 — Reactions
  // ----------------------------------------------------------------------------------------------

  // POST /v1/nodes/:id/reactions — add an emoji reaction (idempotent, rate-limited).
  app.post(
    '/v1/nodes/:id/reactions',
    {
      schema: {
        params: { type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'string', minLength: 1 } } },
        body: { type: 'object', required: ['emoji'], additionalProperties: false, properties: { emoji: { type: 'string', minLength: 1, maxLength: 32 } } },
      },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      authorize(p, 'edge:create');
      const { id } = req.params as { id: string };
      const { emoji } = req.body as { emoji: string };
      await enforceRateLimit(req, `${p.accountId}:${p.workspaceId}`, 'react');
      const target = await graph.getNode(p.workspaceId, id);
      assertCanReadTarget(policy, p, target);
      const edge = await withTransaction(pool, async (client) => {
        const existing = await client.query<{ id: string }>(
          `SELECT id FROM edges WHERE workspace_id=$1 AND to_id=$2 AND type='reacted_to' AND properties->>'actor'=$3 AND properties->>'emoji'=$4 AND deleted IS NULL`,
          [p.workspaceId, id, p.accountId, emoji],
        );
        if (existing.rows[0]) return { id: existing.rows[0].id, reused: true };
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO edges (id, workspace_id, from_id, to_id, type, properties)
           VALUES ($1,$2,$3,$3,'reacted_to',$4::jsonb)
           ON CONFLICT (workspace_id, to_id, (properties->>'actor'), (properties->>'emoji')) WHERE type='reacted_to' AND deleted IS NULL DO NOTHING
           RETURNING id`,
          [uuidv7(), p.workspaceId, id, JSON.stringify({ actor: p.accountId, emoji })],
        );
        if (inserted.rows[0]) {
          await audit.append(client, {
            workspaceId: p.workspaceId,
            actorId: p.accountId,
            action: 'reaction.added',
            target: id,
            payload: { node: id, emoji },
            ip: req.ip,
          });
          // A reaction on a node is tracked activity for its followers (FR-015, reuse T042 fan-out).
          await fanOutFollowers(client, req, {
            workspaceId: p.workspaceId,
            targetId: id,
            actorId: p.accountId,
            activityId: `reaction:${inserted.rows[0].id}`,
            activityKind: 'reaction',
          });
          return { id: inserted.rows[0].id, reused: false };
        }
        const after = await client.query<{ id: string }>(
          `SELECT id FROM edges WHERE workspace_id=$1 AND to_id=$2 AND type='reacted_to' AND properties->>'actor'=$3 AND properties->>'emoji'=$4 AND deleted IS NULL`,
          [p.workspaceId, id, p.accountId, emoji],
        );
        return { id: after.rows[0]!.id, reused: true };
      });
      reply.code(201);
      return envelope({ id: edge.id, node: id, emoji });
    },
  );

  // DELETE /v1/nodes/:id/reactions — remove the requester's emoji reaction (observed-remove tombstone).
  app.delete(
    '/v1/nodes/:id/reactions',
    {
      schema: {
        params: { type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'string', minLength: 1 } } },
        body: { type: 'object', required: ['emoji'], additionalProperties: false, properties: { emoji: { type: 'string', minLength: 1, maxLength: 32 } } },
      },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      authorize(p, 'edge:create');
      const { id } = req.params as { id: string };
      const { emoji } = req.body as { emoji: string };
      await withTransaction(pool, async (client) => {
        const res = await client.query(
          `UPDATE edges SET deleted = now() WHERE workspace_id=$1 AND to_id=$2 AND type='reacted_to' AND properties->>'actor'=$3 AND properties->>'emoji'=$4 AND deleted IS NULL`,
          [p.workspaceId, id, p.accountId, emoji],
        );
        if ((res.rowCount ?? 0) > 0) {
          await audit.append(client, {
            workspaceId: p.workspaceId,
            actorId: p.accountId,
            action: 'reaction.removed',
            target: id,
            payload: { node: id, emoji },
            ip: req.ip,
          });
        }
      });
      return reply.code(204).send();
    },
  );

  // GET /v1/nodes/:id/reactions — reactions grouped by emoji with counts + reactors (folded OR-set).
  app.get(
    '/v1/nodes/:id/reactions',
    {
      schema: { params: { type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'string', minLength: 1 } } } },
    },
    async (req) => {
      const p = requirePrincipal(req);
      authorize(p, 'node:read');
      const { id } = req.params as { id: string };
      const target = await graph.getNode(p.workspaceId, id);
      assertCanReadTarget(policy, p, target);
      // Fold over ALL reacted_to edges (live + tombstoned) so the OR-set add-wins observed-remove logic
      // is the single source of truth for the converged set (FR-022), workspace-scoped.
      const { rows } = await pool.query<{ id: string; actor: string; emoji: string; deleted: string | null }>(
        `SELECT id, properties->>'actor' AS actor, properties->>'emoji' AS emoji, deleted FROM edges
         WHERE workspace_id=$1 AND to_id=$2 AND type='reacted_to'`,
        [p.workspaceId, id],
      );
      const edges: ReactionEdge[] = rows
        .filter((r) => r.actor != null && r.emoji != null)
        .map((r) => ({ id: r.id, reactor: r.actor, emoji: r.emoji, removed: r.deleted != null }));
      return envelope(groupReactionsByEmoji(foldReactions(edges)));
    },
  );
}
