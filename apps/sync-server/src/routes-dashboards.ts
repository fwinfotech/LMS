import { randomUUID } from 'node:crypto';

import type { Pool } from '@novaflow/database';
import { withTransaction } from '@novaflow/database';
import type { GraphEdge, GraphNode, GraphService } from '@novaflow/graph-core';
import { atLeast, type PolicyService, type Role, ShareScope } from '@novaflow/permissions';
import {
  cloneDashboard as cloneDashboardModel,
  type Dashboard,
  isWidgetKind,
  normalizeOrder,
  type Widget,
  type WidgetKind,
  type WidgetLayout,
} from '@novaflow/reporting';
import {
  envelope,
  ForbiddenError,
  NotFoundError,
  ValidationFailedError,
} from '@novaflow/shared-kernel';
import { normalize as normalizeLayout } from '@novaflow/view-blocks';
import type { FastifyInstance } from 'fastify';

import type { AuditPort } from './audit-port';
import { authorize, policyPrincipal, requirePrincipal } from './guards';

/** The two widget edge types (049 FR-003). saved-view/board → a View node; analytic → a self-edge. */
const WIDGET_EDGE = 'dashboard_widget';
const ANALYTIC_EDGE = 'dashboard_analytic';

/** Node type for a dashboard (Art. I — a dashboard IS a graph node). */
const DASHBOARD_TYPE = 'dashboard';

const layoutSchema = {
  type: 'object',
  required: ['x', 'y', 'w', 'h'],
  additionalProperties: false,
  properties: {
    x: { type: 'integer', minimum: 0 },
    y: { type: 'integer', minimum: 0 },
    w: { type: 'integer', minimum: 1 },
    h: { type: 'integer', minimum: 1 },
  },
} as const;

export interface DashboardRoutesDeps {
  pool: Pool;
  graph: GraphService;
  policy: PolicyService;
  audit: AuditPort;
}

/** A resolved widget edge projected to the reporting Widget shape. */
function edgeToWidget(edge: GraphEdge): Widget {
  const props = edge.properties ?? {};
  const kind = (typeof props['kind'] === 'string' ? props['kind'] : 'saved-view') as WidgetKind;
  const layoutRaw = (props['layout'] ?? {}) as Partial<WidgetLayout>;
  const layout: WidgetLayout = {
    x: typeof layoutRaw.x === 'number' ? layoutRaw.x : 0,
    y: typeof layoutRaw.y === 'number' ? layoutRaw.y : 0,
    w: typeof layoutRaw.w === 'number' ? layoutRaw.w : 4,
    h: typeof layoutRaw.h === 'number' ? layoutRaw.h : 3,
  };
  // saved-view/board → the edge target (a View node). analytic → the descriptor name in properties.
  const sourceRef =
    edge.type === WIDGET_EDGE ? edge.to : typeof props['sourceRef'] === 'string' ? (props['sourceRef'] as string) : kind;
  return {
    id: edge.id,
    kind,
    layout,
    sourceRef,
    order: typeof props['order'] === 'number' ? (props['order'] as number) : 0,
    ...(props['displayOptions'] && typeof props['displayOptions'] === 'object'
      ? { displayOptions: props['displayOptions'] as Record<string, unknown> }
      : {}),
  };
}

/** Project a dashboard node + its live widget edges into the reporting Dashboard shape. */
function toDashboard(node: GraphNode, edges: readonly GraphEdge[]): Dashboard {
  const props = node.properties ?? {};
  const widgets = normalizeOrder(edges.map(edgeToWidget));
  return {
    id: node.id,
    workspaceId: node.workspaceId,
    createdBy: node.createdBy,
    title: typeof props['title'] === 'string' ? (props['title'] as string) : '(untitled dashboard)',
    widgets,
    ...(Array.isArray(props['defaultSelection'])
      ? { defaultSelection: (props['defaultSelection'] as unknown[]).filter((x): x is string => typeof x === 'string') }
      : {}),
  };
}

