import { ValidationFailedError } from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import { Stars } from './stars';

describe('Stars value object (INV-2)', () => {
  it('accepts the inclusive bounds 1 and 5', () => {
    expect(Stars.of(1).value).toBe(1);
    expect(Stars.of(5).value).toBe(5);
    expect(Stars.of(3).value).toBe(3);
  });

  it('rejects out-of-range values', () => {
    expect(() => Stars.of(0)).toThrow(ValidationFailedError);
    expect(() => Stars.of(6)).toThrow(ValidationFailedError);
    expect(() => Stars.of(-1)).toThrow(ValidationFailedError);
  });

  it('rejects non-integers', () => {
    expect(() => Stars.of(3.5)).toThrow(ValidationFailedError);
    expect(() => Stars.of(Number.NaN)).toThrow(ValidationFailedError);
  });
});
