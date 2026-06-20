import { describe, expect, it } from 'vitest';

import { ScaledScore } from '../scaled-score';

describe('ScaledScore (052)', () => {
  it('clamps out-of-range SCORM scaled scores to [0,1]', () => {
    expect(ScaledScore.fromScormScaled(1.5).value).toBe(1);
    expect(ScaledScore.fromScormScaled(-0.5).value).toBe(0);
    expect(ScaledScore.fromScormScaled(0.42).value).toBe(0.42);
  });

  it('derives the same value across all three source shapes', () => {
    // 0.8 from SCORM scaled, SCORM raw/max, xAPI scaled, and AGS given/max.
    expect(ScaledScore.fromScormScaled(0.8).value).toBeCloseTo(0.8);
    expect(ScaledScore.fromRawMax(80, 100).value).toBeCloseTo(0.8);
    expect(ScaledScore.fromXapiScaled(0.8).value).toBeCloseTo(0.8);
    expect(ScaledScore.fromAgs(8, 10).value).toBeCloseTo(0.8);
  });

  it('clamps an AGS score that exceeds its maximum', () => {
    expect(ScaledScore.fromAgs(120, 100).value).toBe(1);
  });

  it('rejects invalid raw/max and AGS denominators', () => {
    expect(() => ScaledScore.fromRawMax(5, 0)).toThrow();
    expect(() => ScaledScore.fromAgs(5, 0)).toThrow();
    expect(() => ScaledScore.fromScormScaled(Number.NaN)).toThrow();
  });
});
