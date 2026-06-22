import { Body, Controller, HttpCode, Inject, Post, UseFilters, UseGuards, VERSION_NEUTRAL } from '@nestjs/common';
import type { GraphNode, GraphService } from '@repo/graph-core';
import { envelope, ValidationFailedError } from '@repo/novaflow-shared-kernel';
import type { SchedulingService } from '@repo/scheduling';

import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { authorize } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { GRAPH_SERVICE, SCHEDULING_SERVICE } from '../workspace.tokens';

/** A board row projected from a node — id + title/status/assignee/estimate (049 FR-006). */
interface BoardRow {
  id: string;
  title: string;
  status: string;
  assignee: string;
  estimate: string;
}

const str = (v: unknown): string => (v === undefined || v === null ? '' : String(v));

/** Project a task node to a board row. */
function nodeToBoardRow(node: GraphNode): BoardRow {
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
 * 049 analytics surface (CPM + board), ported from `routes-analytics.ts`. Extends epic 048's @repo/analytics
 * contract with ONLY the metrics it does not serve. Both routes are read-only, workspace-scoped, and
 * authorized BEFORE any compute; a dependency cycle surfaces as a typed VALIDATION_FAILED (DEPENDENCY_CYCLE),
 * never a 500. Literal v1/analytics/* POST paths (VERSION_NEUTRAL) — distinct from the LMS analytics module's
 * GET surface, so the two controllers coexist without route conflict.
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class AnalyticsController {
  constructor(
    @Inject(GRAPH_SERVICE) private readonly graph: GraphService,
    @Inject(SCHEDULING_SERVICE) private readonly scheduling: SchedulingService,
  ) {}

  @Post('v1/analytics/cpm')
  @HttpCode(200)
  async cpm(@CurrentPrincipal() p: Principal, @Body() body: { atRiskThreshold?: number; selection?: string[] }) {
    authorize(p, 'analytics:read');
    try {
      const result = await this.scheduling.schedule(
        p.workspaceId,
        body?.atRiskThreshold !== undefined ? { atRiskThreshold: body.atRiskThreshold } : {},
      );
      if (body?.selection && body.selection.length > 0) {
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
  }

  @Post('v1/analytics/board')
  @HttpCode(200)
  async board(@CurrentPrincipal() p: Principal, @Body() body: { collection?: string; selection?: string[] }) {
    authorize(p, 'analytics:read');
    const nodes = await this.graph.query(p.workspaceId, { type: body?.collection ?? 'Task' });
    let rows = nodes.map(nodeToBoardRow);
    let scoped = false;
    if (body?.selection && body.selection.length > 0) {
      const keep = new Set(body.selection);
      rows = rows.filter((r) => keep.has(r.id));
      scoped = true;
    }
    return envelope({ rows, scoped });
  }
}
