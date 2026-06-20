import { ValidationFailedError } from '@repo/shared-kernel';

/** DPDP floor — a tenant may RAISE the minor threshold above 18 but never lower it. */
export const AGE_THRESHOLD_FLOOR = 18;

/**
 * The policy age below which a person is a minor (FR-002). Platform default 18; tenant-raisable via the
 * `minorAgeThreshold` policy; a value below the DPDP floor of 18 is rejected (raise-only).
 */
export class AgeThreshold {
  private constructor(readonly years: number) {}

  static readonly DEFAULT = new AgeThreshold(AGE_THRESHOLD_FLOOR);

  /** Build from a 006 policy value, rejecting anything below the floor or non-integer (raise-only). */
  static fromPolicy(value: string | number | null | undefined): AgeThreshold {
    if (value === null || value === undefined || value === '') return AgeThreshold.DEFAULT;
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isInteger(n) || n < AGE_THRESHOLD_FLOOR) {
      throw new ValidationFailedError(
        `minorAgeThreshold must be an integer >= ${AGE_THRESHOLD_FLOOR}`,
        [{ field: 'minorAgeThreshold', message: `>= ${AGE_THRESHOLD_FLOOR}` }],
      );
    }
    return new AgeThreshold(n);
  }
}
