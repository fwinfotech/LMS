import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Logger,
  Param,
  Post,
  Query,
  UseFilters,
  UseGuards,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { computeAnalytics, parseAnalyticsRequest } from '@repo/analytics';
import { projectThroughput, type ThroughputPeriod } from '@repo/forecasting';
import type { GraphService } from '@repo/graph-core';
import type { Pool } from '@repo/novaflow-database';
import { envelope, NotFoundError, systemClock, ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { goalProgress, sprintView, workloadBoard } from '@repo/rollups';
import type { SchedulingService } from '@repo/scheduling';
import type { SearchService } from '@repo/search';

import { isSecurityNodeType } from '../graph/security-nodes';
import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { optEnum, optInt } from '../shared/validate';
import { authorize, canReadNode, policyPrincipal } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { GRAPH_SERVICE, NOVAFLOW_POOL, SCHEDULING_SERVICE, SEARCH_SERVICE } from '../workspace.tokens';

const toInt = (v: string | undefined): number | undefined => {
  if (v === undefined) return undefined;
  const n = Number(v);
  return Number.isInteger(n) ? n : NaN;
};

/**
 * NovaFlow discovery reads (044 search, 046 roll-ups, 047 scheduling, 048/054 delivery analytics), ported
 * from `routes.ts`. All workspace-scoped and authorized before any compute; every bad input is a typed
 * envelope (NEVER-500). search enforces a per-hit read predicate + security-node exclusion (CRITICAL-2);
 * a dependency cycle re-wraps to DEPENDENCY_CYCLE. Pure reads — no audit, no writes.
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class DiscoveryController {
  private readonly logger = new Logger('analytics.summary');

  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    @Inject(GRAPH_SERVICE) private readonly graph: GraphService,
    @Inject(SEARCH_SERVICE) private readonly search: SearchService,
    @Inject(SCHEDULING_SERVICE) private readonly scheduling: SchedulingService,
  ) {}

  /** A dependency cycle is a typed VALIDATION_FAILED/DEPENDENCY_CYCLE, never a 500 (047 FR-006). */
  private surfaceCycle(err: unknown): never {
    if (err instanceof ValidationFailedError && /cycle/i.test(err.message)) {
      throw new ValidationFailedError(err.message, { ...err.details, reason: 'DEPENDENCY_CYCLE' });
    }
    throw err;
  }

  @Get('v1/search')
  async searchNodes(
    @CurrentPrincipal() p: Principal,
    @Query('term') term?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    authorize(p, 'node:read');
    if (term === undefined) throw new ValidationFailedError('A search term is required', { field: 'term' });
    const lim = toInt(limit);
    const off = toInt(offset);
    if (Number.isNaN(lim) || Number.isNaN(off)) {
      throw new ValidationFailedError('limit and offset must be integers', {});
    }
    optInt(lim, 'limit', { min: 1, max: 100 });
    optInt(off, 'offset', { min: 0 });
    const principal = policyPrincipal(p);
    const result = await this.search.search(
      { workspaceId: p.workspaceId, term, limit: lim ?? 20, offset: off ?? 0 },
      (hit) => !isSecurityNodeType(hit.type) && canReadNode(p, { id: hit.id, workspaceId: p.workspaceId }),
    );
    void principal;
    return envelope(result);
  }

  @Get('v1/goals/:id/progress')
  async goalProgress(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    authorize(p, 'node:read');
    const node = await this.graph.getNode(p.workspaceId, id);
    if (node.type !== 'Goal') throw new NotFoundError(`Goal ${id} not found`, { id });
    return envelope(await goalProgress({ pool: this.pool }, p.workspaceId, id));
  }

  @Get('v1/workload')
  async workload(@CurrentPrincipal() p: Principal, @Query('team') team?: string) {
    authorize(p, 'node:read');
    return envelope(await workloadBoard({ pool: this.pool }, p.workspaceId, team ? { team } : {}));
  }

  @Get('v1/sprints/:id')
  async sprint(
    @CurrentPrincipal() p: Principal,
    @Param('id') id: string,
    @Query('view') view?: 'summary' | 'burndown' | 'forecast',
  ) {
    authorize(p, 'node:read');
    const node = await this.graph.getNode(p.workspaceId, id);
    if (node.type !== 'Sprint') throw new NotFoundError(`Sprint ${id} not found`, { id });
    return envelope(await sprintView({ pool: this.pool }, p.workspaceId, node, view ?? 'summary'));
  }

  @Post('v1/analytics/summary')
  @HttpCode(200)
  async analyticsSummary(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    authorize(p, 'analytics:read');
    const request = parseAnalyticsRequest(body ?? {});
    const startedAt = systemClock.now().getTime();
    const nodes = await this.graph.query(p.workspaceId, { type: request.collection });
    const summary = computeAnalytics(nodes, request);
    this.logger.log({
      workspaceId: p.workspaceId,
      collection: request.collection,
      matchedNodes: nodes.length,
      computeMs: systemClock.now().getTime() - startedAt,
    });
    return envelope(summary);
  }

  @Get('v1/analytics/throughput')
  async throughput(
    @CurrentPrincipal() p: Principal,
    @Query('period') period?: ThroughputPeriod,
    @Query('window') window?: string,
    @Query('user') user?: string,
  ) {
    authorize(p, 'analytics:read');
    const win = toInt(window);
    if (Number.isNaN(win)) throw new ValidationFailedError('window must be an integer', {});
    optInt(win, 'window', { min: 1, max: 365 });
    optEnum(period, 'period', ['day', 'week'] as const);
    const tasks = await this.graph.query(p.workspaceId, { type: 'Task' });
    const events = tasks
      .filter((t) => t.properties['status'] === 'done')
      .filter((t) => (user === undefined ? true : t.properties['assignee'] === user || t.createdBy === user))
      .map((t) => ({ taskId: t.id, completedAt: Date.parse(t.updated) }))
      .filter((e) => !Number.isNaN(e.completedAt));
    const series = projectThroughput(events, {
      period: period ?? 'day',
      window: win ?? 14,
      nowMs: systemClock.now().getTime(),
    });
    return envelope(series);
  }

  @Get('v1/schedule')
  async schedule(@CurrentPrincipal() p: Principal, @Query('atRiskThreshold') atRiskThreshold?: string) {
    authorize(p, 'node:read');
    const at = toInt(atRiskThreshold);
    if (Number.isNaN(at)) throw new ValidationFailedError('atRiskThreshold must be an integer', {});
    optInt(at, 'atRiskThreshold', { min: 0 });
    try {
      return envelope(await this.scheduling.schedule(p.workspaceId, at !== undefined ? { atRiskThreshold: at } : {}));
    } catch (err) {
      return this.surfaceCycle(err);
    }
  }

  @Post('v1/schedule/whatif')
  @HttpCode(200)
  async whatIf(@CurrentPrincipal() p: Principal, @Body() body: { taskId?: string; duration?: number }) {
    authorize(p, 'node:read');
    if (!body || typeof body.taskId !== 'string' || body.taskId.length < 1 || typeof body.duration !== 'number' || body.duration < 0) {
      throw new ValidationFailedError('taskId and a non-negative duration are required', {});
    }
    try {
      return envelope(await this.scheduling.whatIf(p.workspaceId, { taskId: body.taskId, duration: body.duration }));
    } catch (err) {
      return this.surfaceCycle(err);
    }
  }
}
