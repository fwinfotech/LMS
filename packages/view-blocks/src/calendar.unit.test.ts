import { describe, expect, it } from 'vitest';

import { buildCalendar } from './calendar';
import { n } from './test-support';

describe('buildCalendar', () => {
  it('lays out all days of the month', () => {
    const view = buildCalendar([], { dateField: 'due', year: 2026, month: 6 });
    expect(view.days).toHaveLength(30); // June
    expect(view.days[0]!.date).toBe('2026-06-01');
    expect(view.days[29]!.date).toBe('2026-06-30');
  });

  it('buckets a node into its day cell', () => {
    const view = buildCalendar([n('a', 'Task', { due: '2026-06-18' })], { dateField: 'due', year: 2026, month: 6 });
    expect(view.days.find((d) => d.day === 18)!.nodes.map((x) => x.id)).toEqual(['a']);
  });

  it('puts dated nodes outside the month into `outside`', () => {
    const view = buildCalendar([n('a', 'Task', { due: '2026-07-02' })], { dateField: 'due', year: 2026, month: 6 });
    expect(view.outside.map((x) => x.id)).toEqual(['a']);
  });

  it('puts undated nodes into `undated`', () => {
    const view = buildCalendar([n('a', 'Task', {})], { dateField: 'due', year: 2026, month: 6 });
    expect(view.undated.map((x) => x.id)).toEqual(['a']);
  });

  it('handles February leap-year length', () => {
    expect(buildCalendar([], { dateField: 'due', year: 2028, month: 2 }).days).toHaveLength(29);
    expect(buildCalendar([], { dateField: 'due', year: 2026, month: 2 }).days).toHaveLength(28);
  });
});
