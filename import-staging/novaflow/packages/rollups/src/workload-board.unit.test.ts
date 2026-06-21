import type { GraphNode } from '@novaflow/graph-core';
import type { NovaqlExecutor, NovaqlResult } from '@novaflow/novaql';
import { describe, expect, it } from 'vitest';

import { workloadBoard } from './workload-board';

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
 * Fake executor: `people()` returns the people set; a per-person `<-assigned_to<-` returns that
 * person's tasks keyed by the id embedded in the query string. Isolates the roll-up math from SQL.
 */
function fakeExecutor(opts: {
  people: GraphNode[];
  tasksByPerson: Record<string, GraphNode[]>;
  teamPeople?: GraphNode[];
}): NovaqlExecutor {
  return {
    async run(_ws: string, source: string): Promise<NovaqlResult> {
      const q = { type: 'X', filters: [], traversals: [] };
      if (source.startsWith('teams(')) {
        return { kind: 'nodes', query: q, nodes: opts.teamPeople ?? [] };
      }
      if (source.startsWith('people()')) {
        return { kind: 'nodes', query: q, nodes: opts.people };
      }
      // per-person task query: extract the embedded id.
      const m = source.match(/id: "([^"]+)"/);
      const id = m?.[1] ?? '';
      return { kind: 'nodes', query: q, nodes: opts.tasksByPerson[id] ?? [] };
    },
  } as unknown as NovaqlExecutor;
}

const deps = (executor: NovaqlExecutor) => ({ pool: {} as never, executor });

describe('workloadBoard', () => {
  it('reports summed estimate and item count per person', async () => {
    const people = [node('p1', 'Person'), node('p2', 'Person')];
    const ex = fakeExecutor({
      people,
      tasksByPerson: {
        p1: [node('t1', 'Task', { estimate: 3 }), node('t2', 'Task', { estimate: 5 })],
        p2: [node('t3', 'Task', { estimate: 2 })],
      },
    });
    const { rows } = await workloadBoard(deps(ex), 'WS');
    expect(rows).toEqual([
      { groupId: 'p1', totalEstimate: 8, itemCount: 2 },
      { groupId: 'p2', totalEstimate: 2, itemCount: 1 },
    ]);
  });

  it('counts a missing-estimate task as 0 estimate but still one item', async () => {
    const ex = fakeExecutor({
      people: [node('p1', 'Person')],
      tasksByPerson: { p1: [node('t1', 'Task', { estimate: 4 }), node('t2', 'Task', {})] },
    });
    const { rows } = await workloadBoard(deps(ex), 'WS');
    expect(rows[0]).toEqual({ groupId: 'p1', totalEstimate: 4, itemCount: 2 });
  });

  it('includes a person with no assigned work as a 0 row', async () => {
    const ex = fakeExecutor({ people: [node('p1', 'Person')], tasksByPerson: {} });
    const { rows } = await workloadBoard(deps(ex), 'WS');
    expect(rows[0]).toEqual({ groupId: 'p1', totalEstimate: 0, itemCount: 0 });
  });

  it('sorts by total estimate descending (over-allocation first), then groupId', async () => {
    const ex = fakeExecutor({
      people: [node('a', 'Person'), node('b', 'Person'), node('c', 'Person')],
      tasksByPerson: {
        a: [node('t', 'Task', { estimate: 1 })],
        b: [node('t', 'Task', { estimate: 9 })],
        c: [node('t', 'Task', { estimate: 9 })],
      },
    });
    const { rows } = await workloadBoard(deps(ex), 'WS');
    expect(rows.map((r) => r.groupId)).toEqual(['b', 'c', 'a']);
  });

  it('scopes to a team (only People reachable via membership)', async () => {
    const ex = fakeExecutor({
      people: [node('p1', 'Person'), node('p2', 'Person')],
      teamPeople: [node('p1', 'Person')],
      tasksByPerson: { p1: [node('t1', 'Task', { estimate: 5 })] },
    });
    const { rows } = await workloadBoard(deps(ex), 'WS', { team: 'team-1' });
    expect(rows).toEqual([{ groupId: 'p1', totalEstimate: 5, itemCount: 1 }]);
  });
});
