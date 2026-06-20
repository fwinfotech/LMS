import { describe, expect, it } from 'vitest';

import { FederationFailedError } from './errors';
import { FederatedAssertion } from './federated-assertion';

describe('FederatedAssertion (040 FR-004 fail-closed)', () => {
  it('builds from valid claims and lower-cases the email', () => {
    const a = FederatedAssertion.fromClaims({
      externalSubject: 'sub-123',
      email: 'Alice@Example.COM',
      displayName: 'Alice',
      emailVerified: true,
    });
    expect(a.externalSubject).toBe('sub-123');
    expect(a.email).toBe('alice@example.com');
    expect(a.displayName).toBe('Alice');
    expect(a.emailVerified).toBe(true);
    expect(a.emailDomain()).toBe('example.com');
  });

  it('defaults displayName to the email when none asserted', () => {
    const a = FederatedAssertion.fromClaims({ externalSubject: 's', email: 'b@c.io' });
    expect(a.displayName).toBe('b@c.io');
    expect(a.emailVerified).toBe(false);
  });

  it.each([
    ['missing subject', { externalSubject: null, email: 'a@b.io' }],
    ['empty subject', { externalSubject: '   ', email: 'a@b.io' }],
    ['missing email', { externalSubject: 's', email: null }],
    ['malformed email (no @)', { externalSubject: 's', email: 'nope' }],
    ['malformed email (double @)', { externalSubject: 's', email: 'a@@b.io' }],
    ['malformed email (no domain)', { externalSubject: 's', email: 'a@' }],
  ])('rejects %s with a generic FederationFailedError', (_label, input) => {
    expect(() => FederatedAssertion.fromClaims(input)).toThrow(FederationFailedError);
  });

  it('never exposes a raw-assertion field downstream', () => {
    const a = FederatedAssertion.fromClaims({ externalSubject: 's', email: 'a@b.io' });
    expect(Object.keys(a)).toEqual(['externalSubject', 'email', 'displayName', 'emailVerified']);
  });
});
