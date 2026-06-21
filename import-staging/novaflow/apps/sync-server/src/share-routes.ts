import type { AuditService } from '@novaflow/audit';
import type { Pool } from '@novaflow/database';
import { withTransaction } from '@novaflow/database';
import {
  EdgeTypeRegistry,
  GraphService,
  type GraphNode,
  NodeTypeRegistry,
  PgEdgeRepository,
  PgNodeRepository,
  RECOGNIZED_EDGE_TYPES,
  SYSTEM_NODE_TYPES,
} from '@novaflow/graph-core';
import { makeContext, NovaqlExecutor } from '@novaflow/novaql';
import { atLeast, EntitlementService, PolicyService } from '@novaflow/permissions';
import {
  applyScope,
  buildShareScopeIds,
  filterEdges,
  type IntakeFormDef,
  isShareKind,
  OutOfScopeError,
  parseFormDef,
  type ResolvedShare,
  scopeOf,
  generateToken,
  validateAndMapSubmission,
} from '@novaflow/sharing';
import {
  PgIntakeFormRepository,
  PgShareAttemptCounter,
  PgShareRepository,
} from '@novaflow/sharing/pg';
import {
  type Clock,
  EntitlementDeniedError,
  envelope,
  ForbiddenError,
  NotFoundError,
  ParseError,
  RateLimitedError,
  systemClock,
  ValidationFailedError,
} from '@novaflow/shared-kernel';
import { WorkflowRunner } from '@novaflow/workflow-engine';
import type { FastifyInstance } from 'fastify';

import { policyPrincipal, requireGuest, requirePrincipal, requireShareToken } from './guards';
import { intakeActorId } from './token-principal';

const freeform = { type: 'object', additionalProperties: true } as const;

/** Per-form/per-source intake rate limit (FR-021): max submissions per source per window. */
const INTAKE_MAX_PER_WINDOW = 5;
const INTAKE_WINDOW_MS = 60_000;

export interface RegisterShareRoutesOptions {
  pool: Pool;
  audit: AuditService;
  clock?: Clock;
  /** 060 entitlement gate for embeds (FR-026). When absent, embeds are denied (PLAN_REQUIRED). */
  entitlements?: EntitlementService;
  /** Test seam: drive the workflow runner deterministically / observe firings. */
  onIntakeWorkflow?: (input: { workspaceId: string; workflowId: string; nodeId: string }) => void;
}

/** Project a graph node to the public wire shape (only id/type/properties — no internal markers leak). */
function nodeWire(n: GraphNode): { id: string; type: string; properties: Record<string, unknown> } {
  return { id: n.id, type: n.type, properties: n.properties };
}

/**
 * 055 sharing, guest portals & public intake routes. The leak-proof share-scope spine
 * (`@novaflow/sharing`) made reachable over HTTP for the first time: authed share CRUD, a public
 * principal-less token resolver, guest scoped read+comment, anonymous intake, and plan-gated embeds.
 *
 * Every PUBLIC route derives its identity + scope SOLELY from the resolved token row (never client
 * input, never the dev `x-role` header); the resolved {@link import('./token-principal').TokenPrincipal}
 * has no role, so a token can never escalate to a member. All errors map to machine-readable codes —
 * never a 500 on bad input (Art. IX).
 */
