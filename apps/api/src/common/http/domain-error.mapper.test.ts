import {
  ConflictError,
  ConsentRequiredError,
  InvalidStateTransitionError,
  ValidationFailedError,
} from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import { mapDomainError, mapUnknownError } from './domain-error.mapper';

describe('domain-error mapper', () => {
  it('maps consent_required -> 403 with stable code + correlation id', () => {
    const r = mapDomainError(new ConsentRequiredError('consent missing'), 'cid-1');
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('CONSENT_REQUIRED');
    expect(r.body.error.correlationId).toBe('cid-1');
  });

  it('maps invalid_state_transition and conflict -> 409', () => {
    expect(mapDomainError(new InvalidStateTransitionError('x'), 'c').status).toBe(409);
    expect(mapDomainError(new ConflictError('x'), 'c').status).toBe(409);
  });

  it('maps validation_failed -> 422 and surfaces details', () => {
    const r = mapDomainError(
      new ValidationFailedError('invalid', [{ field: 'email', message: 'required' }]),
      'c',
    );
    expect(r.status).toBe(422);
    expect(r.body.error.details?.[0]?.field).toBe('email');
  });

  it('sanitizes unknown errors to 500 with no internal detail', () => {
    const r = mapUnknownError('c');
    expect(r.status).toBe(500);
    expect(r.body.error.code).toBe('INTERNAL');
    expect(r.body.error.message).not.toMatch(/stack|trace/i);
  });
});
