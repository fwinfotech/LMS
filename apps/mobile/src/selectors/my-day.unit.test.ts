import type { ViewNode } from '@novaflow/view-blocks';
import { describe, expect, it } from 'vitest';

import { myDay } from './my-day';

const n = (id: string, due?: string): ViewNode => ({ id, type: 'Task', properties: due ? { due } : {} });
// "today" = 2026-06-18 (UTC)
const TODAY = Date.UTC(2026, 5, 18, 9, 30);

describe('myDay', () => {
  it('buckets tasks into overdue / today / upcoming / noDate', () => {
    const s = myDay([n('a', '2026-06-10'), n('b', '2026-06-18'), n('c', '2026-06-25'), n('d')], TODAY);
    expect(s.overdue.map((t) => t.id)).toEqual(['a']);
    expect(s.today.map((t) => t.id)).toEqual(['b']);
    expect(s.upcoming.map((t) => t.id)).toEqual(['c']);
    expect(s.noDate.map((t) => t.id)).toEqual(['d']);
  });

  it('PARTITION: every task lands in exactly one section', () => {
    const tasks = [n('a', '2026-06-01'), n('b', '2026-06-18T23:00:00Z'), n('c', '2026-12-31'), n('d'), n('e', 'not-a-date')];
    const s = myDay(tasks, TODAY);
    const total = s.overdue.length + s.today.length + s.upcoming.length + s.noDate.length;
    expect(total).toBe(tasks.length);
    const ids = [...s.overdue, ...s.today, ...s.upcoming, ...s.noDate].map((t) => t.id).sort();
    expect(ids).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});
