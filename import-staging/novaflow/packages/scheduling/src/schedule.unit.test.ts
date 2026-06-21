import type { GraphEdge, GraphNode } from '@novaflow/graph-core';
import { describe, expect, it } from 'vitest';

import { buildSchedule, runWhatIf, taskFromNode } from './schedule';

const node = (id: string, estimate?: unknown): GraphNode => ({
  id,
  workspaceId: 'ws',
  type: 'Task',
  properties: estimate === undefined ? {} : { estimate },
  createdBy: null,
  created: 't',
  updated: 't',
  deleted: null,
});

const edge = (from: string, to: string): GraphEdge => ({
  id: `${from}-${to}`,
  workspaceId: 'ws',
  from,
  to,
  type: 'depends_on',
  created: 't',
  deleted: null,
  properties: {},
});

// A(2)→B(3)→C(1) and A→D(1)→C : from depends_on to => to precedes from. So we want C depends_on B,
// B depends_on A, C depends_on D, D depends_on A.
const diamond = () => ({
  tasks: [node('A', 2), node('B', 3), node('C', 1), node('D', 1)].map(taskFromNode),
  edges: [edge('B', 'A'), edge('C', 'B'), edge('D', 'A'), edge('C', 'D')],
});

describe('taskFromNode', () => {
  it('reads duration from properties.estimate', () => {
    expect(taskFromNode(node('x', 5))).toMatchObject({ id: 'x', duration: 5, usedDefaultDuration: false });
  });

  it('defaults a missing estimate to 0 and marks usedDefaultDuration (FR-003)', () => {
    expect(taskFromNode(node('x'))).toMatchObject({ duration: 0, usedDefaultDuration: true });
  });

  it('treats a non-numeric or negative estimate as the 0 default', () => {
    expect(taskFromNode(node('x', 'big'))).toMatchObject({ duration: 0, usedDefaultDuration: true });
    expect(taskFromNode(node('x', -3))).toMatchObject({ duration: 0, usedDefaultDuration: true });
  });
});

