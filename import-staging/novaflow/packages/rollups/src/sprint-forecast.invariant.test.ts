import type { GraphNode } from '@novaflow/graph-core';
import type { NovaqlExecutor, NovaqlResult } from '@novaflow/novaql';
import { fixedClock } from '@novaflow/shared-kernel';
import { describe, expect, it } from 'vitest';

import { sprintForecast } from './sprint';

/**
 * INV-FORECAST-MONOTONE-DETERMINISTIC (046, FR-026, FR-027, SC-008; Acceptance 2, 3): for every
 * Sprint forecast P85 >= P50, and re-running with the fixed seed + identical inputs yields
 * byte-identical P50/P85 figures.
 */
const NOW = new Date('2026-06-30T00:00:00.000Z');
const clock = fixedClock(NOW);

const task = (id: string, status: string, updated: string): GraphNode => ({
  id,
  workspaceId: 'WS',
  type: 'Task',
  createdBy: null,
  properties: { status },
  created: '2026-06-01T00:00:00.000Z',
  updated,
  deleted: null,
});

const sprintNode = (): GraphNode => ({
  id: 'S1',
  workspaceId: 'WS',
  type: 'Sprint',
  createdBy: null,
  properties: { name: 'S', start: '2026-06-01T00:00:00.000Z', end: '2026-06-30T00:00:00.000Z' },
  created: '2026-06-01T00:00:00.000Z',
  updated: '2026-06-01T00:00:00.000Z',
  deleted: null,
});

function fakeExecutor(tasks: GraphNode[]): NovaqlExecutor {
  return {
    async run(): Promise<NovaqlResult> {
      return { kind: 'nodes', query: { type: 'Sprint', filters: [], traversals: [] }, nodes: tasks };
    },
  } as unknown as NovaqlExecutor;
}

const build = (doneDays: number, remaining: number): GraphNode[] => {
  const done = Array.from({ length: doneDays }, (_, i) =>
    task(`d${i}`, 'done', `2026-06-${String(2 + i).padStart(2, '0')}T00:00:00.000Z`),
  );
  const rest = Array.from({ length: remaining }, (_, i) => task(`r${i}`, 'open', '2026-06-01T00:00:00.000Z'));
  return [...done, ...rest];
};

describe('INV-FORECAST-MONOTONE-DETERMINISTIC', () => {
  const cases: Array<[number, number]> = [
    [12, 5],
    [15, 10],
    [20, 3],
    [14, 14],
  ];

  it('P85 >= P50 for every forecast', async () => {
    for (const [doneDays, remaining] of cases) {
      const deps = { pool: {} as never, executor: fakeExecutor(build(doneDays, remaining)), clock };
      const r = await sprintForecast(deps, 'WS', sprintNode());
      expect(r.insufficientData).toBe(false);
      expect(r.p50).not.toBeNull();
      expect(r.p85).not.toBeNull();
      expect(r.p85!, `P85 >= P50 for done=${doneDays} rem=${remaining}`).toBeGreaterThanOrEqual(r.p50!);
    }
  });

  it('re-running with the fixed seed + identical inputs is byte-identical', async () => {
    const tasks = build(15, 8);
    const deps = { pool: {} as never, executor: fakeExecutor(tasks), clock };
    const a = await sprintForecast(deps, 'WS', sprintNode());
    const b = await sprintForecast(deps, 'WS', sprintNode());
    expect(a.p50).toBe(b.p50);
    expect(a.p85).toBe(b.p85);
    expect(a.label).toBe(b.label);
  });
});
