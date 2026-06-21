import { computeAnalytics, parseAnalyticsRequest } from '@novaflow/analytics';
import type { Pool } from '@novaflow/database';
import type { GraphEdge, GraphNode, GraphService } from '@novaflow/graph-core';
import { buildExport, type ReportSection } from '@novaflow/reporting';
import type { SchedulingService } from '@novaflow/scheduling';
import { envelope, NotFoundError } from '@novaflow/shared-kernel';
import type { FastifyInstance } from 'fastify';

import { authorize, requirePrincipal } from './guards';
import { nodeToBoardRow } from './routes-analytics';

const WIDGET_EDGE = 'dashboard_widget';
const ANALYTIC_EDGE = 'dashboard_analytic';
const DASHBOARD_TYPE = 'dashboard';

export interface ExportRoutesDeps {
  pool: Pool;
  graph: GraphService;
  scheduling: SchedulingService;
}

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
 * Compute the report section for one widget at the active selection scope. Covers forecast,
 * cycle-time, CPM, and board datasets (FR-015). An unavailable/unknown source yields a
 * header-only section rather than throwing (FR-024) — the dashboard export never 500s on a bad widget.
 */
async function sectionForWidget(
  spec: WidgetSpec,
  ctx: { workspaceId: string; graph: GraphService; scheduling: SchedulingService; selection: Set<string> | null },
): Promise<ReportSection> {
  const { workspaceId, graph, scheduling, selection } = ctx;
  const scope = (id: string): boolean => selection === null || selection.has(id);

  if (spec.isSavedView || spec.kind === 'board') {
    // Board contents: one row per node in the (Task) collection, scoped to the selection.
    const nodes = await graph.query(workspaceId, { type: 'Task' });
    const rows = nodes
      .filter((n) => scope(n.id))
      .map(nodeToBoardRow)
      .map((r) => [r.id, r.title, r.status, r.assignee, r.estimate]);
    return { title: `Board (${spec.kind})`, headers: ['id', 'title', 'status', 'assignee', 'estimate'], rows };
  }

  if (spec.kind === 'cpm') {
    const result = await scheduling.schedule(workspaceId).catch(() => null);
    if (!result) return { title: 'CPM', headers: ['taskId', 'es', 'ef', 'slack', 'risk'], rows: [] };
    const rows = result.tasks
      .filter((t) => scope(t.id))
      .map((t) => [t.id, String(t.es), String(t.ef), String(t.slack), t.slipRisk]);
    return { title: 'CPM / Critical path', headers: ['taskId', 'es', 'ef', 'slack', 'risk'], rows };
  }

  // forecast / cycle-time: compute over the (selection-scoped) Task nodes via 048's analytics math.
  const nodes = await graph.query(workspaceId, { type: 'Task' });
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

  // cycle-time
  const c = summary.cycleTime;
  if (!c || c.count === 0) {
    return { title: 'Cycle time', headers: ['metric', 'value'], rows: [['count', '0']] };
  }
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

/**
 * 049 CSV/PDF export routes (US3/US4, FR-012/013/016/017). Workspace-scoped to the resolved principal
 * (Art. II), authorized before any read (Art. III), applying the active selection, and returning a typed
 * QUOTA_EXCEEDED cap error past the size limit — never a hang or 500 (SC-008). Distinct from GDPR/DSAR
 * export (FR-015). A safe read: deterministic, no writes, so no Idempotency-Key needed.
 */
export function registerExportRoutes(app: FastifyInstance, deps: ExportRoutesDeps): void {
  const { graph, scheduling } = deps;

  const loadDashboard = async (workspaceId: string, id: string): Promise<GraphNode> => {
    const node = await graph.getNode(workspaceId, id);
    if (node.type !== DASHBOARD_TYPE) throw new NotFoundError(`Dashboard ${id} not found`, { id });
    return node;
  };

  app.post(
    '/v1/dashboards/:id/export',
    {
      schema: {
        body: {
          type: 'object',
          required: ['format'],
          additionalProperties: false,
          properties: {
            format: { type: 'string', enum: ['csv', 'pdf'] },
            widgetId: { type: 'string', minLength: 1 },
            selection: { type: 'array', items: { type: 'string', minLength: 1 }, maxItems: 5000 },
            // Test/operator override of the size cap so the cap path is exercisable (FR-017).
            rowCap: { type: 'integer', minimum: 0 },
            elementCap: { type: 'integer', minimum: 0 },
          },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      authorize(p, 'analytics:read');
      const { id } = req.params as { id: string };
      const body = req.body as {
        format: ExportFormatLiteral;
        widgetId?: string;
        selection?: string[];
        rowCap?: number;
        elementCap?: number;
      };
      const node = await loadDashboard(p.workspaceId, id);
      const title = typeof node.properties?.['title'] === 'string' ? (node.properties['title'] as string) : 'dashboard';

      const [w, a] = await Promise.all([
        graph.outgoing(p.workspaceId, id, WIDGET_EDGE),
        graph.outgoing(p.workspaceId, id, ANALYTIC_EDGE),
      ]);
      let edges = [...w, ...a];
      if (body.widgetId) {
        edges = edges.filter((e) => e.id === body.widgetId);
        if (edges.length === 0) throw new NotFoundError(`Widget ${body.widgetId} not found`, { id: body.widgetId });
      }
      const selection = body.selection && body.selection.length > 0 ? new Set(body.selection) : null;

      const sections: ReportSection[] = [];
      for (const edge of edges) {
        sections.push(
          await sectionForWidget(edgeToSpec(edge), { workspaceId: p.workspaceId, graph, scheduling, selection }),
        );
      }

      const artifact = buildExport(body.format, sections, {
        title: body.widgetId ? `${title} — widget` : title,
        filterScope: selection ? `${selection.size} selected node(s)` : 'none',
        generatedAt: Date.now(),
      }, {
        ...(body.rowCap !== undefined ? { rowCap: body.rowCap } : {}),
        ...(body.elementCap !== undefined ? { elementCap: body.elementCap } : {}),
      });
      return envelope(artifact);
    },
  );

  // POST /v1/analytics/:metric/export — export a single analytic (forecast|cycle-time|cpm|board) without
  // a dashboard, at an optional selection scope (FR-012). Same cap + envelope discipline.
  app.post(
    '/v1/analytics/:metric/export',
    {
      schema: {
        params: {
          type: 'object',
          required: ['metric'],
          properties: { metric: { type: 'string', enum: ['forecast', 'cycle-time', 'cpm', 'board'] } },
        },
        body: {
          type: 'object',
          required: ['format'],
          additionalProperties: false,
          properties: {
            format: { type: 'string', enum: ['csv', 'pdf'] },
            selection: { type: 'array', items: { type: 'string', minLength: 1 }, maxItems: 5000 },
            rowCap: { type: 'integer', minimum: 0 },
            elementCap: { type: 'integer', minimum: 0 },
          },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      authorize(p, 'analytics:read');
      const { metric } = req.params as { metric: string };
      const body = req.body as { format: ExportFormatLiteral; selection?: string[]; rowCap?: number; elementCap?: number };
      const selection = body.selection && body.selection.length > 0 ? new Set(body.selection) : null;
      const spec: WidgetSpec = {
        id: metric,
        kind: metric,
        sourceRef: metric,
        isSavedView: false,
      };
      const section = await sectionForWidget(spec, { workspaceId: p.workspaceId, graph, scheduling, selection });
      const artifact = buildExport(body.format, [section], {
        title: metric,
        filterScope: selection ? `${selection.size} selected node(s)` : 'none',
        generatedAt: Date.now(),
      }, {
        ...(body.rowCap !== undefined ? { rowCap: body.rowCap } : {}),
        ...(body.elementCap !== undefined ? { elementCap: body.elementCap } : {}),
      });
      return envelope(artifact);
    },
  );
}
