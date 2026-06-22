import { describe, expect, it } from 'vitest';

import { buildCapacity } from './capacity';

const rows = [
  { groupId: 'a', totalEstimate: 4, itemCount: 2 },
  { groupId: 'b', totalEstimate: 10, itemCount: 3 },
  { groupId: 'c', totalEstimate: 10, itemCount: 1 },
];

describe('buildCapacity', () => {
  it('sorts by total descending (then groupId) and computes relative load', () => {
    const v = buildCapacity(rows);
    expect(v.rows.map((r) => r.groupId)).toEqual(['b', 'c', 'a']);
    expect(v.maxEstimate).toBe(10);
    expect(v.rows[0]!.loadPercent).toBe(100);
    expect(v.rows[2]!.loadPercent).toBe(40);
  });

  it('supports sorting by count and by group', () => {
    expect(buildCapacity(rows, 'count').rows.map((r) => r.groupId)).toEqual(['b', 'a', 'c']);
    expect(buildCapacity(rows, 'group').rows.map((r) => r.groupId)).toEqual(['a', 'b', 'c']);
  });

  it('handles an all-zero board without dividing by zero', () => {
    const v = buildCapacity([{ groupId: 'x', totalEstimate: 0, itemCount: 0 }]);
    expect(v.rows[0]!.loadPercent).toBe(0);
    expect(v.maxEstimate).toBe(0);
  });
});