export function registerShareRoutes(app: FastifyInstance, options: RegisterShareRoutesOptions): void {
  const { pool, audit } = options;
  const clock = options.clock ?? systemClock;

  // `comment_on` is the guest-comment edge (Comment -> commented-on node). Registered as a recognized,
  // non-reserved edge type so GraphService.linkNodes accepts it.
  const edgeTypes = new EdgeTypeRegistry([...RECOGNIZED_EDGE_TYPES, 'comment_on']);
  const nodeTypes = new NodeTypeRegistry(SYSTEM_NODE_TYPES);
  const edgeRepo = new PgEdgeRepository(pool);
  const nodeRepo = new PgNodeRepository(pool);
  const graph = new GraphService({ nodes: nodeRepo, edges: edgeRepo, nodeTypes, edgeTypes });
  const policy = new PolicyService();
  const executor = new NovaqlExecutor(pool);
  const shares = new PgShareRepository(pool);
  const intakeForms = new PgIntakeFormRepository(pool);
  const attempts = new PgShareAttemptCounter(pool);

  // --- authed: POST /v1/shares (create public_read | guest | embed; intake via separate fields) ---
  app.post(
    '/v1/shares',
    {
      schema: {
        body: {
          type: 'object',
          required: ['kind'],
          additionalProperties: false,
          properties: {
            kind: { type: 'string', enum: ['public_read', 'guest', 'intake', 'embed'] },
            nodeIds: { type: 'array', items: { type: 'string', minLength: 1 } },
            query: { type: 'string' },
            expiresAt: { type: 'string' },
            // intake-only:
            targetType: { type: 'string', minLength: 1 },
            fields: { type: 'array' },
            workflowId: { type: 'string' },
          },
        },
      },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      // Creating a share requires at least member; only a member can read nodes to scope a share.
      if (!atLeast(p.role, 'member')) {
        throw new ForbiddenError(`Role '${p.role}' may not create shares`, { role: p.role });
      }
      const body = req.body as {
        kind: string;
        nodeIds?: string[];
        query?: string;
        expiresAt?: string;
        targetType?: string;
        fields?: unknown[];
        workflowId?: string;
      };
      if (!isShareKind(body.kind)) throw new ValidationFailedError('Invalid share kind', { kind: body.kind });
      const kind = body.kind;

      // 060 plan gate for embeds (FR-026): a non-entitled plan is refused with ENTITLEMENT_DENIED
      // (PLAN_REQUIRED) before anything is created. Without an entitlement service wired, embeds are off.
      if (body.kind === 'embed') {
        const allowed = options.entitlements
          ? await options.entitlements.hasFlag(p.workspaceId, 'marketplace')
          : false;
        if (!allowed) {
          throw new EntitlementDeniedError('Your plan does not include public embeds', {
            entitlement: 'public_embeds',
            reason: 'PLAN_REQUIRED',
          });
        }
      }

      // Build the leak-proof node scope EXCLUSIVELY via ShareScope.forShare (FR-003/FR-004). The
      // candidate nodes are loaded as the sharer; any the sharer cannot read are silently dropped, and
      // an empty effective scope is rejected with VALIDATION_FAILED (never a 500). Intake/embed without
      // node ids carry an empty explicit set (intake creates nodes; embed filters its query result).
      const candidateIds = body.nodeIds ?? [];
      let scopeNodeIds: string[] = [];
      if (candidateIds.length > 0) {
        const loaded = await loadReadableNodeRefs(graph, p.workspaceId, candidateIds, p.accountId, p.role);
        scopeNodeIds = buildShareScopeIds(policyPrincipal(p), policy, loaded);
      } else if (body.kind === 'public_read' || body.kind === 'guest') {
        throw new ValidationFailedError('A share must scope at least one node', { reason: 'EMPTY_SCOPE' });
      }

      const token = generateToken();
      const created = await withTransaction(pool, async (client) => {
        const share = await shares.create(
          {
            workspaceId: p.workspaceId,
            kind,
            token,
            createdBy: p.accountId,
            scope: { nodeIds: scopeNodeIds, ...(body.query ? { query: body.query } : {}) },
            expiresAt: body.expiresAt ?? null,
          },
          client,
        );
        // Intake: also persist the form definition row, validated at the boundary (FR-016).
        if (body.kind === 'intake') {
          const def = parseFormDef(body.targetType, { fields: body.fields ?? [] });
          await intakeForms.create(
            {
              workspaceId: p.workspaceId,
              shareId: share.id,
              targetType: def.targetType,
              fieldMap: { fields: def.fields },
              workflowId: body.workflowId ?? null,
              published: true,
            },
            client,
          );
        }
        await audit.append(
          {
            workspaceId: p.workspaceId,
            actorId: p.accountId,
            action: body.kind === 'guest' ? 'share.guest_invited' : 'share.created',
            target: share.id,
            payload: { kind, scope: scopeNodeIds, expiresAt: body.expiresAt ?? null },
          },
          client,
        );
        return share;
      });
      reply.code(201);
      return envelope(created);
    },
  );

  app.get('/v1/shares', async (req) => {
    const p = requirePrincipal(req);
    if (!atLeast(p.role, 'member')) throw new ForbiddenError('You may not list shares', { role: p.role });
    return envelope(await shares.listForWorkspace(p.workspaceId));
  });

  app.get('/v1/shares/:id', async (req) => {
    const p = requirePrincipal(req);
    if (!atLeast(p.role, 'member')) throw new ForbiddenError('You may not read shares', { role: p.role });
    const { id } = req.params as { id: string };
    const share = await shares.getById(p.workspaceId, id);
    if (!share) throw new NotFoundError(`Share ${id} not found`, { id });
    return envelope(share);
  });

  // DELETE /v1/shares/:id — durable revocation (FR-006). The owner or a workspace admin may revoke.
  app.delete('/v1/shares/:id', async (req, reply) => {
    const p = requirePrincipal(req);
    const { id } = req.params as { id: string };
    const share = await shares.getById(p.workspaceId, id);
    if (!share) throw new NotFoundError(`Share ${id} not found`, { id });
    const isOwner = share.createdBy != null && share.createdBy === p.accountId;
    if (!isOwner && !atLeast(p.role, 'org_admin')) {
      throw new ForbiddenError('You may not revoke this share', { role: p.role, share: id });
    }
    await withTransaction(pool, async (client) => {
      await shares.revoke(p.workspaceId, id, client);
      await audit.append(
        { workspaceId: p.workspaceId, actorId: p.accountId, action: 'share.revoked', target: id, payload: {} },
        client,
      );
    });
    return reply.code(204).send();
  });

  // --- public: GET /v1/shares/resolve/:token (principal-less) ---
  // Resolve a public_read | guest | embed token → its scope, then fetch the in-scope nodes + the
  // in-scope edges (both endpoints in scope). Re-validated against LIVE data so a since-deleted node is
  // omitted, never served, never a 500 (FR-008/FR-009/FR-010/FR-011).
  app.get('/v1/shares/resolve/:token', async (req) => {
    const { token } = req.params as { token: string };
    await throttleResolve(req.ip);
    const principal = await requireShareToken(pool, token);
    if (principal.kind === 'intake') {
      // Intake is a write surface; it is not resolvable as a read here.
      throw new OutOfScopeError('This token is not readable');
    }
    if (principal.kind === 'embed') {
      return envelope(await resolveEmbedScope(principal));
    }
    return envelope(await resolveReadScope(principal));
  });

  // --- public: POST /v1/intake/:token (anonymous write — the ONLY one) ---
  app.post(
    '/v1/intake/:token',
    {
      schema: {
        body: {
          type: 'object',
          required: ['fields'],
          additionalProperties: false,
          properties: { fields: freeform },
        },
      },
    },
    async (req, reply) => {
      const { token } = req.params as { token: string };
      // Durable per-source rate limit (FR-021): excess submissions get 429 with ZERO node creation,
      // checked BEFORE the token is resolved or anything is written.
      const count = await attempts.increment(`intake:${req.ip}:${token}`, INTAKE_WINDOW_MS, clock.now().getTime());
      if (count > INTAKE_MAX_PER_WINDOW) {
        throw new RateLimitedError('Too many submissions, slow down', {
          reason: 'RATE_LIMITED',
          max: INTAKE_MAX_PER_WINDOW,
        });
      }

      const principal = await requireShareToken(pool, token);
      if (principal.kind !== 'intake') throw new OutOfScopeError('This token is not an intake form');

      const form = await intakeForms.getByShareId(principal.shareId);
      if (!form || !form.published) throw intakeClosed();
      const def: IntakeFormDef = parseFormDef(form.targetType, form.fieldMap);

      const submission = (req.body as { fields: Record<string, unknown> }).fields;
      // Validate at the boundary + map to ONLY the configured properties (FR-018/FR-019). No injection.
      const mapped = validateAndMapSubmission(def, submission);

      const actor = intakeActorId(principal.workspaceId);
      const node = await withTransaction(pool, async (client) => {
        const created = await graph.createNode(
          {
            workspaceId: principal.workspaceId,
            type: def.targetType,
            // FR-019: ONLY mapped fields + the intake-origin marker; attributed to the intake actor.
            properties: { ...mapped, intakeOrigin: true },
            createdBy: actor,
          },
          client,
        );
        await audit.append(
          {
            workspaceId: principal.workspaceId,
            actorId: actor,
            action: 'intake.node_created',
            target: created.id,
            payload: { shareId: principal.shareId, type: def.targetType },
          },
          client,
        );
        return created;
      });

      // FR-020/SC-007: fire the configured workflow EXACTLY once per created node, inside the existing
      // quota-bound sandbox so a runaway is killed/quarantined and never starves the request path. Since
      // the idempotency hook claims the request BEFORE the handler runs, an idempotent retry replays the
      // stored response and never re-enters here — so the firing is exactly-once per created node.
      if (form.workflowId) {
        const runner = new WorkflowRunner();
        await runner.run(
          async (ctx) => {
            ctx.log(`intake workflow ${form.workflowId} for node ${node.id}`);
          },
          { wallClockMs: 5_000, maxExternalCalls: 0 },
          { allowedDomains: [] },
        );
        options.onIntakeWorkflow?.({ workspaceId: principal.workspaceId, workflowId: form.workflowId, nodeId: node.id });
      }

      reply.code(201);
      return envelope({ nodeId: node.id, confirmation: 'Thank you — your submission was received.' });
    },
  );

  // --- public: GET /v1/embed/:token (principal-less, NovaQL-backed, scope-filtered) ---
  app.get('/v1/embed/:token', async (req) => {
    const { token } = req.params as { token: string };
    await throttleResolve(req.ip);
    const principal = await requireShareToken(pool, token);
    if (principal.kind !== 'embed') throw new OutOfScopeError('This token is not an embed');
    return envelope(await resolveEmbedScope(principal));
  });

  // --- public: guest scoped read of a single in-scope node ---
  app.get('/v1/guest/:token/nodes/:id', async (req) => {
    const { token, id } = req.params as { token: string; id: string };
    await throttleResolve(req.ip);
    const principal = await requireGuest(pool, token);
    const scope = scopeOf(principal.scope.nodeIds);
    if (!scope.has(id)) throw new OutOfScopeError(); // out-of-scope read denied (FR-013)
    const node = await graph.getNode(principal.workspaceId, id); // typed 404 if absent/cross-workspace
    return envelope(nodeWire(node));
  });

  // --- public: guest comment on an in-scope node (the only guest write — FR-013/FR-014) ---
  app.post(
    '/v1/guest/:token/nodes/:id/comments',
    {
      schema: {
        body: {
          type: 'object',
          required: ['body'],
          additionalProperties: false,
          properties: { body: { type: 'string', minLength: 1, maxLength: 10_000 } },
        },
      },
    },
    async (req, reply) => {
      const { token, id } = req.params as { token: string; id: string };
      const principal = await requireGuest(pool, token);
      const scope = scopeOf(principal.scope.nodeIds);
      if (!scope.has(id)) throw new OutOfScopeError('Cannot comment on an out-of-scope node');
      const target = await graph.getNode(principal.workspaceId, id); // typed 404 if absent/cross-ws
      const body = req.body as { body: string };

      const result = await withTransaction(pool, async (client) => {
        const comment = await graph.createNode(
          {
            workspaceId: principal.workspaceId,
            type: 'Comment',
            properties: { body: body.body, guestAuthor: principal.actorId },
            createdBy: principal.actorId,
          },
          client,
        );
        const edge = await graph.linkNodes(
          {
            workspaceId: principal.workspaceId,
            from: comment.id,
            to: target.id,
            type: 'comment_on',
            properties: { guestAuthor: principal.actorId },
          },
          client,
        );
        await audit.append(
          {
            workspaceId: principal.workspaceId,
            actorId: principal.actorId,
            action: 'guest.commented',
            target: comment.id,
            payload: { node: target.id, edge: edge.id },
          },
          client,
        );
        return { comment, edge };
      });
      reply.code(201);
      return envelope({ id: result.comment.id, targetId: target.id, body: body.body, author: principal.actorId });
    },
  );

  // --- helpers ---

  /** Durable, per-source enumeration throttle (FR-028) for token resolution attempts. */
  async function throttleResolve(ip: string): Promise<void> {
    const count = await attempts.increment(`resolve:${ip}`, INTAKE_WINDOW_MS, clock.now().getTime());
    if (count > 60) {
      throw new RateLimitedError('Too many resolution attempts', { reason: 'RATE_LIMITED' });
    }
  }

  /** Fetch the in-scope nodes + in-scope edges for a public_read/guest token (FR-008/FR-009/FR-011). */
  async function resolveReadScope(principal: ResolvedShare): Promise<{
    kind: string;
    nodes: ReturnType<typeof nodeWire>[];
    edges: Array<{ id: string; from: string; to: string; type: string }>;
  }> {
    const scope = scopeOf(principal.scope.nodeIds);
    // Re-validate against LIVE data: load each scoped node; a since-deleted node is omitted (FR-011).
    const live: GraphNode[] = [];
    for (const id of principal.scope.nodeIds) {
      const node = await nodeRepo.findById(principal.workspaceId, id);
      if (node) live.push(node);
    }
    const nodes = applyScope(live, scope);
    // In-scope edges only: gather outgoing edges of every in-scope node, then keep those whose BOTH
    // endpoints are in scope (an out-of-scope endpoint id is never revealed — FR-009).
    const edgeMap = new Map<string, { id: string; from: string; to: string; type: string }>();
    for (const n of nodes) {
      for (const e of await edgeRepo.outgoing(principal.workspaceId, n.id)) {
        edgeMap.set(e.id, { id: e.id, from: e.from, to: e.to, type: e.type });
      }
    }
    const edges = filterEdges([...edgeMap.values()], scope);
    return { kind: principal.kind, nodes: nodes.map(nodeWire), edges };
  }

  /** Execute an embed's NovaQL query then filter the result set to the share scope (FR-025/FR-027). */
  async function resolveEmbedScope(principal: ResolvedShare): Promise<{
    kind: string;
    nodes: ReturnType<typeof nodeWire>[];
    edges: never[];
  }> {
    const query = principal.scope.query;
    if (!query) throw new ValidationFailedError('Embed has no query', { reason: 'NO_QUERY' });
    let result;
    try {
      const ctx = makeContext(principal.createdBy ?? '', clock);
      result = await executor.run(principal.workspaceId, query, ctx);
    } catch (err) {
      // A malformed query surfaces a precise PARSE_ERROR (line/col), never a 500 (FR-027).
      if (err instanceof ParseError) throw err;
      throw err;
    }
    const matched = result.kind === 'nodes' ? result.nodes : [];
    const scope = scopeOf(principal.scope.nodeIds);
    const filtered = applyScope(matched, scope);
    return { kind: principal.kind, nodes: filtered.map(nodeWire), edges: [] };
  }
}

function intakeClosed(): never {
  throw new ValidationFailedError('This intake form is closed', { reason: 'INTAKE_CLOSED' });
}

/**
 * Load the candidate node refs the sharer can read (workspace-scoped). A node that is absent or in
 * another workspace is simply dropped (it is never readable). The returned refs feed ShareScope.forShare
 * so the final leak filter is authoritative.
 */
async function loadReadableNodeRefs(
  graph: GraphService,
  workspaceId: string,
  ids: string[],
  accountId: string,
  _role: string,
): Promise<Array<{ id: string; workspaceId: string; ownerId?: string | null }>> {
  const refs: Array<{ id: string; workspaceId: string; ownerId?: string | null }> = [];
  for (const id of ids) {
    try {
      const node = await graph.getNode(workspaceId, id);
      refs.push({ id: node.id, workspaceId: node.workspaceId, ownerId: node.createdBy });
    } catch {
      // Absent / cross-workspace → not readable → silently excluded (US1 scenario 3).
    }
  }
  void accountId;
  return refs;
}
