import { InvalidStateTransitionError, ValidationFailedError } from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import { Handle } from './handle';
import { Tenant } from './tenant';

describe('Handle', () => {
  it('normalizes and validates', () => {
    expect(Handle.create('Northgate-University').value).toBe('northgate-university');
    expect(() => Handle.create('ab')).toThrow(ValidationFailedError);
    expect(() => Handle.create('-bad')).toThrow(ValidationFailedError);
  });
});

describe('Tenant aggregate', () => {
  const make = (): Tenant =>
    Tenant.create({ id: 't1', handle: 'acme', name: 'Acme', occurredAt: new Date() });

  it('emits OrganizationCreated on creation', () => {
    expect(
      make()
        .pullEvents()
        .map((e) => e.name),
    ).toContain('OrganizationCreated');
  });

  it('enforces status transitions (archived is terminal)', () => {
    const t = make();
    t.pullEvents();
    t.changeStatus('suspended', new Date());
    expect(t.snapshot().status).toBe('suspended');
    t.changeStatus('active', new Date());
    t.changeStatus('archived', new Date());
    expect(t.snapshot().status).toBe('archived');
    expect(() => t.changeStatus('active', new Date())).toThrow(InvalidStateTransitionError);
    expect(t.pullEvents().map((e) => e.name)).toContain('OrganizationStatusChanged');
  });

  it('updates profile and branding', () => {
    const t = make();
    t.updateProfile({ name: 'Acme Inc' });
    t.updateBranding({ primary: '#4f46e5' });
    expect(t.snapshot().name).toBe('Acme Inc');
    expect(t.snapshot().branding.primary).toBe('#4f46e5');
  });
});
