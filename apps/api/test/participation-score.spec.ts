/**
 * T047 — the participation score (FR-018): bounded 0..100, derived only from the declared
 * non-content inputs, scoreInputs surfaced; identical inputs → identical score.
 */
import { describe, expect, it } from 'vitest';
import { computeParticipationScore } from '../src/attendance/participation-score.js';

const HOUR = 3600;

describe('computeParticipationScore (FR-018)', () => {
  it('is bounded 0..100', () => {
    const full = computeParticipationScore({
      creditedDurationSec: HOUR,
      effectiveLengthSec: HOUR,
      segmentCount: 1,
      breakoutDurationSec: HOUR / 2,
    });
    expect(full.score).toBeGreaterThanOrEqual(0);
    expect(full.score).toBeLessThanOrEqual(100);
    expect(full.score).toBe(100); // full presence + single segment + breakout

    const none = computeParticipationScore({
      creditedDurationSec: 0,
      effectiveLengthSec: HOUR,
      segmentCount: 0,
      breakoutDurationSec: 0,
    });
    expect(none.score).toBe(0);
  });

  it('surfaces its PII-free inputs (explainable)', () => {
    const r = computeParticipationScore({
      creditedDurationSec: HOUR * 0.8,
      effectiveLengthSec: HOUR,
      segmentCount: 2,
      breakoutDurationSec: HOUR * 0.2,
    });
    expect(r.inputs.proportionPresent).toBeCloseTo(0.8, 2);
    expect(r.inputs.joinedBreakout).toBe(true);
    expect(typeof r.inputs.continuity).toBe('number');
  });

  it('penalizes reconnects (lower continuity for the same total time)', () => {
    const single = computeParticipationScore({
      creditedDurationSec: HOUR,
      effectiveLengthSec: HOUR,
      segmentCount: 1,
      breakoutDurationSec: 0,
    });
    const many = computeParticipationScore({
      creditedDurationSec: HOUR,
      effectiveLengthSec: HOUR,
      segmentCount: 5,
      breakoutDurationSec: 0,
    });
    expect(single.score).toBeGreaterThan(many.score);
  });

  it('is deterministic — identical inputs → identical score', () => {
    const input = {
      creditedDurationSec: 1234,
      effectiveLengthSec: HOUR,
      segmentCount: 3,
      breakoutDurationSec: 100,
    };
    expect(computeParticipationScore(input).score).toBe(
      computeParticipationScore(input).score,
    );
  });
});
