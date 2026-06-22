import { describe, expect, it } from 'vitest';

import { computeImpact, type NeedsEdge, toNeedsEdges } from './impact';

// Chain: A depends_on B depends_on C depends_on D  ⇒  A needs B needs C needs D.
const chain: NeedsEdge[] = [
  { from: 'A', to: 'B' },
  { from: 'B', to: 'C' },
  { from: 'C', to: 'D' },
];

describe('computeImpact', () => {
  it('splits upstream (what root needs) from downstream (what needs root)', () => {
    const r = computeImpact('C', chain);
    expect(r.upstream).toEqual(['D']);
    expect(r.downstream).toEqual(['A', 'B']);
    expect(r.cycles).toEqual([]);
  });

  it('returns the full depth-3 affected set from the chain head', () => {
    const r = computeImpact('A', chain);
    expect(r.upstream).toEqual(['B', 'C', 'D']);
    expect(r.downstream).toEqual([]);
  });

  it('marks a 2-node cycle', () => {
    const cyclic: NeedsEdge[] = [
      { from: 'A', to: 'B' },
      { from: 'B', to: 'A' },
    ];
    const r = computeImpact('A', cyclic);
    expect(r.cycles).toEqual([['A', 'B']]);
  });

  it('marks a self-loop', () => {
    const r = computeImpact('A', [{ from: 'A', to: 'A' }]);
    expect(r.cycles).toEqual([['A']]);
  });

  it('respects maxDepth', () => {
    const r = computeImpact('A', chain, { maxDepth: 1 });
    expect(r.upstream).toEqual(['B']);
  });
});

describe('toNeedsEdges', () => {
  it('normalizes depends_on and reverses blocks', () => {
    const needs = toNeedsEdges([
      { from: 'A', to: 'B', type: 'depends_on' },
      { from: 'X', to: 'Y', type: 'blocks' }, // X blocks Y ⇒ Y needs X
      { from: 'M', to: 'N', type: 'informs' }, // ignored
    ]);
    expect(needs).toEqual([
      { from: 'A', to: 'B' },
      { from: 'Y', to: 'X' },
    ]);
  });
});
