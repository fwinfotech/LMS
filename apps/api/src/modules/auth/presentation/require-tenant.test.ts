import { ValidationFailedError } from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import { requireTenant } from './require-tenant';

describe('requireTenant', () => {
  it('returns a well-formed organization id', () => {
    const id = '00000000-0000-7000-8000-000000000001';
    expect(requireTenant(id)).toBe(id);
  });

  it('rejects a missing organization', () => {
    expect(() => requireTenant(undefined)).toThrow(ValidationFailedError);
  });

  it('rejects a handle or typo as a validation error, not a server error', () => {
    expect(() => requireTenant('demo')).toThrow('Unknown organization');
  });
});
