import { describe, expect, it } from 'vitest';

import { buildCalendar } from './calendar';
import { buildKanban } from './kanban';
import { SAMPLE } from './test-support';
import { buildTimeline } from './timeline';

/**
 * PARTITION (frontend constitution Art. 6): every bucketing view block assigns each node to EXACTLY
 * ONE cell — none dropped, none duplicated. A view that silently loses a task (or shows it twice) is
 * a data-trust bug, so this is the named safety property for the view layer.
 */
const sortedIds = (ids: string[]): string[] => [...ids].sort();
const ALL = sortedIds(SAMPLE.map((s) => s.id));

function assertPartition(collected: string[]): void {
  // No duplicates: collected length equals input length.
  expect(collected).toHaveLength(SAMPLE.length);
  // Exact coverage: the set of collected ids equals the input set.
  expect(sortedIds(collected)).toEqual(ALL);
}

describe('INVARIANT PARTITION', () => {
  it('Kanban: every node lands in exactly one column', () => {
    const view = buildKanban(SAMPLE, { groupBy: 'status', columns: ['open', 'in_progress', 'blocked', 'done'] });
    assertPartition(view.columns.flatMap((c) => c.cards.map((n) => n.id)));
  });

  it('Calendar: every node lands in exactly one of days ∪ outside ∪ undated', () => {
    const view = buildCalendar(SAMPLE, { dateField: 'due', year: 2026, month: 6 });
    assertPartition([
      ...view.days.flatMap((d) => d.nodes.map((n) => n.id)),
      ...view.outside.map((n) => n.id),
      ...view.undated.map((n) => n.id),
    ]);
  });

  it('Timeline: every node is either a bar or unscheduled, exactly once', () => {
    const view = buildTimeline(SAMPLE, { startField: 'start', endField: 'due', range: { start: '2026-06-01', end: '2026-06-30' } });
    assertPartition([...view.bars.map((b) => b.id), ...view.unscheduled.map((u) => u.id)]);
    // BOUNDS: every bar stays within the visible range.
    for (const bar of view.bars) {
      expect(bar.offset).toBeGreaterThanOrEqual(0);
      expect(bar.offset + bar.length).toBeLessThanOrEqual(1);
    }
  });
});
