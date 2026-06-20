import { ValidationFailedError } from '@repo/shared-kernel';

/**
 * A normalized score in [0, 1] (052). The single currency that SCORM `cmi.score.scaled`, derived xAPI
 * `result.score.scaled`, and LTI AGS `scoreGiven`/`scoreMaximum` all map into before write-back, so the
 * bound gradebook item sees one consistent shape (FR-009/013). Out-of-range inputs clamp to [0, 1].
 */
export class ScaledScore {
  private constructor(readonly value: number) {}

  private static clamp(raw: number): number {
    if (!Number.isFinite(raw)) {
      throw new ValidationFailedError('score is not a finite number', [
        { field: 'score', message: 'not_finite' },
      ]);
    }
    if (raw < 0) return 0;
    if (raw > 1) return 1;
    return raw;
  }

  /** From SCORM `cmi.score.scaled` (already a [-1, 1] in 2004; clamp to [0, 1]). */
  static fromScormScaled(scaled: number): ScaledScore {
    return new ScaledScore(ScaledScore.clamp(scaled));
  }

  /** From a SCORM 1.2 raw/max pair (`cmi.core.score.raw` / `cmi.core.score.max`). */
  static fromRawMax(raw: number, max: number): ScaledScore {
    if (!Number.isFinite(raw) || !Number.isFinite(max) || max <= 0) {
      throw new ValidationFailedError('invalid raw/max score', [
        { field: 'score', message: 'invalid_raw_max' },
      ]);
    }
    return new ScaledScore(ScaledScore.clamp(raw / max));
  }

  /** From a derived xAPI `result.score.scaled`. */
  static fromXapiScaled(scaled: number): ScaledScore {
    return new ScaledScore(ScaledScore.clamp(scaled));
  }

  /** From an LTI AGS `scoreGiven` / `scoreMaximum` pair. */
  static fromAgs(scoreGiven: number, scoreMaximum: number): ScaledScore {
    if (!Number.isFinite(scoreGiven) || !Number.isFinite(scoreMaximum) || scoreMaximum <= 0) {
      throw new ValidationFailedError('invalid AGS score', [
        { field: 'score', message: 'invalid_ags' },
      ]);
    }
    return new ScaledScore(ScaledScore.clamp(scoreGiven / scoreMaximum));
  }
}
