import { Body, Controller, HttpCode, Inject, Param, Post, UseFilters, UseGuards, VERSION_NEUTRAL } from '@nestjs/common';
import { computeAnalytics, parseAnalyticsRequest } from '@repo/analytics';
import type { GraphEdge, GraphNode, GraphService } from '@repo/graph-core';
import { envelope, NotFoundError, systemClock, ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { buildExport, type ReportSection } from '@repo/reporting';
import type { SchedulingService } from '@repo/scheduling';

import { nodeToBoardRow } from '../analytics/board-row';
import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { optInt, optStringArray, optStringLength } from '../shared/validate';
import { authorize } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { GRAPH_SERVICE, SCHEDULING_SERVICE } from '../workspace.tokens';

const WIDGET_EDGE = 'dashboard_widget';
const ANALYTIC_EDGE = 'dashboard_analytic';
const DASHBOARD_TYPE = 'dashboard';

type ExportFormatLiteral = 'csv' | 'pdf';

interface WidgetSpec {
  id: string;
  kind: string;
  sourceRef: string;
  isSavedView: boolean;
}

function edgeToSpec(edge: GraphEdge): WidgetSpec {
  const props = edge.properties ?? {};
  const kind = typeof props['kind'] === 'string' ? props['kind'] : 'saved-view';
  const isSavedView = edge.type === WIDGET_EDGE;
  const sourceRef = isSavedView
    ? edge.to
    : typeof props['sourceRef'] === 'string'
      ? (props['sourceRef'] as string)
      : kind;
  return { id: edge.id, kind, sourceRef, isSavedView };
}

/**
 * 049 CSV/PDF export routes (US3/US4), ported from `routes-export.ts`. Workspace-scoped, authorized before
 * any read, applies the active selection, and returns a typed QUOTA_EXCEEDED cap error past the size limit —
 * never a hang or 500. An unavailable/unknown widget source yields a header-only section (never throws).
 * Distinct from GDPR/DSAR export. Reuses GRAPH_SERVICE + the shared SCHEDULING_SERVICE; no new providers.
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class ExportController {
  constructor(
    @Inject(GRAPH_SERVICE) private readonly graph: GraphService,
    @Inject(SCHEDULING_SERVICE) private readonly scheduling: SchedulingService,
  ) {}

  /** Compute the report section for one widget at the active selection scope (header-only on unavailable). */
  private async sectionForWidget(
    spec: WidgetSpec,
    ctx: { workspaceId: string; selection: Set<string> | null },
  ): Promise<ReportSection> {
    const { workspaceId, selection } = ctx;
    const scope = (id: string): boolean => selection === null || selection.has(id);

    if (spec.isSavedView || spec.kind === 'board') {
      const nodes = await this.graph.query(workspaceId, { type: 'Task' });
      const rows = nodes
        .filter((n) => scope(n.id))
        .map(nodeToBoardRow)
        .map((r) => [r.id, r.title, r.status, r.assignee, r.estimate]);
      return { title: `Board (${spec.kind})`, headers: ['id', 'title', 'status', 'assignee', 'estimate'], rows };
    }

    if (spec.kind === 'cpm') {
      const result = await this.scheduling.schedule(workspaceId).catch(() => null);
      if (!result) return { title: 'CPM', headers: ['taskId', 'es', 'ef', 'slack', 'risk'], rows: [] };
      const rows = result.tasks
        .filter((t) => scope(t.id))
        .map((t) => [t.id, String(t.es), String(t.ef), String(t.slack), t.slipRisk]);
      return { title: 'CPM / Critical path', headers: ['taskId', 'es', 'ef', 'slack', 'risk'], rows };
    }

    const nodes = await this.graph.query(workspaceId, { type: 'Task' });
    const scoped = nodes.filter((n) => scope(n.id));
    const summary = computeAnalytics(scoped, parseAnalyticsRequest({ collection: 'Task' }));

    if (spec.kind === 'forecast') {
      const f = summary.forecast;
      if (!f || 'unavailable' in f) {
        return { title: 'Forecast', headers: ['metric', 'value'], rows: [['status', 'insufficient-history']] };
      }
      return {
        title: 'Forecast',
        headers: ['metric', 'value'],
        rows: [
          ['p50', String(f.p50)],
          ['p85', String(f.p85)],
          ['runs', String(f.runs)],
          ['backlog', String(summary.backlog)],
        ],
      };
    }

    const c = summary.cycleTime;
    if (!c || c.count === 0) return { title: 'Cycle time', headers: ['metric', 'value'], rows: [['count', '0']] };
    return {
      title: 'Cycle time',
      headers: ['metric', 'value'],
      rows: [
        ['p50', String(c.p50)],
        ['p85', String(c.p85)],
        ['p95', String(c.p95)],
        ['count', String(c.count)],
      ],
    };
  }

  private async loadDashboard(workspaceId: string, id: string): Promise<GraphNode> {
    const node = await this.graph.getNode(workspaceId, id);
    if (node.type !== DASHBOARD_TYPE) throw new NotFoundError(`Dashboard ${id} not found`, { id });
    return node;
  }

  @Post('v1/dashboards/:id/export')
  @HttpCode(200)
  async exportDashboard(
    @CurrentPrincipal() p: Principal,
    @Param('id') id: string,
    @Body()
    body: { format?: ExportFormatLiteral; widgetId?: string; selection?: string[]; rowCap?: number; elementCap?: number },
  ) {
    authorize(p, 'analytics:read');
    const format = body?.format;
    if (format !== 'csv' && format !== 'pdf') {
      throw new ValidationFailedError('A valid export format (csv|pdf) is required', { field: 'format' });
    }
    optStringLength(body?.widgetId, 'widgetId', { minLength: 1 });
    optStringArray(body?.selection, 'selection', { maxItems: 5000, itemMinLength: 1 });
    optInt(body?.rowCap, 'rowCap', { min: 0 });
    optInt(body?.elementCap, 'elementCap', { min: 0 });
    const node = await this.loadDashboard(p.workspaceId, id);
    const title = typeof node.properties?.['title'] === 'string' ? (node.properties['title'] as string) : 'dashboard';

    const [w, a] = await Promise.all([
      this.graph.outgoing(p.workspaceId, id, WIDGET_EDGE),
      this.graph.outgoing(p.workspaceId, id, ANALYTIC_EDGE),
    ]);
    let edges = [...w, ...a];
    if (body.widgetId) {
      edges = edges.filter((e) => e.id === body.widgetId);
      if (edges.length === 0) throw new NotFoundError(`Widget ${body.widgetId} not found`, { id: body.widgetId });
    }
    const selection = body.selection && body.selection.length > 0 ? new Set(body.selection) : null;

    const sections: ReportSection[] = [];
    for (const edge of edges) {
      sections.push(await this.sectionForWidget(edgeToSpec(edge), { workspaceId: p.workspaceId, selection }));
    }

    const artifact = buildExport(
      format,
      sections,
      {
        title: body.widgetId ? `${title} — widget` : title,
        filterScope: selection ? `${selection.size} selected node(s)` : 'none',
        generatedAt: systemClock.now().getTime(),
      },
      {
        ...(body.rowCap !== undefined ? { rowCap: body.rowCap } : {}),
        ...(body.elementCap !== undefined ? { elementCap: body.elementCap } : {}),
      },
    );
    return envelope(artifact);
  }

  @Post('v1/analytics/:metric/export')
  @HttpCode(200)
  async exportAnalytic(
    @CurrentPrincipal() p: Principal,
    @Param('metric') metric: string,
    @Body() body: { format?: ExportFormatLiteral; selection?: string[]; rowCap?: number; elementCap?: number },
  ) {
    authorize(p, 'analytics:read');
    const format = body?.format;
    if (format !== 'csv' && format !== 'pdf') {
      throw new ValidationFailedError('A valid export format (csv|pdf) is required', { field: 'format' });
    }
    if (!['forecast', 'cycle-time', 'cpm', 'board'].includes(metric)) {
      throw new ValidationFailedError(`Unknown analytic metric ${metric}`, { metric });
    }
    optStringArray(body?.selection, 'selection', { maxItems: 5000, itemMinLength: 1 });
    optInt(body?.rowCap, 'rowCap', { min: 0 });
    optInt(body?.elementCap, 'elementCap', { min: 0 });
    const selection = body.selection && body.selection.length > 0 ? new Set(body.selection) : null;
    const spec: WidgetSpec = { id: metric, kind: metric, sourceRef: metric, isSavedView: false };
    const section = await this.sectionForWidget(spec, { workspaceId: p.workspaceId, selection });
    const artifact = buildExport(
      format,
      [section],
      {
        title: metric,
        filterScope: selection ? `${selection.size} selected node(s)` : 'none',
        generatedAt: systemClock.now().getTime(),
      },
      {
        ...(body.rowCap !== undefined ? { rowCap: body.rowCap } : {}),
        ...(body.elementCap !== undefined ? { elementCap: body.elementCap } : {}),
      },
    );
    return envelope(artifact);
  }
}
