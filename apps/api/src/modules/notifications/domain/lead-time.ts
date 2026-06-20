/**
 * 033 — LeadTime value object. Fixed deadline-reminder lead times: 24h and 1h before the due date
 * (FR-009; per-user/per-org overrides out of scope this release). `fireAt(dueAt, leadTime)` is pure
 * lead-time math; the clock is injected by the caller, never read here.
 *
 * `LEAD_TIMES` is the set the deadline-reminder PLANNER iterates (still exactly the two deadline leads,
 * so the assessment planner is unchanged). 043 adds `live_t15` (a 15-min-before-start join reminder for
 * a live class) as a recognised lead VALUE — it rides the same ReminderSchedule table + once-per-lead
 * dedup, but is written inline at schedule time by 043, never produced by the deadline planner.
 */
export const LEAD_TIMES = ['h24', 'h1'] as const;
export type DeadlineLeadTime = (typeof LEAD_TIMES)[number];

// 043 join-reminder lead, recognised by the reminder pipeline but not planned by the deadline scanner.
export const LIVE_LEAD_TIMES = ['live_t15'] as const;
export type LeadTime = DeadlineLeadTime | (typeof LIVE_LEAD_TIMES)[number];

const LEAD_TIME_SET: ReadonlySet<string> = new Set([...LEAD_TIMES, ...LIVE_LEAD_TIMES]);
export const isLeadTime = (value: string): value is LeadTime => LEAD_TIME_SET.has(value);

const LEAD_MS: Readonly<Record<LeadTime, number>> = {
  h24: 24 * 60 * 60 * 1000,
  h1: 1 * 60 * 60 * 1000,
  live_t15: 15 * 60 * 1000,
};

/** The instant a reminder should fire = dueAt − lead. */
export const fireAt = (dueAt: Date, leadTime: LeadTime): Date =>
  new Date(dueAt.getTime() - LEAD_MS[leadTime]);
