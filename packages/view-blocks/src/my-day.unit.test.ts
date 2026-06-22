import { describe, expect, it } from 'vitest';

import { myDay } from './my-day';
import type { ViewNode } from './types';

const n = (id: string, due?: string): ViewNode => ({ id, type: 'Task', properties: due ? { due } : {} });
const TODAY = Date.UTC(2026, 5, 18, 9, 0); // 2026-06-18

describe('myDay', () => {
  it('buckets by due relative to today', () => {
    const s = myDay([n('a', '2026-06-10'), n('b', '2026-06-18'), n('c', '2026-06-25'), n('d')], TODAY);
    expect(s.overdue.map((t) => t.id)).toEqual(['a']);
    expect(s.today.map((t) => t.id)).toEqual(['b']);
    expect(s.upcoming.map((t) => t.id)).toEqual(['c']);
    expect(s.noDate.map((t) => t.id)).toEqual(['d']);
  });

  it('PARTITION: every task lands in exactly one section', () => {
    const tasks = [n('a', '2026-06-01'), n('b', '2026-06-18T23:00:00Z'), n('c', '2026-12-31'), n('d'), n('e', 'bad-date')];
    const s = myDay(tasks, TODAY);
    const all = [...s.overdue, ...s.today, ...s.upcoming, ...s.noDate].map((t) => t.id);
    expect(all).toHaveLength(tasks.length);
    expect([...all].sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});
