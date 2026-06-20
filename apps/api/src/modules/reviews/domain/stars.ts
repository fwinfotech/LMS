import { ValidationFailedError } from '@repo/shared-kernel';

/**
 * Stars — a star rating bounded to the integer range 1..5 (INV-2). Validated at the DTO boundary and
 * re-asserted here in the domain so an out-of-range value can never reach persistence.
 */
export class Stars {
  private constructor(readonly value: number) {}

  static of(value: number): Stars {
    if (!Number.isInteger(value) || value < 1 || value > 5) {
      throw new ValidationFailedError(`Stars must be an integer between 1 and 5, got ${value}`, [
        { field: 'stars', message: 'must be an integer between 1 and 5' },
      ]);
    }
    return new Stars(value);
  }
}
