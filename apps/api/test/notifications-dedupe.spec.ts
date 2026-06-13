import { describe, expect, it } from 'vitest';
import {
  buildDedupeKey,
  waitingCoalesceSourceRef,
} from '../src/notifications/notification-dedupe.js';

/**
 * T014 — the dedupe-key builder is deterministic, offset-distinct, and coalesces
 * same-window waiting arrivals into one bucket (R5). Covers the SC-002 key-stability
 * premise — the unique constraint can only de-duplicate if the key is stable.
 */
describe('notification dedupe key (T013/T014)', () => {
  const base = {
    organizationId: 'org-1',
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

  it('omits the offset for non-reminder kinds', () => {
    const key = buildDedupeKey({
      organizationId: 'org-1',
      kind: 'CERTIFICATE_READY',
      sourceRef: 'certificate:cert-1',
      recipientRef: 'abc',
    });
    expect(key).toBe('org-1:CERTIFICATE_READY:certificate:cert-1:abc');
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
