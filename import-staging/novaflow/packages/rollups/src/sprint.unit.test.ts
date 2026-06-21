import type { GraphNode } from '@novaflow/graph-core';
import type { NovaqlExecutor, NovaqlResult } from '@novaflow/novaql';
import { fixedClock } from '@novaflow/shared-kernel';
import { describe, expect, it } from 'vitest';

import { sprintBurndown, sprintForecast, sprintSummary } from './sprint';

const NOW = new Date('2026-06-20T12:00:00.000Z');
const clock = fixedClock(NOW);

const task = (id: string, status: string, props: Record<string, unknown> = {}): GraphNode => ({
  id,
  workspaceId: 'WS',
  type: 'Task',
  createdBy: null,
  properties: { status, ...props },
  created: '2026-06-01T00:00:00.000Z',
  updated: props['updated'] as string ?? '2026-06-10T00:00:00.000Z',
  deleted: null,
});

const sprintNode = (props: Record<string, unknown> = {}): GraphNode => ({
  id: 'S1',
  workspaceId: 'WS',
  type: 'Sprint',
  createdBy: null,
  properties: { name: 'Sprint 1', start: '2026-06-01T00:00:00.000Z', end: '2026-06-14T00:00:00.000Z', ...props },
  created: '2026-06-01T00:00:00.000Z',
  updated: '2026-06-01T00:00:00.000Z',
  deleted: null,
});

function fakeExecutor(tasks: GraphNode[]): NovaqlExecutor {
  return {
    async run(_ws: string, _source: string): Promise<NovaqlResult> {
      return { kind: 'nodes', query: { type: 'Sprint', filters: [], traversals: [] }, nodes: tasks };
    },
  } as unknown as NovaqlExecutor;
}

const deps = (tasks: GraphNode[]) => ({ pool: {} as never, executor: fakeExecutor(tasks), clock });

describe('sprintSummary', () => {
  it('reports total/complete/remaining + remaining-estimate sum', async () => {
    const tasks = [
      task('t1', 'done', { estimate: 3 }),
      task('t2', 'done', { estimate: 2 }),
      task('t3', 'open', { estimate: 5 }),
      task('t4', 'in_progress', { estimate: 8 }),
      task('t5', 'open', {}), // missing estimate → 0
    ];
    const r = await sprintSummary(deps(tasks), 'WS', 'S1');
    expect(r).toEqual({ sprintId: 'S1', total: 5, complete: 2, remaining: 3, remainingEstimate: 13 });
  });
});

describe('sprintBurndown', () => {
  it('returns an ordered remaining-work series spanning start → end', async () => {
    const tasks = [
      task('t1', 'done', { updated: '2026-06-02T00:00:00.000Z' }),
      task('t2', 'done', { updated: '2026-06-05T00:00:00.000Z' }),
      task('t3', 'open'),
    ];
    const r = await sprintBurndown(deps(tasks), 'WS', sprintNode());
    expect(r.points.length).toBeGreaterThan(0);
    // ordered ascending by date.
    const dates = r.points.map((p) => p.date);
    expect([...dates].sort()).toEqual(dates);
    // first point: nothing burned yet (3 remaining); last point: 1 remaining (t3 never done).
    expect(r.points[0]!.remaining).toBe(3);
    expect(r.points[r.points.length - 1]!.remaining).toBe(1);
  });
});

describe('sprintForecast', () => {
  it('narrates "finish K of N" with P85 >= P50 when throughput exists', async () => {
    // Many done members across distinct days → enough throughput samples.
    const done = Array.from({ length: 15 }, (_, i) =>
      task(`d${i}`, 'done', { updated: `2026-06-${String(2 + i).padStart(2, '0')}T00:00:00.000Z` }),
    );
    const remaining = Array.from({ length: 6 }, (_, i) => task(`r${i}`, 'open'));
    const r = await sprintForecast(deps([...done, ...remaining]), 'WS', sprintNode({ end: '2026-06-30T00:00:00.000Z' }));
    expect(r.insufficientData).toBe(false);
    expect(r.p50).not.toBeNull();
    expect(r.p85).not.toBeNull();
    expect(r.p85!).toBeGreaterThanOrEqual(r.p50!);
    expect(r.label).toBe('P85 finish 21 of 21');
  });

  it('flags insufficient throughput history rather than a misleading finish', async () => {
    // No completed members at all → no throughput history to sample from.
    const tasks = [task('t1', 'open'), task('t2', 'open')];
    const r = await sprintForecast(deps(tasks), 'WS', sprintNode());
    expect(r.insufficientData).toBe(true);
    expect(r.p50).toBeNull();
    expect(r.p85).toBeNull();
    expect(r.label).toMatch(/insufficient/);
  });

  it('returns a finished forecast (0 periods) when nothing remains', async () => {
    const tasks = [task('t1', 'done'), task('t2', 'done')];
    const r = await sprintForecast(deps(tasks), 'WS', sprintNode());
    expect(r.remaining).toBe(0);
    expect(r.p50).toBe(0);
    expect(r.insufficientData).toBe(false);
  });
});
