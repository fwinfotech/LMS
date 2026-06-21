import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MockCalendarSyncAdapter } from '../src/integrations/calendar/mock-calendar-sync.adapter.js';
import { CALENDAR_SYNC_PORT, type CalendarSyncPort } from '../src/meetings/calendar-sync.port.js';
import { createHarness, type Harness } from './helpers.js';

/**
 * T039 — the build-order interface-unchanged proof (feature 019, US3, SC-008,
 * FR-018). The 002 CalendarSyncPort interface is UNCHANGED; CALENDAR_SYNC_PORT is
 * bound to the REAL MockCalendarSyncAdapter (not the declared-only/unbound default).
 */
describe('US3 — 002 CalendarSyncPort interface unchanged (feature 019)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });

  afterAll(async () => {
    await h.close();
  });

  it('the port source still declares exactly pushMeeting + removeMeeting (no re-signature)', () => {
    const portPath = fileURLToPath(
      new URL('../src/meetings/calendar-sync.port.ts', import.meta.url),
    );
    const source = readFileSync(portPath, 'utf8');
    expect(source).toContain(
      'pushMeeting(organizationId: string, meetingId: string): Promise<void>',
    );
    expect(source).toContain(
      'removeMeeting(organizationId: string, meetingId: string): Promise<void>',
    );
    // No new method was added to the interface.
    const methodMatches = source.match(/^\s+\w+\(organizationId: string/gmu) ?? [];
    expect(methodMatches.length).toBe(2);
  });

  it('the bound CALENDAR_SYNC_PORT provider is the real MockCalendarSyncAdapter', () => {
    const bound = h.app.get<CalendarSyncPort>(CALENDAR_SYNC_PORT);
    expect(bound).toBeInstanceOf(MockCalendarSyncAdapter);
    // The shape is exactly the two methods (a runtime presence check).
    expect(typeof bound.pushMeeting).toBe('function');
    expect(typeof bound.removeMeeting).toBe('function');
  });
});
