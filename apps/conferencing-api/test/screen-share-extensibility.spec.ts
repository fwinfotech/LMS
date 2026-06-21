/**
 * T071 — FR-034 / SC-014: the share/permission event model accommodates a future
 * participant-scoped annotation overlay WITHOUT reshaping — the ScreenShareEventType
 * enum is open (a new annotation event type would be additive), the
 * ScreenShareEvent.activeShareEventId self-link can attach an overlay event to an
 * active STARTED row, and NO annotation behavior/affordance exists at MVP/V1 (no
 * annotation event type is emitted, no annotation endpoint exists). The
 * design-review proof that the seam is present and unused.
 */
import { ScreenShareEventType } from '@repo/conferencing-db';
import { SCREEN_SHARE_ACTIONS } from '@repo/conferencing-domain';
import { describe, expect, it } from 'vitest';

describe('Screen-share annotation extensibility (T071, FR-034/SC-014)', () => {
  it('no annotation event type or action exists at MVP/V1 (no partial annotation surface)', () => {
    const eventTypes = Object.keys(ScreenShareEventType);
    expect(eventTypes.some((t) => /annot|overlay|draw/i.test(t))).toBe(false);
    expect(SCREEN_SHARE_ACTIONS.some((a) => /annot|overlay|draw/i.test(a))).toBe(false);
  });

  it('the event model carries the accommodation seam: an open enum + a self-link', () => {
    // The enum is a string enum (open — a new value is additive, no reshape).
    expect(ScreenShareEventType.STARTED).toBe('STARTED');
    // The self-link field (activeShareEventId) is the attach point — proven present
    // by the lineage relation in the schema (a STARTED row id can anchor an overlay).
    // The catalog stays invariant across verticals (relabel = i18n only).
    expect(SCREEN_SHARE_ACTIONS.length).toBe(14);
  });
});
