import { describe, expect, it } from 'vitest';

import {
  ConsentRequiredError,
  type DomainError,
  InvalidStateTransitionError,
  isDomainError,
  ValidationFailedError,
} from './errors';

describe('DomainError taxonomy', () => {
  it('carries a stable kind + code per error', () => {
    const cases: Array<[DomainError, string, string]> = [
      [new ConsentRequiredError('consent needed'), 'consent_required', 'CONSENT_REQUIRED'],
      [
        new InvalidStateTransitionError('bad transition'),
        'invalid_state_transition',
        'INVALID_STATE_TRANSITION',
      ],
      [
        new ValidationFailedError('invalid', [{ field: 'email', message: 'required' }]),
        'validation_failed',
        'VALIDATION_FAILED',
      ],
    ];
    for (const [error, kind, code] of cases) {
      expect(error.kind).toBe(kind);
      expect(error.code).toBe(code);
      expect(isDomainError(error)).toBe(true);
    }
  });

  it('preserves details and is a real Error', () => {
    const e = new ValidationFailedError('invalid', [{ field: 'name', message: 'too short' }]);
    expect(e).toBeInstanceOf(Error);
    expect(e.details[0]?.field).toBe('name');
  });

  it('does not classify plain errors as domain errors', () => {
    expect(isDomainError(new Error('x'))).toBe(false);
  });
});
