import { readDate, type ViewNode } from '@novaflow/view-blocks';

export interface MyDaySections {
  overdue: ViewNode[];
  today: ViewNode[];
  upcoming: ViewNode[];
  noDate: ViewNode[];
}

const DAY_MS = 86_400_000;

function startOfUtcDay(ms: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/**
 * Bucket tasks for the mobile "My Day" screen, relative to `todayMs` (injected for determinism).
 * Every task lands in exactly one section — overdue / today / upcoming / noDate (PARTITION).
 */
export function myDay(tasks: readonly ViewNode[], todayMs: number, dueField = 'due'): MyDaySections {
  const start = startOfUtcDay(todayMs);
  const end = start + DAY_MS;
  const sections: MyDaySections = { overdue: [], today: [], upcoming: [], noDate: [] };
  for (const task of tasks) {
    const due = readDate(task, dueField);
    if (due === undefined) sections.noDate.push(task);
    else if (due < start) sections.overdue.push(task);
    else if (due < end) sections.today.push(task);
    else sections.upcoming.push(task);
  }
  return sections;
}
