import { ValidationFailedError } from '@repo/shared-kernel';

/** Estimated lesson length in minutes (FR-002). Non-negative; capped at a sane upper bound. */
export const assertDuration = (minutes: number | null): number | null => {
  if (minutes === null) return null;
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 100_000) {
    throw new ValidationFailedError('Invalid duration', [
      { field: 'durationMinutes', message: 'expected a non-negative integer number of minutes' },
    ]);
  }
  return minutes;
};
