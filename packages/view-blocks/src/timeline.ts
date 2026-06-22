import { parseDate, readDate, type ViewNode } from './types';

export interface TimelineBar {
  id: string;
  node: ViewNode;
  /** Fraction of the range where the bar starts, in [0, 1]. */
  offset: number;
  /** Fraction of the range the bar spans, in [0, 1 - offset]. */
  length: number;
  start: number;
  end: number;
}

export interface TimelineView {
  range: { start: number; end: number };
  bars: TimelineBar[];
  /** Nodes with no parseable date — never dropped, surfaced separately. */
  unscheduled: ViewNode[];
}

export interface TimelineOptions {
  endField: string;
  /** When omitted, bars are zero-length markers at `endField` (e.g. milestones). */
  startField?: string;
  range: { start: number | string; end: number | string };
}

const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n);

/**
 * Lay nodes onto a horizontal timeline as fractional bars within a range. A node with a parseable
 * end date becomes a bar clamped to the range (so offset∈[0,1] and offset+length≤1 — the BOUNDS
 * property); nodes without a date go to `unscheduled`. bars ∪ unscheduled = every input node, once.
 */
export function buildTimeline(nodes: readonly ViewNode[], options: TimelineOptions): TimelineView {
  const rangeStart = parseDate(options.range.start) ?? 0;
  const rangeEnd = parseDate(options.range.end) ?? rangeStart;
  const span = rangeEnd - rangeStart;

  const bars: TimelineBar[] = [];
  const unscheduled: ViewNode[] = [];

  for (const node of nodes) {
    const end = readDate(node, options.endField);
    if (end === undefined) {
      unscheduled.push(node);
      continue;
    }
    const start = options.startField ? (readDate(node, options.startField) ?? end) : end;
    const lo = Math.min(start, end);
    const hi = Math.max(start, end);

    let offset = 0;
    let length = 0;
    if (span > 0) {
      offset = clamp01((lo - rangeStart) / span);
      const rawEnd = clamp01((hi - rangeStart) / span);
      length = Math.max(0, rawEnd - offset);
    }
    bars.push({ id: node.id, node, offset, length, start: lo, end: hi });
  }

  return { range: { start: rangeStart, end: rangeEnd }, bars, unscheduled };
}
