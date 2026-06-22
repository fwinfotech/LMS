/**
 * Capacity/workload board view selector (046 US3). Turns the workload roll-up rows into a sortable
 * view model with a relative-load bar (each row's share of the max total). Pure + framework-agnostic.
 */

/** Mirrors the api-client `WorkloadRow` DTO. */
export interface WorkloadRowInput {
  groupId: string;
  totalEstimate: number;
  itemCount: number;
}

export interface CapacityRow {
  groupId: string;
  totalEstimate: number;
  itemCount: number;
  /** 0..100 — this row's total relative to the most-loaded row (for a bar width). */
  loadPercent: number;
}

export interface CapacityView {
  rows: CapacityRow[];
  maxEstimate: number;
}

export type CapacitySort = 'total' | 'count' | 'group';

/**
 * Build the capacity view. Rows are sorted by `sort` (default 'total' descending so the most
 * over-allocated person is first); `loadPercent` is each row's share of the max total estimate.
 */
export function buildCapacity(
  rows: readonly WorkloadRowInput[],
  sort: CapacitySort = 'total',
): CapacityView {
  const maxEstimate = rows.reduce((m, r) => Math.max(m, r.totalEstimate), 0);
  const sorted = [...rows].sort((a, b) => {
    if (sort === 'count') return b.itemCount - a.itemCount || a.groupId.localeCompare(b.groupId);
    if (sort === 'group') return a.groupId.localeCompare(b.groupId);
    return b.totalEstimate - a.totalEstimate || a.groupId.localeCompare(b.groupId);
  });
  return {
    maxEstimate,
    rows: sorted.map((r) => ({
      groupId: r.groupId,
      totalEstimate: r.totalEstimate,
      itemCount: r.itemCount,
      loadPercent: maxEstimate === 0 ? 0 : Math.round((r.totalEstimate / maxEstimate) * 100),
    })),
  };
}
