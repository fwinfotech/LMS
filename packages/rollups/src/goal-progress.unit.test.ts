import type { GraphNode } from '@novaflow/graph-core';
import type { NovaqlExecutor, NovaqlResult } from '@novaflow/novaql';
import { describe, expect, it } from 'vitest';

import { goalProgress } from './goal-progress';

const node = (id: string, type: string, props: Record<string, unknown> = {}): GraphNode => ({
  id,
  workspaceId: 'WS',
  type,
  properties: props,
  createdBy: null,
  created: '2026-01-01T00:00:00.000Z',
  updated: '2026-01-01T00:00:00.000Z',
  deleted: null,
});

/**
 * A fake executor: maps each (edgeType) reverse-recursive traversal to a fixed reached-node set, so
 * the roll-up MATH is tested in isolation from SQL. The query string carries the edge type.
 */
function fakeExecutor(byEdge: Record<string, GraphNode[]>): NovaqlExecutor {
  return {
    async run(_ws: string, source: string): Promise<NovaqlResult> {
      const edge = source.includes('part_of') ? 'part_of' : 'child_of';
      return { kind: 'nodes', query: { type: 'Goal', filters: [], traversals: [] }, nodes: byEdge[edge] ?? [] };
    },
  } as unknown as NovaqlExecutor;
}

const deps = (byEdge: Record<string, GraphNode[]>) =>
  ({ pool: {} as never, executor: fakeExecutor(byEdge) });

describe('goalProgress', () => {
  it('reports the done fraction over transitive leaves (2 of 4 = 50%)', async () => {
    const leaves = [
      node('t1', 'Task', { status: 'done' }),
      node('t2', 'Task', { status: 'done' }),
      node('t3', 'Task', { status: 'open' }),
      node('t4', 'Task', { status: 'in_progress' }),
    ];
    const r = await goalProgress(deps({ part_of: leaves }), 'WS', 'G');
    expect(r.fraction).toBe(0.5);
    expect(r.completeCount).toBe(2);
    expect(r.totalCount).toBe(4);
  });

  it('returns a well-defined 0 for a goal with no children (no divide-by-zero)', async () => {
    const r = await goalProgress(deps({}), 'WS', 'G');
    expect(r).toEqual({
      goalId: 'G',
      fraction: 0,
      completeCount: 0,
      totalCount: 0,
      contributingNodeIds: [],
    });
  });

  it('excludes interior containers (nested Goals/Sprints/Epics) from the leaf count', async () => {
    const set = [
      node('childGoal', 'Goal', {}),
      node('sprint', 'Sprint', {}),
      node('epic', 'Epic', {}),
      node('t1', 'Task', { status: 'done' }),
      node('t2', 'Task', { status: 'open' }),
    ];
    const r = await goalProgress(deps({ part_of: set }), 'WS', 'G');
    expect(r.totalCount).toBe(2); // only the two tasks
    expect(r.completeCount).toBe(1);
  });

  it('propagates through nested goals by unioning both composition edges', async () => {
    // part_of yields leaves under one branch, child_of yields leaves under the nested-goal branch.
    const r = await goalProgress(
      deps({
        part_of: [node('a', 'Task', { status: 'done' })],
        child_of: [node('b', 'Task', { status: 'open' }), node('a', 'Task', { status: 'done' })],
      }),
      'WS',
      'G',
    );
    // 'a' de-duplicated across both traversals; total = {a, b}, complete = {a}.
    expect(r.totalCount).toBe(2);
    expect(r.completeCount).toBe(1);
    expect(r.fraction).toBe(0.5);
  });

  it('is explainable: lists the contributing leaf ids (sorted)', async () => {
    const r = await goalProgress(
      deps({ part_of: [node('z', 'Task', { status: 'done' }), node('a', 'Task', { status: 'open' })] }),
      'WS',
      'G',
    );
    expect(r.contributingNodeIds).toEqual(['a', 'z']);
  });

  it('never counts the goal itself even if it appears in the reached set', async () => {
    const r = await goalProgress(
      deps({ part_of: [node('G', 'Goal', {}), node('t1', 'Task', { status: 'done' })] }),
      'WS',
      'G',
    );
    expect(r.totalCount).toBe(1);
  });
});
