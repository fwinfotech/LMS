import { describe, expect, it } from 'vitest';

import { n } from './test-support';
import { buildTimeline } from './timeline';

const RANGE = { start: '2026-06-01', end: '2026-06-30' };

describe('buildTimeline', () => {
  it('positions a bar by start/end within the range', () => {
    // June has 29 days of span (01->30). A 10th->20th task starts ~31% in, spans ~34%.
    const view = buildTimeline([n('a', 'Task', { start: '2026-06-10', due: '2026-06-20' })], {
      startField: 'start',
      endField: 'due',
      range: RANGE,
    });
    const bar = view.bars[0]!;
    expect(bar.offset).toBeGreaterThan(0);
    expect(bar.offset).toBeLessThan(1);
    expect(bar.length).toBeGreaterThan(0);
    expect(bar.offset + bar.length).toBeLessThanOrEqual(1);
  });

  it('treats a node with only an end date as a zero-length marker (milestone)', () => {
    const view = buildTimeline([n('m', 'Milestone', { due: '2026-06-15' })], { endField: 'due', range: RANGE });
    expect(view.bars[0]!.length).toBe(0);
  });

  it('clamps bars that extend beyond the range to [0,1]', () => {
    const view = buildTimeline([n('a', 'Task', { start: '2026-05-01', due: '2026-08-01' })], {
      startField: 'start',
      endField: 'due',
      range: RANGE,
    });
    const bar = view.bars[0]!;
    expect(bar.offset).toBe(0);
    expect(bar.offset + bar.length).toBeLessThanOrEqual(1);
  });

  it('routes nodes without a date to unscheduled', () => {
    const view = buildTimeline([n('x', 'Task', {})], { endField: 'due', range: RANGE });
    expect(view.bars).toHaveLength(0);
    expect(view.unscheduled.map((u) => u.id)).toEqual(['x']);
  });
});
