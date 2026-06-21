import { describe, expect, it } from 'vitest';

import {
  buildDedupeKey,
  waitingCoalesceSourceRef,
} from '../src/notifications/notification-dedupe.js';

/**
 * T014 — the dedupe-key builder is deterministic, offset-distinct, and coalesces
 * same-window waiting arrivals into one bucket (R5). Covers the SC-002 key-stability
 * premise — the unique constraint can only de-duplicate if the key is stable.
 *
 * Feature 025 — the key is now CHANNEL-DISTINCT (load-bearing for exactly-once-PER-CHANNEL):
 * the same logical notification fanned to EMAIL + SMS + WHATSAPP yields three distinct keys,
 * so the second/third legs no longer collide with the first and get wrongly DEDUPED.
 */
describe('notification dedupe key (T013/T014, channel-distinct — feature 025)', () => {
  const base = {
    organizationId: 'org-1',
    channel: 'EMAIL' as const,
    kind: 'MEETING_REMINDER' as const,
    sourceRef: 'occurrence:occ-1',
    recipientRef: 'abc123',
  };

  it('is deterministic for identical inputs', () => {
    expect(buildDedupeKey({ ...base, offsetMinutes: 1440 })).toBe(
      buildDedupeKey({ ...base, offsetMinutes: 1440 }),
    );
  });

  it('is distinct per lead-time offset', () => {
    expect(buildDedupeKey({ ...base, offsetMinutes: 1440 })).not.toBe(
      buildDedupeKey({ ...base, offsetMinutes: 10 }),
    );
  });

  it('is distinct per recipient', () => {
    const a = buildDedupeKey({ ...base, recipientRef: 'aaa', offsetMinutes: 10 });
    const b = buildDedupeKey({ ...base, recipientRef: 'bbb', offsetMinutes: 10 });
    expect(a).not.toBe(b);
  });

  it('EMAIL and SMS of the SAME logical notification are DISTINCT (exactly-once per channel)', () => {
    const email = buildDedupeKey({ ...base, channel: 'EMAIL', offsetMinutes: 10 });
    const sms = buildDedupeKey({ ...base, channel: 'SMS', offsetMinutes: 10 });
    const whatsapp = buildDedupeKey({ ...base, channel: 'WHATSAPP', offsetMinutes: 10 });
    expect(email).not.toBe(sms);
    expect(email).not.toBe(whatsapp);
    expect(sms).not.toBe(whatsapp);
  });

  it('the SAME channel + same other inputs is STABLE (a duplicate SMS dedupes against itself)', () => {
    const a = buildDedupeKey({ ...base, channel: 'SMS', offsetMinutes: 10 });
    const b = buildDedupeKey({ ...base, channel: 'SMS', offsetMinutes: 10 });
    expect(a).toBe(b);
  });

  it('carries the channel in the key shape', () => {
    expect(buildDedupeKey({ ...base, channel: 'SMS', offsetMinutes: 10 })).toBe(
      'org-1:SMS:MEETING_REMINDER:occurrence:occ-1:abc123:10',
    );
  });

  it('omits the offset for non-reminder kinds', () => {
    const key = buildDedupeKey({
      organizationId: 'org-1',
      channel: 'EMAIL',
      kind: 'CERTIFICATE_READY',
      sourceRef: 'certificate:cert-1',
      recipientRef: 'abc',
    });
    expect(key).toBe('org-1:EMAIL:CERTIFICATE_READY:certificate:cert-1:abc');
  });

  it('coalesces same-window waiting arrivals into one bucket', () => {
    const windowSec = 120;
    const t0 = 1_000_000_000_000;
    const a = waitingCoalesceSourceRef('m-1', t0, windowSec);
    const b = waitingCoalesceSourceRef('m-1', t0 + 60_000, windowSec); // +60s, same bucket
    const c = waitingCoalesceSourceRef('m-1', t0 + 200_000, windowSec); // +200s, next bucket
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('separates buckets per meeting', () => {
    const windowSec = 120;
    const t0 = 1_000_000_000_000;
    expect(waitingCoalesceSourceRef('m-1', t0, windowSec)).not.toBe(
      waitingCoalesceSourceRef('m-2', t0, windowSec),
    );
  });
});
