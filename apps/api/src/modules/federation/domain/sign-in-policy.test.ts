import { describe, expect, it } from 'vitest';

import { SignInPolicy } from './sign-in-policy';

describe('SignInPolicy (040 FR-011/012/013/015)', () => {
  it('defaults preserve current behaviour when nothing is set', () => {
    const p = SignInPolicy.fromPolicies({});
    expect(p.ssoRequired).toBe(false);
    expect(p.mfaRequired).toBe(false);
    expect(p.isSocialPermitted('google')).toBe(false);
    expect(p.jitAllowedForDomain('example.com')).toBe(false); // empty allow-list disables JIT
    expect(p.mfaEnrollmentGraceDays).toBe(7);
    expect(p.ssoGracePeriodDays).toBe(0);
  });

  it('resolves permitted social providers from the comma list', () => {
    const p = SignInPolicy.fromPolicies({ permittedSocial: 'google, microsoft, bogus' });
    expect(p.isSocialPermitted('google')).toBe(true);
    expect(p.isSocialPermitted('microsoft')).toBe(true);
  });

  it('JIT is allowed only for a listed verified domain (FR-015)', () => {
    const p = SignInPolicy.fromPolicies({ jitEmailDomains: 'school.edu, ACME.com' });
    expect(p.jitAllowedForDomain('school.edu')).toBe(true);
    expect(p.jitAllowedForDomain('acme.com')).toBe(true); // case-insensitive
    expect(p.jitAllowedForDomain('other.com')).toBe(false);
  });

  it('SSO-required is enforced at the boundary with grace 0 by default (FR-011)', () => {
    const p = SignInPolicy.fromPolicies({ ssoRequired: 'true' });
    const t0 = new Date('2026-06-20T00:00:00Z');
    expect(p.ssoEnforcedNow(t0, t0)).toBe(true); // grace 0 → effective immediately
  });

  it('SSO grace defers blocking by the configured days', () => {
    const p = SignInPolicy.fromPolicies({ ssoRequired: 'true', ssoGracePeriodDays: '3' });
    const start = new Date('2026-06-20T00:00:00Z');
    const within = new Date('2026-06-22T00:00:00Z');
    const after = new Date('2026-06-24T00:00:00Z');
    expect(p.ssoEnforcedNow(start, within)).toBe(false);
    expect(p.ssoEnforcedNow(start, after)).toBe(true);
  });

  it('MFA-required blocks only after the enrollment grace window (FR-012)', () => {
    const p = SignInPolicy.fromPolicies({ mfaRequired: 'true', mfaEnrollmentGraceDays: '7' });
    const start = new Date('2026-06-20T00:00:00Z');
    const within = new Date('2026-06-25T00:00:00Z'); // 5 days
    const after = new Date('2026-06-28T00:00:00Z'); // 8 days
    expect(p.mfaEnforcedNow(start, within)).toBe(false);
    expect(p.mfaEnforcedNow(start, after)).toBe(true);
  });

  it('MFA not required → never enforced', () => {
    const p = SignInPolicy.fromPolicies({ mfaRequired: 'false' });
    const t = new Date();
    expect(p.mfaEnforcedNow(new Date(0), t)).toBe(false);
  });
});
