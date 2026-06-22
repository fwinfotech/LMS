import type { Pool } from '@repo/novaflow-database';
import type { GraphNode } from '@repo/graph-core';
import { makeContext, NovaqlExecutor, type QueryContext } from '@repo/novaql';
import { type Clock, systemClock } from '@repo/novaflow-shared-kernel';

/**
 * Derived Goal/OKR progress (046 US2, FR-012..FR-017). Goal progress is NOT a stored scalar — it is
 * computed on read as a downstream roll-up over the Goal's transitive children via `part_of` /
 * `child_of`, expressed with the multi-hop NovaQL primitive (recursive reverse traversal). It is the
 * fraction of transitive LEAF work items (non-Goal/non-Sprint) whose status is `done`.
 *
 * Read-only: it never overwrites the stored `Goal.progress` (INV-READ-ONLY-APPEND-PRESERVED).
 */
export interface GoalProgress {
  goalId: string;
  /** completeCount / totalCount; 0 when there are no leaves (no divide-by-zero). */
  fraction: number;
  /** Transitive leaf work items with status === 'done'. */
  completeCount: number;
  /** Transitive leaf work items (the denominator). */
  totalCount: number;
  /** The leaf node ids that contributed — makes the percentage auditable (FR-016). */
  contributingNodeIds: string[];
}

/** Interior container types that are NOT counted as leaves (they aggregate, not contribute). */
const INTERIOR_TYPES = new Set(['Goal', 'Sprint', 'Epic']);

const DONE = 'done';

export interface GoalProgressDeps {
  pool: Pool;
  clock?: Clock;
  /** Override the executor (tests). Defaults to a real NovaqlExecutor over the pool. */
  executor?: NovaqlExecutor;
}

/**
 * Compute a Goal's derived progress. Recursively traverses BOTH composition edges (`part_of`,
 * `child_of`) in reverse from the goal, de-duplicates the reached node set (cycle-safe — the
 * recursive CTE prunes revisits), keeps only leaves, and returns the done-fraction + the contributing
 * leaf ids. A goal with no leaf descendants returns `{ fraction: 0, completeCount: 0, totalCount: 0 }`.
 */
export async function goalProgress(deps: GoalProgressDeps, workspaceId: string, goalId: string): Promise<GoalProgress> {
  const executor = deps.executor ?? new NovaqlExecutor(deps.pool);
  const ctx: QueryContext = makeContext(null, deps.clock ?? systemClock);

  const reached = new Map<string, GraphNode>();
  for (const edgeType of ['part_of', 'child_of']) {
    // The id is bound via the filter literal; the executor parameterizes it (injection-safe).
    const query = `goals(filter: {id: ${JSON.stringify(goalId)}}) <-${edgeType}*<-`;
    const result = await executor.run(workspaceId, query, ctx);
    if (result.kind === 'nodes') {
      for (const node of result.nodes) reached.set(node.id, node);
    }
  }

  // Leaves are reached nodes that are NOT interior containers and are not the goal itself.
  const leaves = [...reached.values()].filter((n) => n.id !== goalId && !INTERIOR_TYPES.has(n.type));
  const contributingNodeIds = leaves.map((n) => n.id).sort();
  const totalCount = leaves.length;
  const completeCount = leaves.filter((n) => n.properties['status'] === DONE).length;
  const fraction = totalCount === 0 ? 0 : completeCount / totalCount;

  return { goalId, fraction, completeCount, totalCount, contributingNodeIds };
}
