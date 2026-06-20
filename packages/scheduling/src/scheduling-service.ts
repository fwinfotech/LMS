import type { GraphService } from '@novaflow/graph-core';

import {
  buildSchedule,
  runWhatIf,
  type ScheduleResult,
  taskFromNode,
  type WhatIfResult,
} from './schedule';

export interface SchedulingServiceDeps {
  graph: GraphService;
}

export interface ScheduleOptions {
  atRiskThreshold?: number;
}

export interface WhatIfInput {
  taskId: string;
  duration: number;
}

/**
 * Read-only scheduling application service (047, Art. X). Composes the pure assembler over the
 * graph-core ports: it reads `task` nodes via `graph.query` and `depends_on` edges via
 * `graph.edgesByType` — both strictly workspace-scoped (Art. II) — and performs ZERO writes to
 * `nodes` / `edges` / `crdt_ops` / `audit_log` (Art. V/VI). Deterministic and side-effect-free.
 */
export class SchedulingService {
  private readonly graph: GraphService;

  constructor(deps: SchedulingServiceDeps) {
    this.graph = deps.graph;
  }

  private async readGraph(workspaceId: string) {
    const [nodes, edges] = await Promise.all([
      this.graph.query(workspaceId, { type: 'Task' }),
      this.graph.edgesByType(workspaceId, 'depends_on'),
    ]);
    return { tasks: nodes.map(taskFromNode), edges };
  }

  /** Compute the workspace's CPM schedule. No writes (FR-001/FR-002/FR-007). */
  async schedule(workspaceId: string, options: ScheduleOptions = {}): Promise<ScheduleResult> {
    const { tasks, edges } = await this.readGraph(workspaceId);
    return buildSchedule(tasks, edges, options);
  }

  /** Run a what-if duration change. Reads only; never persists (FR-009/FR-015). */
  async whatIf(workspaceId: string, input: WhatIfInput): Promise<WhatIfResult> {
    const { tasks, edges } = await this.readGraph(workspaceId);
    return runWhatIf(tasks, edges, input.taskId, input.duration);
  }
}
