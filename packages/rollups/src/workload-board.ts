import type { GraphNode } from '@repo/graph-core';
import type { Pool } from '@repo/novaflow-database';
import { type Clock, systemClock } from '@repo/novaflow-shared-kernel';
import { makeContext, NovaqlExecutor, type QueryContext } from '@repo/novaql';

/**
 * Workload / capacity board (046 US3, FR-018..FR-022). For each Person (optionally scoped to a Team),
 * the summed `estimate` over the Tasks reached by reversing `assigned_to` (Task -> Person, walked
 * Person -> Tasks) plus the item count. Built on the multi-hop primitive (reverse traversal + sum).
 *
 * Documented rules:
 *  - A Task with no `estimate` contributes 0 to the sum but is still counted as one item (FR-020).
 *  - A Person with no assigned work appears with `{ totalEstimate: 0, itemCount: 0 }` (FR-021).
 *  - Rows are sorted by `totalEstimate` descending, then `groupId` (deterministic; surfaces
 *    over-allocation first).
 */
export interface WorkloadRow {
  groupId: string;
  totalEstimate: number;
  itemCount: number;
}

export interface WorkloadScope {
  /** Restrict to People who are `part_of` this Team node id (membership traversal). */
  team?: string;
}

export interface WorkloadDeps {
  pool: Pool;
  clock?: Clock;
  executor?: NovaqlExecutor;
}

const toNumber = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

export async function workloadBoard(
  deps: WorkloadDeps,
  workspaceId: string,
  scope: WorkloadScope = {},
): Promise<{ rows: WorkloadRow[] }> {
  const executor = deps.executor ?? new NovaqlExecutor(deps.pool);
  const ctx: QueryContext = makeContext(null, deps.clock ?? systemClock);

  // 1) The set of People to report. When scoped to a team, only People `part_of` that team.
  let people: GraphNode[];
  if (scope.team) {
    const teamQuery = `teams(filter: {id: ${JSON.stringify(scope.team)}}) <-part_of*<- people`;
    const res = await executor.run(workspaceId, teamQuery, ctx);
    people = res.kind === 'nodes' ? res.nodes.filter((n) => n.type === 'Person') : [];
  } else {
    const res = await executor.run(workspaceId, 'people()', ctx);
    people = res.kind === 'nodes' ? res.nodes : [];
  }

  // 2) Per person, the reverse-assigned_to task set → summed estimate + item count.
  const rows: WorkloadRow[] = [];
  for (const person of people) {
    const taskQuery = `people(filter: {id: ${JSON.stringify(person.id)}}) <-assigned_to<- tasks`;
    const res = await executor.run(workspaceId, taskQuery, ctx);
    const tasks = res.kind === 'nodes' ? res.nodes : [];
    const totalEstimate = tasks.reduce((sum, t) => sum + toNumber(t.properties['estimate']), 0);
    rows.push({ groupId: person.id, totalEstimate, itemCount: tasks.length });
  }

  rows.sort((a, b) => b.totalEstimate - a.totalEstimate || a.groupId.localeCompare(b.groupId));
  return { rows };
}
