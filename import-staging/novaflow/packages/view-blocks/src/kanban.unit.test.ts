import { describe, expect, it } from 'vitest';

import { buildKanban, UNASSIGNED } from './kanban';
import { n } from './test-support';

const STATUSES = ['open', 'in_progress', 'blocked', 'done'];

describe('buildKanban', () => {
  it('places cards in their declared columns, keeping declared order', () => {
    const view = buildKanban([n('a', 'Task', { status: 'done' }), n('b', 'Task', { status: 'open' })], {
      groupBy: 'status',
      columns: STATUSES,
    });
    expect(view.columns.map((c) => c.key)).toEqual([...STATUSES]);
    expect(view.columns.find((c) => c.key === 'open')!.cards.map((x) => x.id)).toEqual(['b']);
    expect(view.columns.find((c) => c.key === 'done')!.cards.map((x) => x.id)).toEqual(['a']);
  });

  it('shows declared columns even when empty', () => {
    const view = buildKanban([], { groupBy: 'status', columns: STATUSES });
    expect(view.columns.map((c) => c.key)).toEqual([...STATUSES]);
    expect(view.columns.every((c) => c.cards.length === 0)).toBe(true);
  });

  it('appends a column for unknown group values', () => {
    const view = buildKanban([n('a', 'Task', { status: 'triage' })], { groupBy: 'status', columns: STATUSES });
    const triage = view.columns.find((c) => c.key === 'triage');
    expect(triage).toBeDefined();
    expect(view.columns.indexOf(triage!)).toBeGreaterThan(STATUSES.length - 1); // after declared
  });

  it('routes nodes missing the field into a trailing unassigned column', () => {
    const view = buildKanban([n('a', 'Epic', {})], { groupBy: 'status', columns: STATUSES });
    const last = view.columns[view.columns.length - 1]!;
    expect(last.key).toBe(UNASSIGNED);
    expect(last.cards.map((x) => x.id)).toEqual(['a']);
  });
});
