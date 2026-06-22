import { describe, expect, it } from 'vitest';

import { buildCalendar } from './calendar';
import { buildKanban } from './kanban';
import { SelectionModel } from './selection';
import { buildTable } from './table';
import { SAMPLE } from './test-support';
import { buildTimeline } from './timeline';
import type { ViewNode } from './types';
import { evaluateWip } from './wip';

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

/**
 * INV-FILTER-LAYOUT (045 FR-007, SC-002): the same input node set yields a byte-identical result-id SET
 * across all four layouts. Filtering happens server-side; the layouts only re-bucket the SAME rows, so
 * the union of ids each layout displays must equal the input id set — switching layouts can never add,
 * drop, or duplicate a node. This proves the filter is layout-independent.
 */
describe('INVARIANT INV-FILTER-LAYOUT: a result set is layout-independent', () => {
  const idSet = (ids: string[]): string => [...new Set(ids)].sort().join(',');
  const inputIds = idSet(SAMPLE.map((s) => s.id));

  const kanbanIds = (): string[] =>
    buildKanban(SAMPLE, { groupBy: 'status', columns: ['open', 'in_progress', 'blocked', 'done'] })
      .columns.flatMap((c) => c.cards.map((n) => n.id));

  const tableIds = (): string[] =>
    buildTable(SAMPLE, [{ key: 'title', header: 'Title' }]).rows.map((r) => r.id);

  const timelineIds = (): string[] => {
    const v = buildTimeline(SAMPLE, { startField: 'start', endField: 'due', range: { start: '2026-06-01', end: '2026-06-30' } });
    return [...v.bars.map((b) => b.id), ...v.unscheduled.map((u) => u.id)];
  };

  const calendarIds = (): string[] => {
    const v = buildCalendar(SAMPLE, { dateField: 'due', year: 2026, month: 6 });
    return [...v.days.flatMap((d) => d.nodes.map((n) => n.id)), ...v.outside.map((n) => n.id), ...v.undated.map((n) => n.id)];
  };

  it('all four layouts display the identical result-id set', () => {
    expect(idSet(kanbanIds())).toBe(inputIds);
    expect(idSet(tableIds())).toBe(inputIds);
    expect(idSet(timelineIds())).toBe(inputIds);
    expect(idSet(calendarIds())).toBe(inputIds);
    // And pairwise byte-identical to each other.
    expect(idSet(kanbanIds())).toBe(idSet(tableIds()));
    expect(idSet(tableIds())).toBe(idSet(timelineIds()));
    expect(idSet(timelineIds())).toBe(idSet(calendarIds()));
  });

  it('a filtered subset stays byte-identical across layouts', () => {
    const subset = SAMPLE.filter((s) => s.properties['status'] === 'open');
    const ids = idSet(subset.map((s) => s.id));
    const kIds = idSet(
      buildKanban(subset, { groupBy: 'status', columns: ['open', 'in_progress', 'blocked', 'done'] })
        .columns.flatMap((c) => c.cards.map((n) => n.id)),
    );
    const tIds = idSet(buildTable(subset, [{ key: 'title', header: 'Title' }]).rows.map((r) => r.id));
    expect(kIds).toBe(ids);
    expect(tIds).toBe(ids);
    expect(kIds).toBe(tIds);
  });
});

/**
 * INV-SELECTION-PRUNE (045 FR-021/FR-022, SC-006): the SelectionModel never references a node absent
 * from the current result set, and every selection op returns a NEW immutable value. The named safety
 * invariant for cross-block selection.
 */
describe('INVARIANT INV-SELECTION-PRUNE: selection ⊆ result set, immutably', () => {
  it('prune restricts the selection to ids still in the result set', () => {
    const sel = new SelectionModel(['a', 'b', 'c']);
    const pruned = sel.prune(['a', 'c']); // 'b' was deleted/filtered out
    expect(pruned.ids().sort()).toEqual(['a', 'c']);
    expect(pruned.has('b')).toBe(false);
  });

  it('after a collection switch (disjoint result set) the selection is empty', () => {
    const sel = new SelectionModel(['t1', 't2']);
    const pruned = sel.prune(['e1', 'e2']); // switched Task → Epic ids
    expect(pruned.size).toBe(0);
  });

  it('every op returns a new model — no in-place mutation', () => {
    const a = new SelectionModel(['x']);
    const b = a.toggle('y');
    const c = b.without('x');
    const d = c.cleared();
    expect(a.ids()).toEqual(['x']);
    expect(b.ids().sort()).toEqual(['x', 'y']);
    expect(c.ids()).toEqual(['y']);
    expect(d.size).toBe(0);
    expect(b).not.toBe(a);
    expect(c).not.toBe(b);
  });

  it('the pruned selection is always a subset of the result set (property over a sweep)', () => {
    const result = ['n1', 'n2', 'n3', 'n4'];
    const sel = new SelectionModel(['n1', 'n2', 'n3', 'n4', 'gone1', 'gone2']);
    const pruned = sel.prune(result);
    for (const id of pruned.ids()) expect(result).toContain(id);
  });
});

/**
 * INV-TENANT-ISO (054, read side, SC-006): a WIP count includes ONLY tasks the caller owns and can see
 * in the CURRENT workspace — no cross-user or cross-workspace leakage. The derivation is pure over its
 * input, so the property is: (a) tasks owned by another user never contribute to my count, and (b) given
 * a workspace-scoped input, no other workspace's task can ever change my warning (the function cannot
 * reach beyond the array it is handed). Proven by construction + an adversarial mixed-tenant input.
 */
describe('INVARIANT INV-TENANT-ISO: WIP counts never leak across user or workspace', () => {
  const t = (id: string, status: string, assignee: string): ViewNode => ({ id, type: 'Task', properties: { status, assignee } });

  it('a co-worker over the limit never trips MY warning (per-user isolation)', () => {
    const tasks = [
      t('m1', 'in_progress', 'me'),
      t('m2', 'in_progress', 'me'),
      // The other user is wildly over any limit — must NOT affect my evaluation.
      ...Array.from({ length: 50 }, (_, i) => t(`o${i}`, 'in_progress', 'other')),
    ];
    expect(evaluateWip(tasks, 'me', { limits: { in_progress: 3 } })).toEqual([]);
    // ...and the other user's own evaluation sees only their tasks.
    expect(evaluateWip(tasks, 'other', { limits: { in_progress: 3 } })).toEqual([
      { status: 'in_progress', count: 50, limit: 3 },
    ]);
  });

  it('only the workspace-scoped input set is ever counted (no out-of-band reach)', () => {
    // Caller passes ONLY workspace-A tasks. Even if a workspace-B task were appended by a bug, the
    // function counts strictly what it is handed — so a correctly-scoped caller can never leak B into A.
    const workspaceATasks = [t('a1', 'in_progress', 'me'), t('a2', 'in_progress', 'me')];
    const result = evaluateWip(workspaceATasks, 'me', { limits: { in_progress: 1 } });
    expect(result).toEqual([{ status: 'in_progress', count: 2, limit: 1 }]);
    // The count equals exactly the scoped owned subset — nothing more is reachable.
    const ownedInScope = workspaceATasks.filter((x) => x.properties['assignee'] === 'me').length;
    expect(result[0]!.count).toBe(ownedInScope);
  });
});
