import { ConflictError, ValidationFailedError } from '@repo/shared-kernel';

/** A refund is `full` when it clears the remaining refundable balance, else `partial`. */
export type RefundKind = 'full' | 'partial';

/**
 * The validated amount of one refund against a settled payment (042, FR-001, INV-R2). Integer paise only.
 * Constructed against the payment's REMAINING refundable balance (original charge − already-refunded):
 *   - amount ≤ 0 or non-integer → `ValidationFailedError` (→ 422)
 *   - amount > remaining        → `ConflictError` (→ 409); the cumulative refunded total can never exceed
 *                                 the original charge.
 *   - amount === remaining      → `full` (clears the balance); else `partial`.
 * Omitting the amount means "refund the full remaining balance".
 */
export class RefundAmount {
  private constructor(
    readonly amountCents: number,
    readonly kind: RefundKind,
  ) {}

  /**
   * Build a refund amount against the remaining refundable balance.
   * @param requested integer paise to refund, or undefined for the full remaining balance.
   * @param remainingCents the payment's still-refundable balance (original − already refunded).
   */
  static of(requested: number | undefined, remainingCents: number): RefundAmount {
    if (!Number.isInteger(remainingCents) || remainingCents < 0) {
      throw new ValidationFailedError('Remaining refundable balance is invalid', [
        { field: 'remainingCents', message: 'invalid_balance' },
      ]);
    }
    const amount = requested ?? remainingCents;
    if (!Number.isInteger(amount)) {
      throw new ValidationFailedError('Refund amount must be an integer paise value', [
        { field: 'amountCents', message: 'not_an_integer' },
      ]);
    }
    if (amount <= 0) {
      throw new ValidationFailedError('Refund amount must be greater than zero', [
        { field: 'amountCents', message: 'must_be_positive' },
      ]);
    }
    if (amount > remainingCents) {
      throw new ConflictError(
        'Refund amount would exceed the remaining refundable balance for this payment',
      );
    }
    return new RefundAmount(amount, amount === remainingCents ? 'full' : 'partial');
  }
}
