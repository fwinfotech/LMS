import { ConflictError, ValidationFailedError } from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import { RefundAmount } from './refund-amount';

describe('RefundAmount (042 — refund amount validation, INV-R2)', () => {
  it('a refund clearing the remaining balance is full', () => {
    const a = RefundAmount.of(10000, 10000);
    expect(a.kind).toBe('full');
    expect(a.amountCents).toBe(10000);
  });

  it('omitting the amount refunds the full remaining balance', () => {
    const a = RefundAmount.of(undefined, 7500);
    expect(a.amountCents).toBe(7500);
    expect(a.kind).toBe('full');
  });

  it('a refund below the remaining balance is partial', () => {
    const a = RefundAmount.of(4000, 10000);
    expect(a.kind).toBe('partial');
    expect(a.amountCents).toBe(4000);
  });

  it('at the boundary: remaining-1 is partial, remaining is full', () => {
    expect(RefundAmount.of(9999, 10000).kind).toBe('partial');
    expect(RefundAmount.of(10000, 10000).kind).toBe('full');
  });

  it('rejects a zero or negative amount (422)', () => {
    expect(() => RefundAmount.of(0, 10000)).toThrow(ValidationFailedError);
    expect(() => RefundAmount.of(-1, 10000)).toThrow(ValidationFailedError);
  });

  it('rejects a non-integer amount (422)', () => {
    expect(() => RefundAmount.of(10.5, 10000)).toThrow(ValidationFailedError);
  });

  it('rejects an amount over the remaining balance (409, cumulative clamp)', () => {
    expect(() => RefundAmount.of(10001, 10000)).toThrow(ConflictError);
  });

  it('rejects when there is nothing left to refund (remaining 0 → over-refund)', () => {
    expect(() => RefundAmount.of(1, 0)).toThrow(ConflictError);
  });
});
