import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationFailedError,
} from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import { mapDomainError } from '../../common/http/domain-error.mapper';

/**
 * The 042 money-lifecycle reuses 029's shared typed errors (plan T026). This asserts the
 * error→HTTP-status mapping the controller relies on for each lifecycle failure case:
 *   - learner-refund-attempt / immediate-cancel-without-self-service → 403
 *   - refund-exceeds-charge / not-settled / already-canceled        → 409
 *   - invalid/negative amount                                        → 422
 *   - missing payment/subscription in this org                       → 404
 */
describe('billing-lifecycle typed-error → HTTP mapping (042, Art. X)', () => {
  const cid = 'corr-1';

  it('ForbiddenError → 403 (learner refund / immediate-cancel without self-service)', () => {
    expect(mapDomainError(new ForbiddenError('refunds are admin-only'), cid).status).toBe(403);
  });

  it('ConflictError → 409 (refund-exceeds-charge / not-settled / already-canceled)', () => {
    expect(mapDomainError(new ConflictError('refund exceeds charge'), cid).status).toBe(409);
  });

  it('ValidationFailedError → 422 (invalid/negative amount)', () => {
    const mapped = mapDomainError(
      new ValidationFailedError('bad amount', [
        { field: 'amountCents', message: 'must_be_positive' },
      ]),
      cid,
    );
    expect(mapped.status).toBe(422);
    expect(mapped.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('NotFoundError → 404 (payment/subscription not in this org)', () => {
    expect(mapDomainError(new NotFoundError('payment not found'), cid).status).toBe(404);
  });
});
