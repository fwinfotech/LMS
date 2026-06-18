import { readDate, type ViewNode } from './types';

export interface CalendarDay {
  /** ISO date, e.g. "2026-06-18". */
  date: string;
  day: number;
  nodes: ViewNode[];
}

export interface CalendarView {
  year: number;
  /** 1-12. */
  month: number;
  days: CalendarDay[];
  /** Dated nodes that fall outside this month. */
  outside: ViewNode[];
  /** Nodes with no parseable date. */
  undated: ViewNode[];
}

export interface CalendarOptions {
  dateField: string;
  year: number;
  /** 1-12. */
  month: number;
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** Days in a month (month is 1-12). Computed in UTC so it's timezone-stable. */
function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Bucket nodes into a month's day cells by a date property (UTC, timezone-stable). Dated nodes
 * outside the month go to `outside`; undated nodes to `undated`. Every node appears in exactly one
 * place across days ∪ outside ∪ undated (PARTITION).
 */
export function buildCalendar(nodes: readonly ViewNode[], options: CalendarOptions): CalendarView {
  const { year, month, dateField } = options;
  const count = daysInMonth(year, month);

  const days: CalendarDay[] = [];
  const byDay = new Map<number, CalendarDay>();
  for (let d = 1; d <= count; d += 1) {
    const cell: CalendarDay = { date: `${year}-${pad(month)}-${pad(d)}`, day: d, nodes: [] };
    days.push(cell);
    byDay.set(d, cell);
  }

  const outside: ViewNode[] = [];
  const undated: ViewNode[] = [];

  for (const node of nodes) {
    const ms = readDate(node, dateField);
    if (ms === undefined) {
      undated.push(node);
      continue;
    }
    const dt = new Date(ms);
    if (dt.getUTCFullYear() === year && dt.getUTCMonth() + 1 === month) {
      byDay.get(dt.getUTCDate())!.nodes.push(node);
    } else {
      outside.push(node);
    }
  }

  return { year, month, days, outside, undated };
}