/**
 * Dashboards & reporting routes (049). Every read/write is workspace-scoped to the resolved principal
 * (Art. II); every mutation is server-authorized (Art. III) and appends exactly one audit entry inside
 * its transaction (Art. V, FR-022). Bad input → a typed 4xx, never a 500 (Art. IX). A dashboard is a
 * `dashboard` node; widgets are `dashboard_widget` (→ View node) / `dashboard_analytic` (self) edges.
 */
export function registerDashboardRoutes(app: FastifyInstance, deps: DashboardRoutesDeps): void {
  const { pool, graph, policy, audit } = deps;

  /** Load a dashboard node in the caller's workspace; typed 404 if absent/wrong-type/cross-workspace. */
  const loadDashboard = async (workspaceId: string, id: string): Promise<GraphNode> => {
    const node = await graph.getNode(workspaceId, id); // typed NotFound if absent/cross-workspace
    if (node.type !== DASHBOARD_TYPE) throw new NotFoundError(`Dashboard ${id} not found`, { id });
    return node;
  };

  /** Live widget edges (both kinds) outgoing from a dashboard, workspace-scoped. */
  const widgetEdges = async (workspaceId: string, dashboardId: string): Promise<GraphEdge[]> => {
    const [w, a] = await Promise.all([
      graph.outgoing(workspaceId, dashboardId, WIDGET_EDGE),
      graph.outgoing(workspaceId, dashboardId, ANALYTIC_EDGE),
    ]);
    return [...w, ...a];
  };

  /** Assert the caller owns the dashboard (or is org_admin+): only the owner edits layout/title (FR-019). */
  const assertCanMutate = (node: GraphNode, p: { accountId: string; role: Role }): void => {
    const isOwner = node.createdBy != null && node.createdBy === p.accountId;
    if (!isOwner && !atLeast(p.role, 'org_admin')) {
      throw new ForbiddenError('Only the dashboard owner may modify it', { id: node.id });
    }
  };

  // POST /v1/dashboards — create a dashboard node (FR-001/FR-002). Member+ (node:create).
  app.post(
    '/v1/dashboards',
    {
      schema: {
        body: {
          type: 'object',
          required: ['title'],
          additionalProperties: false,
          properties: {
            title: { type: 'string', minLength: 1, maxLength: 200 },
            defaultSelection: { type: 'array', items: { type: 'string', minLength: 1 }, maxItems: 1000 },
          },
        },
      },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      authorize(p, 'node:create');
      const body = req.body as { title: string; defaultSelection?: string[] };
      const node = await withTransaction(pool, async (client) => {
        const created = await graph.createNode(
          {
            workspaceId: p.workspaceId,
            type: DASHBOARD_TYPE,
            createdBy: p.accountId,
            properties: {
              title: body.title,
              ...(body.defaultSelection ? { defaultSelection: body.defaultSelection } : {}),
            },
          },
          client,
        );
        await audit.append(client, {
          workspaceId: p.workspaceId,
          actorId: p.accountId,
          action: 'dashboard.created',
          target: created.id,
          payload: { title: body.title },
          ip: req.ip,
        });
        return created;
      });
      reply.code(201);
      return envelope(toDashboard(node, []));
    },
  );

  // GET /v1/dashboards — list the workspace's dashboards (FR-018). Member+ (node:read).
  app.get('/v1/dashboards', async (req) => {
    const p = requirePrincipal(req);
    authorize(p, 'node:read');
    const nodes = await graph.query(p.workspaceId, { type: DASHBOARD_TYPE });
    const dashboards = await Promise.all(
      nodes.map(async (n) => toDashboard(n, await widgetEdges(p.workspaceId, n.id))),
    );
    return envelope(dashboards);
  });

  // GET /v1/dashboards/:id — read one dashboard with its widgets/layout (FR-018, SC-001).
  app.get('/v1/dashboards/:id', async (req) => {
    const p = requirePrincipal(req);
    authorize(p, 'node:read');
    const { id } = req.params as { id: string };
    const node = await loadDashboard(p.workspaceId, id);
    return envelope(toDashboard(node, await widgetEdges(p.workspaceId, id)));
  });

  // PATCH /v1/dashboards/:id — rename / set default selection (FR-002). Owner-only (FR-019).
  app.patch(
    '/v1/dashboards/:id',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            title: { type: 'string', minLength: 1, maxLength: 200 },
            defaultSelection: { type: 'array', items: { type: 'string', minLength: 1 }, maxItems: 1000 },
          },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      authorize(p, 'node:update');
      const { id } = req.params as { id: string };
      const body = req.body as { title?: string; defaultSelection?: string[] };
      const node = await loadDashboard(p.workspaceId, id);
      assertCanMutate(node, p);
      const patch: Record<string, unknown> = {};
      if (body.title !== undefined) patch['title'] = body.title;
      if (body.defaultSelection !== undefined) patch['defaultSelection'] = body.defaultSelection;
      const updated = await withTransaction(pool, async (client) => {
        const next = await graph.updateNode(p.workspaceId, id, patch, client);
        await audit.append(client, {
          workspaceId: p.workspaceId,
          actorId: p.accountId,
          action: 'dashboard.updated',
          target: id,
          payload: { fields: Object.keys(patch) },
          ip: req.ip,
        });
        return next;
      });
      return envelope(toDashboard(updated, await widgetEdges(p.workspaceId, id)));
    },
  );

  // DELETE /v1/dashboards/:id — remove the dashboard + its widget edges, NEVER the sources (FR-002).
  app.delete('/v1/dashboards/:id', async (req, reply) => {
    const p = requirePrincipal(req);
    authorize(p, 'node:delete');
    const { id } = req.params as { id: string };
    const node = await loadDashboard(p.workspaceId, id);
    assertCanMutate(node, p);
    const edges = await widgetEdges(p.workspaceId, id);
    await withTransaction(pool, async (client) => {
      // Soft-delete the widget edges first (referenced Views/analytics are untouched).
      for (const e of edges) {
        await client.query(`UPDATE edges SET deleted = now() WHERE id=$1 AND workspace_id=$2 AND deleted IS NULL`, [
          e.id,
          p.workspaceId,
        ]);
      }
      await graph.deleteNode(p.workspaceId, id, client);
      await audit.append(client, {
        workspaceId: p.workspaceId,
        actorId: p.accountId,
        action: 'dashboard.deleted',
        target: id,
        payload: { widgets: edges.length },
        ip: req.ip,
      });
    });
    return reply.code(204).send();
  });

  // POST /v1/dashboards/:id/widgets — add a widget (FR-003/FR-004). Owner-only.
  app.post(
    '/v1/dashboards/:id/widgets',
    {
      schema: {
        body: {
          type: 'object',
          required: ['kind', 'sourceRef'],
          additionalProperties: false,
          properties: {
            kind: { type: 'string' },
            sourceRef: { type: 'string', minLength: 1 },
            layout: layoutSchema,
            displayOptions: { type: 'object', additionalProperties: true },
          },
        },
      },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      authorize(p, 'edge:create');
      const { id } = req.params as { id: string };
      const body = req.body as {
        kind: string;
        sourceRef: string;
        layout?: WidgetLayout;
        displayOptions?: Record<string, unknown>;
      };
      if (!isWidgetKind(body.kind)) {
        throw new ValidationFailedError('Invalid widget kind', { kind: body.kind });
      }
      const node = await loadDashboard(p.workspaceId, id);
      assertCanMutate(node, p);
      const existing = await widgetEdges(p.workspaceId, id);
      const order = existing.length;
      const layout = body.layout ?? { x: 0, y: 0, w: 4, h: 3 };
      // Only a `saved-view` widget binds to a View NODE (a dashboard_widget edge → that node). Every
      // other kind (board/forecast/cycle-time/cpm) is a backend analytic carried on a self-edge — its
      // sourceRef is a descriptor/collection name, not a node id (FR-003).
      const isSavedView = body.kind === 'saved-view';

      const edge = await withTransaction(pool, async (client) => {
        let created: GraphEdge;
        if (isSavedView) {
          // saved-view/board widget: a dashboard_widget edge → the View node (must exist, workspace-scoped).
          created = await graph.linkNodes(
            {
              workspaceId: p.workspaceId,
              from: id,
              to: body.sourceRef,
              type: WIDGET_EDGE,
              properties: {
                kind: body.kind,
                layout,
                order,
                ...(body.displayOptions ? { displayOptions: body.displayOptions } : {}),
              },
            },
            client,
          );
        } else {
          // analytic widget: a dashboard_analytic SELF-edge (dashboard→dashboard) carrying the descriptor.
          created = await graph.linkNodes(
            {
              workspaceId: p.workspaceId,
              from: id,
              to: id,
              type: ANALYTIC_EDGE,
              properties: {
                kind: body.kind,
                sourceRef: body.sourceRef,
                layout,
                order,
                ...(body.displayOptions ? { displayOptions: body.displayOptions } : {}),
              },
            },
            client,
          );
        }
        await audit.append(client, {
          workspaceId: p.workspaceId,
          actorId: p.accountId,
          action: 'dashboard.widget.added',
          target: id,
          payload: { widget: created.id, kind: body.kind },
          ip: req.ip,
        });
        return created;
      });
      reply.code(201);
      return envelope(edgeToWidget(edge));
    },
  );

  // DELETE /v1/dashboards/:id/widgets/:widgetId — drop only the widget edge (FR-004). Owner-only.
  app.delete('/v1/dashboards/:id/widgets/:widgetId', async (req, reply) => {
    const p = requirePrincipal(req);
    authorize(p, 'edge:create');
    const { id, widgetId } = req.params as { id: string; widgetId: string };
    const node = await loadDashboard(p.workspaceId, id);
    assertCanMutate(node, p);
    const edges = await widgetEdges(p.workspaceId, id);
    const target = edges.find((e) => e.id === widgetId);
    if (!target) throw new NotFoundError(`Widget ${widgetId} not found`, { id: widgetId });
    await withTransaction(pool, async (client) => {
      await client.query(`UPDATE edges SET deleted = now() WHERE id=$1 AND workspace_id=$2 AND deleted IS NULL`, [
        widgetId,
        p.workspaceId,
      ]);
      await audit.append(client, {
        workspaceId: p.workspaceId,
        actorId: p.accountId,
        action: 'dashboard.widget.removed',
        target: id,
        payload: { widget: widgetId },
        ip: req.ip,
      });
    });
    return reply.code(204).send();
  });

  // PATCH /v1/dashboards/:id/widgets/:widgetId — move/resize a widget's layout (FR-005). Owner-only.
  // Uses the view-blocks `normalize` so the persisted layout is collision-free and deterministic.
  app.patch(
    '/v1/dashboards/:id/widgets/:widgetId',
    {
      schema: {
        body: {
          type: 'object',
          required: ['layout'],
          additionalProperties: false,
          properties: { layout: layoutSchema },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      authorize(p, 'edge:create');
      const { id, widgetId } = req.params as { id: string; widgetId: string };
      const body = req.body as { layout: WidgetLayout };
      const node = await loadDashboard(p.workspaceId, id);
      assertCanMutate(node, p);
      const edges = await widgetEdges(p.workspaceId, id);
      const target = edges.find((e) => e.id === widgetId);
      if (!target) throw new NotFoundError(`Widget ${widgetId} not found`, { id: widgetId });

      // Deterministic, collision-free placement across the whole dashboard (FR-005, edge "concurrent
      // layout edits"): re-normalize the layout map with the moved widget's new cell.
      const layoutMap: Record<string, WidgetLayout> = {};
      for (const e of edges) layoutMap[e.id] = edgeToWidget(e).layout;
      layoutMap[widgetId] = body.layout;
      const normalized = normalizeLayout(layoutMap);
      const nextLayout = normalized[widgetId] ?? body.layout;

      const updated = await withTransaction(pool, async (client) => {
        const props = { ...(target.properties ?? {}), layout: nextLayout };
        const row = await client.query<{ properties: Record<string, unknown> }>(
          `UPDATE edges SET properties = $1::jsonb WHERE id=$2 AND workspace_id=$3 AND deleted IS NULL RETURNING properties`,
          [JSON.stringify(props), widgetId, p.workspaceId],
        );
        if ((row.rowCount ?? 0) === 0) throw new NotFoundError(`Widget ${widgetId} not found`, { id: widgetId });
        await audit.append(client, {
          workspaceId: p.workspaceId,
          actorId: p.accountId,
          action: 'dashboard.widget.moved',
          target: id,
          payload: { widget: widgetId, layout: nextLayout },
          ip: req.ip,
        });
        return { ...target, properties: props };
      });
      return envelope(edgeToWidget(updated));
    },
  );

  // POST /v1/dashboards/:id/clone — clone into a NEW independent dashboard owned by the cloner
  // (FR-021). Idempotency-keyed via the existing claim-first hook (one new dashboard per retry, SC-006).
  app.post(
    '/v1/dashboards/:id/clone',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          properties: { title: { type: 'string', minLength: 1, maxLength: 200 } },
        },
      },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      authorize(p, 'node:create');
      const { id } = req.params as { id: string };
      const body = (req.body ?? {}) as { title?: string };
      const node = await loadDashboard(p.workspaceId, id);
      const edges = await widgetEdges(p.workspaceId, id);
      const source = toDashboard(node, edges);

      const newId = randomUUID();
      const widgetIds = source.widgets.map(() => randomUUID());
      const clone = cloneDashboardModel(source, {
        newId,
        newWidgetId: (_w, i) => widgetIds[i]!,
        clonedBy: p.accountId,
        ...(body.title ? { title: body.title } : {}),
      });

      const created = await withTransaction(pool, async (client) => {
        const dash = await graph.createNode(
          {
            id: newId,
            workspaceId: p.workspaceId,
            type: DASHBOARD_TYPE,
            createdBy: p.accountId,
            properties: {
              title: clone.title,
              ...(clone.defaultSelection ? { defaultSelection: clone.defaultSelection } : {}),
            },
          },
          client,
        );
        // Copy each widget edge (same kind/source/layout, new edge id). Saved-view → View node;
        // analytic → self-edge on the NEW dashboard. Insert via raw SQL inside the transaction so the
        // edge endpoints (incl. the just-created dashboard node) are visible within the same tx — the
        // GraphService endpoint-existence check reads on a separate connection and would miss them.
        for (const w of clone.widgets) {
          const original = source.widgets.find((_sw, i) => widgetIds[i] === w.id);
          const isSavedView = w.kind === 'saved-view';
          const props = {
            kind: w.kind,
            layout: w.layout,
            order: w.order,
            ...(isSavedView ? {} : { sourceRef: w.sourceRef }),
            ...(original?.displayOptions ? { displayOptions: original.displayOptions } : {}),
          };
          await client.query(
            `INSERT INTO edges (id, workspace_id, from_id, to_id, type, properties) VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
            [
              w.id,
              p.workspaceId,
              newId,
              isSavedView ? w.sourceRef : newId,
              isSavedView ? WIDGET_EDGE : ANALYTIC_EDGE,
              JSON.stringify(props),
            ],
          );
        }
        await audit.append(client, {
          workspaceId: p.workspaceId,
          actorId: p.accountId,
          action: 'dashboard.cloned',
          target: newId,
          payload: { from: id, widgets: clone.widgets.length },
          ip: req.ip,
        });
        return dash;
      });
      reply.code(201);
      return envelope(toDashboard(created, await widgetEdges(p.workspaceId, newId)));
    },
  );

  // POST /v1/dashboards/:id/share — share read-only with a member (FR-019/FR-020). Owner-only.
  // A `shared_with` member edge keyed on the recipient (idempotent re-share), mirroring the views path.
  app.post(
    '/v1/dashboards/:id/share',
    {
      schema: {
        body: {
          type: 'object',
          required: ['recipient'],
          additionalProperties: false,
          properties: { recipient: { type: 'string', minLength: 1 } },
        },
      },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      authorize(p, 'edge:create');
      const { id } = req.params as { id: string };
      const body = req.body as { recipient: string };
      const node = await loadDashboard(p.workspaceId, id);
      assertCanMutate(node, p);
      const edge = await withTransaction(pool, async (client) => {
        const existing = await client.query<{ id: string }>(
          `SELECT id FROM edges WHERE workspace_id=$1 AND from_id=$2 AND type='shared_with' AND properties->>'recipient'=$3 AND deleted IS NULL`,
          [p.workspaceId, id, body.recipient],
        );
        if (existing.rows[0]) return existing.rows[0];
        const created = await client.query<{ id: string }>(
          `INSERT INTO edges (workspace_id, from_id, to_id, type, properties) VALUES ($1,$2,$2,'shared_with',$3::jsonb) RETURNING id`,
          [p.workspaceId, id, JSON.stringify({ recipient: body.recipient })],
        );
        await audit.append(client, {
          workspaceId: p.workspaceId,
          actorId: p.accountId,
          action: 'dashboard.shared',
          target: id,
          payload: { recipient: body.recipient },
          ip: req.ip,
        });
        return created.rows[0]!;
      });
      reply.code(201);
      return envelope({ id: edge.id, dashboardId: id, recipient: body.recipient });
    },
  );

  // GET /v1/dashboards/:id/resolve — a shared viewer (or owner) opens the dashboard read-only. Every
  // widget's resolved nodes are intersected with what the SHARER can read via ShareScope (FR-020), so a
  // node the viewer (or sharer) cannot see never appears, including after a permission downgrade.
  app.get('/v1/dashboards/:id/resolve', async (req) => {
    const p = requirePrincipal(req);
    authorize(p, 'node:read');
    const { id } = req.params as { id: string };
    const node = await loadDashboard(p.workspaceId, id);
    const isOwner = node.createdBy != null && node.createdBy === p.accountId;
    if (!isOwner) {
      const grant = await pool.query(
        `SELECT 1 FROM edges WHERE workspace_id=$1 AND from_id=$2 AND type='shared_with' AND properties->>'recipient'=$3 AND deleted IS NULL`,
        [p.workspaceId, id, p.accountId],
      );
      if ((grant.rowCount ?? 0) === 0) {
        throw new ForbiddenError('This dashboard is not shared with you', { id });
      }
    }
    const edges = await widgetEdges(p.workspaceId, id);
    const dashboard = toDashboard(node, edges);

    // Intersect each saved-view widget's source View visibility with the viewer's read scope. The
    // viewer principal is the requester; ShareScope.forShare filters to nodes the viewer can read.
    const viewer = policyPrincipal(p);
    const viewIds = edges
      .filter((e) => e.type === WIDGET_EDGE)
      .map((e) => e.to);
    const viewNodes = await Promise.all(
      viewIds.map(async (vid) => graph.getNode(p.workspaceId, vid).catch(() => null)),
    );
    const present = viewNodes.filter((n): n is GraphNode => n !== null);
    const scope = ShareScope.forShare(
      viewer,
      policy,
      present.map((n) => ({ id: n.id, workspaceId: n.workspaceId, ownerId: n.createdBy })),
    );
    const visibleViewIds = scope.filterVisible(present.map((n) => ({ id: n.id }))).map((n) => n.id);

    return envelope({
      dashboard,
      readOnly: !isOwner,
      visibleViewIds,
    });
  });
}
