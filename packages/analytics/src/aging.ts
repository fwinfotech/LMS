import {
  type AgeBand,
  type AgingWipItem,
  type AgingWipSummary,
  type AnalyticsNode,
  DEFAULT_AGE_BANDS,
  DEFAULT_DONE_STATUS,
} from './contract';

type GraphNode = AnalyticsNode;

/**
 * Pure Aging-WIP metric (FR-007). For each currently-not-done item, returns its open age
 * (`now - created`) and a per-age-band count. Computed against an explicit `now` so results are
 * reproducible (FR-012).
 *
 * Only not-done, non-soft-deleted items with a parseable, non-inverted `created` ≤ `now` are counted
 * (FR-013) — a malformed item is excluded, never corrupts the result. The response carries NO node
 * id / properties (FR-003): each item is reduced to its age + band index.
 *
 * Bands are inclusive-upper-bound `maxAgeMs` (with the final `null` band open-ended). An item lands
 * in the first band whose `maxAgeMs` it does not exceed; the open-ended band catches the rest.
 */
export interface AgingOptions {
  now: number;
  doneStatus?: string;
  ageBands?: readonly AgeBand[];
}

function bandIndexFor(ageMs: number, bands: readonly AgeBand[]): number {
  for (let i = 0; i < bands.length; i += 1) {
    const max = bands[i]!.maxAgeMs;
    if (max === null || ageMs <= max) return i;
  }
  // No open-ended band and the item exceeds every bound → the last band.
  return bands.length - 1;
}

export function agingWip(nodes: readonly GraphNode[], opts: AgingOptions): AgingWipSummary {
  const doneStatus = opts.doneStatus ?? DEFAULT_DONE_STATUS;
  const bands: AgeBand[] = [...(opts.ageBands ?? DEFAULT_AGE_BANDS)];
  const bandCounts = new Array<number>(bands.length).fill(0);
  const items: AgingWipItem[] = [];

  for (const node of nodes) {
    if (node.deleted !== null) continue;
    if (node.properties['status'] === doneStatus) continue; // not-done only
    const created = Date.parse(node.created);
    if (Number.isNaN(created)) continue; // unparseable
    const ageMs = opts.now - created;
    if (ageMs < 0) continue; // inverted (created in the future relative to now)
    const band = bandIndexFor(ageMs, bands);
    bandCounts[band] = (bandCounts[band] ?? 0) + 1;
    items.push({ ageMs, band });
  }

  // Oldest first so a client can flag the stalest WIP without re-sorting.
  items.sort((a, b) => b.ageMs - a.ageMs);

  return { now: opts.now, bands, bandCounts, items };
}
