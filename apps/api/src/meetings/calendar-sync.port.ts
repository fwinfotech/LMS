/**
 * T020 — two-way calendar sync seam (V2, C7/FR-034). DECLARED ONLY: there is
 * no adapter and no Google/Microsoft/Apple calls tonight. `.ics` export
 * (calendar.controller.ts) is the only calendar surface at MVP. The meeting
 * model already carries everything a future sync needs (UTC instants,
 * timezone, RRULE, overrides, links), so sync attaches later without
 * reshaping the model.
 */
export interface CalendarSyncPort {
  /** Push a meeting/series to an external calendar provider (V2). */
  pushMeeting(organizationId: string, meetingId: string): Promise<void>;
  /** Remove a meeting/series from an external calendar provider (V2). */
  removeMeeting(organizationId: string, meetingId: string): Promise<void>;
}

export const CALENDAR_SYNC_PORT = Symbol('CALENDAR_SYNC_PORT');
