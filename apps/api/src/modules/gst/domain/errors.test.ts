import { isDomainError } from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import {
  GstForbiddenError,
  GstInvalidStateError,
  GstNotFoundError,
  PlaceOfSupplyUnknownError,
} from './errors';

describe('GST typed errors (038, Art. X)', () => {
  it('GstForbiddenError → forbidden / 403-shaped, machine code', () => {
    const e = new GstForbiddenError();
    expect(isDomainError(e)).toBe(true);
    expect(e.kind).toBe('forbidden');
    expect(e.code).toBe('GST_FORBIDDEN');
  });

  it('GstInvalidStateError → invalid_state_transition (409)', () => {
    const e = new GstInvalidStateError();
    expect(e.kind).toBe('invalid_state_transition');
    expect(e.code).toBe('GST_INVALID_STATE');
  });

  it('PlaceOfSupplyUnknownError → validation_failed (422) with a field detail', () => {
    const e = new PlaceOfSupplyUnknownError();
    expect(e.kind).toBe('validation_failed');
    expect(e.code).toBe('PLACE_OF_SUPPLY_UNKNOWN');
    expect(e.details[0]?.field).toBe('placeOfSupply');
  });

  it('GstNotFoundError → not_found (404)', () => {
    const e = new GstNotFoundError();
    expect(e.kind).toBe('not_found');
    expect(e.code).toBe('GST_NOT_FOUND');
  });
});
