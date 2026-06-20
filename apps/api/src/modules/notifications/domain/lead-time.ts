/**
 * 033 — LeadTime value object. Fixed deadline-reminder lead times: 24h and 1h before the due date
 * (FR-009; per-user/per-org overrides out of scope this release). `fireAt(dueAt, leadTime)` is pure
 * lead-time math; the clock is injected by the caller, never read here.
 */

export const LEAD_TIMES = ['h24', 'h1'] as const;
export type LeadTime = (typeof LEAD_TIMES)[number];

const LEAD_TIME_SET: ReadonlySet<string> = new Set(LEAD_TIMES);
export const isLeadTime = (value: string): value is LeadTime => LEAD_TIME_SET.has(value);

const LEAD_MS: Readonly<Record<LeadTime, number>> = {
  h24: 24 * 60 * 60 * 1000,
  h1: 1 * 60 * 60 * 1000,
};

/** The instant a reminder should fire = dueAt − lead. */
export const fireAt = (dueAt: Date, leadTime: LeadTime): Date =>
  new Date(dueAt.getTime() - LEAD_MS[leadTime]);
