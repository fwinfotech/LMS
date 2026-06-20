import type { GraphEdge, GraphNode } from '@novaflow/graph-core';
import { describe, expect, it } from 'vitest';

import { criticalPath, fromDependsOn } from './cpm';
import { buildSchedule, taskFromNode } from './schedule';

/**
 * SLIP-RISK-MATCHES-SLACK (047, FR-005, SC-006): across generated dependency graphs, every task the
 * engine reports with slack=0 is `critical`, every task with slack>threshold is `safe`, and every
 * 0<slack≤threshold is `at-risk` — 0 misclassifications against the engine's own slack output.
 */

const node = (id: string, estimate: number): GraphNode => ({
  id,
  workspaceId: 'ws',
  type: 'Task',
  properties: { estimate },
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

// A small deterministic PRNG so the generated graphs are reproducible.
function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

/** Generate a random DAG: edges only go from a higher index to a lower index (acyclic by construction). */
function genDag(rng: () => number, count: number) {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  for (let i = 0; i < count; i++) nodes.push(node(`t${i}`, 1 + Math.floor(rng() * 5)));
  for (let i = 1; i < count; i++) {
    // each task depends_on 0..2 earlier tasks
    const k = Math.floor(rng() * 3);
    for (let j = 0; j < k; j++) {
      const dep = Math.floor(rng() * i);
      edges.push(edge(`t${i}`, `t${dep}`));
    }
  }
  return { nodes, edges };
}

describe('INVARIANT SLIP-RISK-MATCHES-SLACK', () => {
  it('flags match the engine slack across generated graphs, 0 misclassifications', () => {
    const thresholds = [1, 2, 3];
    for (let seed = 1; seed <= 40; seed++) {
      const rng = makeRng(seed);
      const count = 3 + Math.floor(rng() * 15);
      const { nodes, edges } = genDag(rng, count);
      const tasks = nodes.map(taskFromNode);
      const engine = criticalPath(tasks, fromDependsOn(edges.map((e) => ({ from: e.from, to: e.to }))));

      for (const threshold of thresholds) {
        const result = buildSchedule(tasks, edges, { atRiskThreshold: threshold });
        for (const t of result.tasks) {
          const slack = engine.schedule[t.id]!.slack;
          const expected = slack <= 0 ? 'critical' : slack <= threshold ? 'at-risk' : 'safe';
          expect(t.slipRisk, `seed ${seed} task ${t.id} slack ${slack} threshold ${threshold}`).toBe(expected);
          if (slack === 0) expect(t.slipRisk).toBe('critical');
          if (slack > threshold) expect(t.slipRisk).toBe('safe');
        }
        // every critical-path task is slack 0 and flagged critical
        for (const id of result.criticalPath) {
          expect(engine.schedule[id]!.slack).toBe(0);
          expect(result.tasks.find((t) => t.id === id)!.slipRisk).toBe('critical');
        }
      }
    }
  });
});