describe('buildSchedule', () => {
  it('computes duration 6 and critical [A,B,C] for the diamond, D positive slack (US1 AS-1/AS-3)', () => {
    const { tasks, edges } = diamond();
    const r = buildSchedule(tasks, edges);
    expect(r.duration).toBe(6);
    expect(r.criticalPath).toEqual(['A', 'B', 'C']);
    const d = r.tasks.find((t) => t.id === 'D')!;
    expect(d.slack).toBeGreaterThan(0);
    expect(d.slipRisk).not.toBe('critical');
  });

  it('returns duration 0 and empty critical path for an empty project (edge case)', () => {
    const r = buildSchedule([], []);
    expect(r.duration).toBe(0);
    expect(r.criticalPath).toEqual([]);
    expect(r.tasks).toEqual([]);
  });

  it('a duplicate depends_on edge does not change the result (edge case)', () => {
    const { tasks, edges } = diamond();
    const base = buildSchedule(tasks, edges);
    const dup = buildSchedule(tasks, [...edges, edge('C', 'B')]);
    expect(dup.duration).toBe(base.duration);
    expect(dup.criticalPath).toEqual(base.criticalPath);
  });

  it('ignores an edge referencing an unknown task id (edge case)', () => {
    const { tasks, edges } = diamond();
    const r = buildSchedule(tasks, [...edges, edge('A', 'ZZZ')]);
    expect(r.duration).toBe(6);
    expect(r.criticalPath).toEqual(['A', 'B', 'C']);
  });

  it('marks usedDefaultDuration per task on the schedule', () => {
    const tasks = [node('A', 2), node('B')].map(taskFromNode);
    const r = buildSchedule(tasks, [edge('B', 'A')]);
    expect(r.tasks.find((t) => t.id === 'B')!.usedDefaultDuration).toBe(true);
    expect(r.tasks.find((t) => t.id === 'A')!.usedDefaultDuration).toBe(false);
  });

  // T022: slip-risk classification at default + configured thresholds (FR-005, US2 AS-1/2/3).
  it('classifies slip-risk at the default threshold (1)', () => {
    const { tasks, edges } = diamond();
    const r = buildSchedule(tasks, edges);
    // A,B,C slack 0 => critical. D has slack 2 (> 1) => safe.
    for (const id of ['A', 'B', 'C']) {
      expect(r.tasks.find((t) => t.id === id)!.slipRisk).toBe('critical');
    }
    expect(r.tasks.find((t) => t.id === 'D')!.slipRisk).toBe('safe');
  });

  it('classifies a configured threshold boundary: slack==threshold => at-risk, threshold+1 => safe', () => {
    const { tasks, edges } = diamond();
    // D has slack 2. threshold 2 => at-risk; threshold 1 => safe.
    expect(buildSchedule(tasks, edges, { atRiskThreshold: 2 }).tasks.find((t) => t.id === 'D')!.slipRisk).toBe('at-risk');
    expect(buildSchedule(tasks, edges, { atRiskThreshold: 1 }).tasks.find((t) => t.id === 'D')!.slipRisk).toBe('safe');
  });

  it('throws a typed validation error on a cyclic graph (FR-006), never returning nonsense', () => {
    const tasks = [node('A', 1), node('B', 1)].map(taskFromNode);
    expect(() => buildSchedule(tasks, [edge('A', 'B'), edge('B', 'A')])).toThrowError();
  });

  // T039: performance — 1,000 tasks / 5,000 edges under 1 second (SC-003), never truncated.
  it('computes a 1,000-task / 5,000-edge graph in under 1 second (SC-003)', () => {
    const n = 1000;
    const nodes: GraphNode[] = [];
    const edges: GraphEdge[] = [];
    for (let i = 0; i < n; i++) nodes.push(node(`t${i}`, 1));
    // A long chain (t1 depends_on t0, ...) plus extra fan-in edges to reach ~5,000.
    for (let i = 1; i < n; i++) edges.push(edge(`t${i}`, `t${i - 1}`));
    let extra = 0;
    for (let i = 2; i < n && edges.length < 5000; i++) {
      edges.push(edge(`t${i}`, `t${i - 2}`));
      extra++;
    }
    const tasks = nodes.map(taskFromNode);
    const start = Date.now();
    const r = buildSchedule(tasks, edges);
    const elapsed = Date.now() - start;
    expect(r.tasks).toHaveLength(n); // never truncated
    expect(r.duration).toBe(n); // unit-duration chain => duration n
    expect(edges.length + extra).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(1000);
  });
});

describe('runWhatIf', () => {
  // A→B→C with B@3, baseline 6. (C depends_on B, B depends_on A)
  const chain = () => ({
    tasks: [node('A', 2), node('B', 3), node('C', 1)].map(taskFromNode),
    edges: [edge('B', 'A'), edge('C', 'B')],
  });

  it('returns baseline 6 / new 9 / moved=true for B@6 (US3 AS-1)', () => {
    const { tasks, edges } = chain();
    expect(runWhatIf(tasks, edges, 'B', 6)).toEqual({ baselineDuration: 6, newDuration: 9, movedMilestone: true });
  });

  it('returns unchanged + moved=false for a non-critical task within slack (US3 AS-2)', () => {
    const { tasks, edges } = diamond();
    // D slack 2: increasing to 2 (from 1) keeps within slack => no move.
    expect(runWhatIf(tasks, edges, 'D', 2)).toMatchObject({ baselineDuration: 6, newDuration: 6, movedMilestone: false });
  });

  it('throws NotFoundError for an unknown task id (US3 AS-4)', () => {
    const { tasks, edges } = chain();
    expect(() => runWhatIf(tasks, edges, 'ZZZ', 4)).toThrowError(/not found/i);
  });

  it('throws a validation error for a negative duration (FR-010)', () => {
    const { tasks, edges } = chain();
    expect(() => runWhatIf(tasks, edges, 'B', -1)).toThrowError(/non-negative/i);
  });
});
