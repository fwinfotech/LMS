import type { GraphNode, GraphService } from '@novaflow/graph-core';
import type { SchedulingService } from '@novaflow/scheduling';
import { envelope, ValidationFailedError } from '@novaflow/shared-kernel';
import type { FastifyInstance } from 'fastify';

import { authorize, requirePrincipal } from './guards';

export interface AnalyticsRoutesDeps {
  graph: GraphService;
  scheduling: SchedulingService;
}

/** A board row projected from a node — title/status/assignee/estimate + the id (FR-006). */
export interface BoardRow {
  id: string;
  title: string;
  status: string;
  assignee: string;
  estimate: string;
}

const str = (v: unknown): string => (v === undefined || v === null ? '' : String(v));

/** Project a task node to a board row. */
export function nodeToBoardRow(node: GraphNode): BoardRow {
  const p = node.properties ?? {};
  return {
    id: node.id,
    title: str(p['title']),
    status: str(p['status']),
    assignee: str(p['assignee']),
    estimate: str(p['estimate']),
  };
}

/**
 * 049 analytics surface that EXTENDS epic 048's @novaflow/analytics contract. It adds ONLY the metrics
 * 048 does not serve: CPM (composing @novaflow/scheduling) and board contents. Forecast + cycle-time
 * still come from 048's POST /v1/analytics/summary — they are NOT re-implemented here. Every route is
 * workspace-scoped to the resolved principal (Art. II), authorized before any compute (Art. III), and
 * returns the { data, meta } envelope with a typed error (never a 500) when an analytic is unavailable.
 */
export function registerAnalyticsRoutes(app: FastifyInstance, deps: AnalyticsRoutesDeps): void {
  const { graph, scheduling } = deps;

  // POST /v1/analytics/cpm — the workspace CPM/critical-path schedule, optionally scoped to a node set.
  app.post(
    '/v1/analytics/cpm',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            atRiskThreshold: { type: 'integer', minimum: 0 },
            selection: { type: 'array', items: { type: 'string', minLength: 1 }, maxItems: 5000 },
          },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      authorize(p, 'analytics:read');
      const body = (req.body ?? {}) as { atRiskThreshold?: number; selection?: string[] };
      try {
        const result = await scheduling.schedule(
          p.workspaceId,
          body.atRiskThreshold !== undefined ? { atRiskThreshold: body.atRiskThreshold } : {},
        );
        // Optional selection scope: restrict the per-task schedule to the selected node ids (FR-009).
        if (body.selection && body.selection.length > 0) {
          const keep = new Set(body.selection);
          const tasks = result.tasks.filter((t) => keep.has(t.id));
          return envelope({ ...result, tasks, scoped: true });
        }
        return envelope({ ...result, scoped: false });
      } catch (err) {
        // A dependency cycle is a typed VALIDATION_FAILED with a machine-readable reason (never a 500).
        if (err instanceof ValidationFailedError && /cycle/i.test(err.message)) {
          throw new ValidationFailedError(err.message, { ...err.details, reason: 'DEPENDENCY_CYCLE' });
        }
        throw err;
      }
    },
  );

  // POST /v1/analytics/board — board contents (one row per Task node), optionally scoped to a selection.
  app.post(
    '/v1/analytics/board',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            collection: { type: 'string', minLength: 1, maxLength: 128 },
            selection: { type: 'array', items: { type: 'string', minLength: 1 }, maxItems: 5000 },
          },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      authorize(p, 'analytics:read');
      const body = (req.body ?? {}) as { collection?: string; selection?: string[] };
      const nodes = await graph.query(p.workspaceId, { type: body.collection ?? 'Task' });
      let rows = nodes.map(nodeToBoardRow);
      let scoped = false;
      if (body.selection && body.selection.length > 0) {
        const keep = new Set(body.selection);
        rows = rows.filter((r) => keep.has(r.id));
        scoped = true;
      }
      return envelope({ rows, scoped });
    },
  );
}
