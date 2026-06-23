import { randomUUID } from 'node:crypto';

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Ip,
  Param,
  Patch,
  Post,
  UseFilters,
  UseGuards,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import type { GraphEdge, GraphNode, GraphService } from '@repo/graph-core';
import { type Pool,withTransaction } from '@repo/novaflow-database';
import { envelope, ForbiddenError, NotFoundError, ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { atLeast, type PolicyService, type Role, ShareScope } from '@repo/permissions';
import {
  cloneDashboard as cloneDashboardModel,
  type Dashboard,
  isWidgetKind,
  normalizeOrder,
  type Widget,
  type WidgetLayout,
} from '@repo/reporting';
import { normalize as normalizeLayout } from '@repo/view-blocks';

import type { AuditPort } from '../shared/audit-port';
import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { authorize, policyPrincipal } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { AUDIT_PORT, GRAPH_SERVICE, NOVAFLOW_POOL, POLICY_SERVICE } from '../workspace.tokens';

const WIDGET_EDGE = 'dashboard_widget';
const ANALYTIC_EDGE = 'dashboard_analytic';
const DASHBOARD_TYPE = 'dashboard';

function edgeToWidget(edge: GraphEdge): Widget {
  const props = edge.properties ?? {};
  const kind = (typeof props['kind'] === 'string' ? props['kind'] : 'saved-view') as Widget['kind'];
  const layoutRaw = (props['layout'] ?? {}) as Partial<WidgetLayout>;
  const layout: WidgetLayout = {
    x: typeof layoutRaw.x === 'number' ? layoutRaw.x : 0,
    y: typeof layoutRaw.y === 'number' ? layoutRaw.y : 0,
    w: typeof layoutRaw.w === 'number' ? layoutRaw.w : 4,
    h: typeof layoutRaw.h === 'number' ? layoutRaw.h : 3,
  };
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

function validTitle(t: unknown): t is string {
  return typeof t === 'string' && t.length >= 1 && t.length <= 200;
}
function validLayout(l: unknown): l is WidgetLayout {
  if (!l || typeof l !== 'object') return false;
  const { x, y, w, h } = l as Record<string, unknown>;
  return (
    Number.isInteger(x) && (x as number) >= 0 && Number.isInteger(y) && (y as number) >= 0 &&
    Number.isInteger(w) && (w as number) >= 1 && Number.isInteger(h) && (h as number) >= 1
  );
}

/**
 * Dashboards & reporting (049), ported from `routes-dashboards.ts`. A dashboard IS a `dashboard` node;
 * widgets are dashboard_widget (→ View) / dashboard_analytic (self) edges. Every mutation is server-authorized,
 * owner-gated (assertCanMutate, FR-019), and appends one audit entry inside its transaction. Bad input → a
 * typed 4xx, never a 500. /resolve intersects widget visibility with the viewer's read scope (ShareScope, FR-020).
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class DashboardsController {
  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    @Inject(GRAPH_SERVICE) private readonly graph: GraphService,
    @Inject(POLICY_SERVICE) private readonly policy: PolicyService,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
  ) {}

  private async loadDashboard(workspaceId: string, id: string): Promise<GraphNode> {
    const node = await this.graph.getNode(workspaceId, id);
    if (node.type !== DASHBOARD_TYPE) throw new NotFoundError(`Dashboard ${id} not found`, { id });
    return node;
  }

  private async widgetEdges(workspaceId: string, dashboardId: string): Promise<GraphEdge[]> {
    const [w, a] = await Promise.all([
      this.graph.outgoing(workspaceId, dashboardId, WIDGET_EDGE),
      this.graph.outgoing(workspaceId, dashboardId, ANALYTIC_EDGE),
    ]);
    return [...w, ...a];
  }

  private assertCanMutate(node: GraphNode, p: { accountId: string; role: Role }): void {
    const isOwner = node.createdBy != null && node.createdBy === p.accountId;
    if (!isOwner && !atLeast(p.role, 'org_admin')) {
      throw new ForbiddenError('Only the dashboard owner may modify it', { id: node.id });
    }
  }

  @Post('v1/dashboards')
  @HttpCode(201)
  async create(@CurrentPrincipal() p: Principal, @Body() body: { title?: string; defaultSelection?: string[] }, @Ip() ip: string) {
    authorize(p, 'node:create');
    if (!validTitle(body?.title)) throw new ValidationFailedError('A dashboard title (1–200 chars) is required', { field: 'title' });
    const title = body.title;
    const node = await withTransaction(this.pool, async (client) => {
      const created = await this.graph.createNode(
        {
          workspaceId: p.workspaceId,
          type: DASHBOARD_TYPE,
          createdBy: p.accountId,
          properties: { title, ...(body.defaultSelection ? { defaultSelection: body.defaultSelection } : {}) },
        },
        client,
      );
      await this.audit.append(client, { workspaceId: p.workspaceId, actorId: p.accountId, action: 'dashboard.created', target: created.id, payload: { title }, ip });
      return created;
    });
    return envelope(toDashboard(node, []));
  }

  @Get('v1/dashboards')
  async list(@CurrentPrincipal() p: Principal) {
    authorize(p, 'node:read');
    const nodes = await this.graph.query(p.workspaceId, { type: DASHBOARD_TYPE });
    return envelope(await Promise.all(nodes.map(async (n) => toDashboard(n, await this.widgetEdges(p.workspaceId, n.id)))));
  }

  @Get('v1/dashboards/:id')
  async get(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    authorize(p, 'node:read');
    const node = await this.loadDashboard(p.workspaceId, id);
    return envelope(toDashboard(node, await this.widgetEdges(p.workspaceId, id)));
  }

  @Patch('v1/dashboards/:id')
  async update(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() body: { title?: string; defaultSelection?: string[] }, @Ip() ip: string) {
    authorize(p, 'node:update');
    if (body?.title !== undefined && !validTitle(body.title)) throw new ValidationFailedError('Invalid title', { field: 'title' });
    const node = await this.loadDashboard(p.workspaceId, id);
    this.assertCanMutate(node, p);
    const patch: Record<string, unknown> = {};
    if (body.title !== undefined) patch['title'] = body.title;
    if (body.defaultSelection !== undefined) patch['defaultSelection'] = body.defaultSelection;
    const updated = await withTransaction(this.pool, async (client) => {
      const next = await this.graph.updateNode(p.workspaceId, id, patch, client);
      await this.audit.append(client, { workspaceId: p.workspaceId, actorId: p.accountId, action: 'dashboard.updated', target: id, payload: { fields: Object.keys(patch) }, ip });
      return next;
    });
    return envelope(toDashboard(updated, await this.widgetEdges(p.workspaceId, id)));
  }

  @Delete('v1/dashboards/:id')
  @HttpCode(204)
  async remove(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Ip() ip: string): Promise<void> {
    authorize(p, 'node:delete');
    const node = await this.loadDashboard(p.workspaceId, id);
    this.assertCanMutate(node, p);
    const edges = await this.widgetEdges(p.workspaceId, id);
    await withTransaction(this.pool, async (client) => {
      for (const e of edges) {
        await client.query(`UPDATE edges SET deleted = now() WHERE id=$1 AND workspace_id=$2 AND deleted IS NULL`, [e.id, p.workspaceId]);
      }
      await this.graph.deleteNode(p.workspaceId, id, client);
      await this.audit.append(client, { workspaceId: p.workspaceId, actorId: p.accountId, action: 'dashboard.deleted', target: id, payload: { widgets: edges.length }, ip });
    });
  }

  @Post('v1/dashboards/:id/widgets')
  @HttpCode(201)
  async addWidget(
    @CurrentPrincipal() p: Principal,
    @Param('id') id: string,
    @Body() body: { kind?: string; sourceRef?: string; layout?: WidgetLayout; displayOptions?: Record<string, unknown> },
    @Ip() ip: string,
  ) {
    authorize(p, 'edge:create');
    if (!isWidgetKind(body?.kind ?? '')) throw new ValidationFailedError('Invalid widget kind', { kind: body?.kind });
    if (!body.sourceRef) throw new ValidationFailedError('A sourceRef is required', { field: 'sourceRef' });
    if (body.layout !== undefined && !validLayout(body.layout)) throw new ValidationFailedError('Invalid layout', { field: 'layout' });
    const node = await this.loadDashboard(p.workspaceId, id);
    this.assertCanMutate(node, p);
    const existing = await this.widgetEdges(p.workspaceId, id);
    const order = existing.length;
    const layout = body.layout ?? { x: 0, y: 0, w: 4, h: 3 };
    const isSavedView = body.kind === 'saved-view';
    const kind = body.kind!;
    const sourceRef = body.sourceRef;
    const edge = await withTransaction(this.pool, async (client) => {
      const created = await this.graph.linkNodes(
        isSavedView
          ? { workspaceId: p.workspaceId, from: id, to: sourceRef, type: WIDGET_EDGE, properties: { kind, layout, order, ...(body.displayOptions ? { displayOptions: body.displayOptions } : {}) } }
          : { workspaceId: p.workspaceId, from: id, to: id, type: ANALYTIC_EDGE, properties: { kind, sourceRef, layout, order, ...(body.displayOptions ? { displayOptions: body.displayOptions } : {}) } },
        client,
      );
      await this.audit.append(client, { workspaceId: p.workspaceId, actorId: p.accountId, action: 'dashboard.widget.added', target: id, payload: { widget: created.id, kind }, ip });
      return created;
    });
    return envelope(edgeToWidget(edge));
  }

  @Delete('v1/dashboards/:id/widgets/:widgetId')
  @HttpCode(204)
  async removeWidget(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Param('widgetId') widgetId: string, @Ip() ip: string): Promise<void> {
    authorize(p, 'edge:create');
    const node = await this.loadDashboard(p.workspaceId, id);
    this.assertCanMutate(node, p);
    const edges = await this.widgetEdges(p.workspaceId, id);
    if (!edges.find((e) => e.id === widgetId)) throw new NotFoundError(`Widget ${widgetId} not found`, { id: widgetId });
    await withTransaction(this.pool, async (client) => {
      await client.query(`UPDATE edges SET deleted = now() WHERE id=$1 AND workspace_id=$2 AND deleted IS NULL`, [widgetId, p.workspaceId]);
      await this.audit.append(client, { workspaceId: p.workspaceId, actorId: p.accountId, action: 'dashboard.widget.removed', target: id, payload: { widget: widgetId }, ip });
    });
  }

  @Patch('v1/dashboards/:id/widgets/:widgetId')
  async moveWidget(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Param('widgetId') widgetId: string, @Body() body: { layout?: WidgetLayout }, @Ip() ip: string) {
    authorize(p, 'edge:create');
    if (!validLayout(body?.layout)) throw new ValidationFailedError('A valid layout is required', { field: 'layout' });
    const node = await this.loadDashboard(p.workspaceId, id);
    this.assertCanMutate(node, p);
    const edges = await this.widgetEdges(p.workspaceId, id);
    const target = edges.find((e) => e.id === widgetId);
    if (!target) throw new NotFoundError(`Widget ${widgetId} not found`, { id: widgetId });
    const layoutMap: Record<string, WidgetLayout> = {};
    for (const e of edges) layoutMap[e.id] = edgeToWidget(e).layout;
    layoutMap[widgetId] = body.layout!;
    const nextLayout = normalizeLayout(layoutMap)[widgetId] ?? body.layout!;
    const updated = await withTransaction(this.pool, async (client) => {
      const props = { ...(target.properties ?? {}), layout: nextLayout };
      const row = await client.query<{ properties: Record<string, unknown> }>(
        `UPDATE edges SET properties = $1::jsonb WHERE id=$2 AND workspace_id=$3 AND deleted IS NULL RETURNING properties`,
        [JSON.stringify(props), widgetId, p.workspaceId],
      );
      if ((row.rowCount ?? 0) === 0) throw new NotFoundError(`Widget ${widgetId} not found`, { id: widgetId });
      await this.audit.append(client, { workspaceId: p.workspaceId, actorId: p.accountId, action: 'dashboard.widget.moved', target: id, payload: { widget: widgetId, layout: nextLayout }, ip });
      return { ...target, properties: props };
    });
    return envelope(edgeToWidget(updated));
  }

  @Post('v1/dashboards/:id/clone')
  @HttpCode(201)
  async clone(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() body: { title?: string }, @Ip() ip: string) {
    authorize(p, 'node:create');
    if (body?.title !== undefined && !validTitle(body.title)) throw new ValidationFailedError('Invalid title', { field: 'title' });
    const node = await this.loadDashboard(p.workspaceId, id);
    const edges = await this.widgetEdges(p.workspaceId, id);
    const source = toDashboard(node, edges);
    const newId = randomUUID();
    const widgetIds = source.widgets.map(() => randomUUID());
    const clone = cloneDashboardModel(source, {
      newId,
      newWidgetId: (_w, i) => widgetIds[i]!,
      clonedBy: p.accountId,
      ...(body?.title ? { title: body.title } : {}),
    });
    const created = await withTransaction(this.pool, async (client) => {
      const dash = await this.graph.createNode(
        { id: newId, workspaceId: p.workspaceId, type: DASHBOARD_TYPE, createdBy: p.accountId, properties: { title: clone.title, ...(clone.defaultSelection ? { defaultSelection: clone.defaultSelection } : {}) } },
        client,
      );
      for (const w of clone.widgets) {
        const original = source.widgets.find((_sw, i) => widgetIds[i] === w.id);
        const isSavedView = w.kind === 'saved-view';
        const props = { kind: w.kind, layout: w.layout, order: w.order, ...(isSavedView ? {} : { sourceRef: w.sourceRef }), ...(original?.displayOptions ? { displayOptions: original.displayOptions } : {}) };
        await client.query(`INSERT INTO edges (id, workspace_id, from_id, to_id, type, properties) VALUES ($1,$2,$3,$4,$5,$6::jsonb)`, [
          w.id,
          p.workspaceId,
          newId,
          isSavedView ? w.sourceRef : newId,
          isSavedView ? WIDGET_EDGE : ANALYTIC_EDGE,
          JSON.stringify(props),
        ]);
      }
      await this.audit.append(client, { workspaceId: p.workspaceId, actorId: p.accountId, action: 'dashboard.cloned', target: newId, payload: { from: id, widgets: clone.widgets.length }, ip });
      return dash;
    });
    return envelope(toDashboard(created, await this.widgetEdges(p.workspaceId, newId)));
  }

  @Post('v1/dashboards/:id/share')
  @HttpCode(201)
  async share(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() body: { recipient?: string }, @Ip() ip: string) {
    authorize(p, 'edge:create');
    if (!body?.recipient) throw new ValidationFailedError('A recipient is required', { field: 'recipient' });
    const recipient = body.recipient;
    const node = await this.loadDashboard(p.workspaceId, id);
    this.assertCanMutate(node, p);
    const edge = await withTransaction(this.pool, async (client) => {
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM edges WHERE workspace_id=$1 AND from_id=$2 AND type='shared_with' AND properties->>'recipient'=$3 AND deleted IS NULL`,
        [p.workspaceId, id, recipient],
      );
      if (existing.rows[0]) return existing.rows[0];
      const created = await client.query<{ id: string }>(
        `INSERT INTO edges (workspace_id, from_id, to_id, type, properties) VALUES ($1,$2,$2,'shared_with',$3::jsonb) RETURNING id`,
        [p.workspaceId, id, JSON.stringify({ recipient })],
      );
      await this.audit.append(client, { workspaceId: p.workspaceId, actorId: p.accountId, action: 'dashboard.shared', target: id, payload: { recipient }, ip });
      return created.rows[0]!;
    });
    return envelope({ id: edge.id, dashboardId: id, recipient });
  }

  @Get('v1/dashboards/:id/resolve')
  async resolve(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    authorize(p, 'node:read');
    const node = await this.loadDashboard(p.workspaceId, id);
    const isOwner = node.createdBy != null && node.createdBy === p.accountId;
    if (!isOwner) {
      const grant = await this.pool.query(
        `SELECT 1 FROM edges WHERE workspace_id=$1 AND from_id=$2 AND type='shared_with' AND properties->>'recipient'=$3 AND deleted IS NULL`,
        [p.workspaceId, id, p.accountId],
      );
      if ((grant.rowCount ?? 0) === 0) throw new ForbiddenError('This dashboard is not shared with you', { id });
    }
    const edges = await this.widgetEdges(p.workspaceId, id);
    const dashboard = toDashboard(node, edges);
    const viewer = policyPrincipal(p);
    const viewIds = edges.filter((e) => e.type === WIDGET_EDGE).map((e) => e.to);
    const viewNodes = await Promise.all(viewIds.map((vid) => this.graph.getNode(p.workspaceId, vid).catch(() => null)));
    const present = viewNodes.filter((n): n is GraphNode => n !== null);
    const scope = ShareScope.forShare(viewer, this.policy, present.map((n) => ({ id: n.id, workspaceId: n.workspaceId, ownerId: n.createdBy })));
    const visibleViewIds = scope.filterVisible(present.map((n) => ({ id: n.id }))).map((n) => n.id);
    return envelope({ dashboard, readOnly: !isOwner, visibleViewIds });
  }
}
