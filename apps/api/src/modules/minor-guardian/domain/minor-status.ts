import { AgeThreshold } from './age-threshold';

/** Completed years between `dob` and `now`, by calendar date (no timezone drift — Art. XV). */
export const ageYears = (dob: Date, now: Date): number => {
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const monthDelta = now.getUTCMonth() - dob.getUTCMonth();
  const dayDelta = now.getUTCDate() - dob.getUTCDate();
  if (monthDelta < 0 || (monthDelta === 0 && dayDelta < 0)) age -= 1;
  return age;
};

/**
 * Minor status is DERIVED ON READ (FR-002, D2) — never stored. A person is a minor when their completed
 * age is below the threshold. A person with no recorded DOB is NOT a minor for adults-only gating (the
 * consent gate still demands an explicit decision; see the resolver's fail-closed handling).
 */
export const isMinor = (
  dateOfBirth: Date | null | undefined,
  threshold: AgeThreshold,
  now: Date,
): boolean => {
  if (dateOfBirth === null || dateOfBirth === undefined) return false;
  return ageYears(dateOfBirth, now) < threshold.years;
};

/** The derived status surfaced to other capabilities (FR-002). */
export interface MinorStatusView {
  readonly isMinor: boolean;
  readonly thresholdYears: number;
  readonly hasRecordedDob: boolean;
}
