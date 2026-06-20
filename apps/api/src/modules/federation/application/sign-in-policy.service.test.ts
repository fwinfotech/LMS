import { describe, expect, it } from 'vitest';

import { SsoRequiredError } from '../domain/errors';
import type { SignInPolicyReaderPort } from '../domain/ports';
import { SignInPolicyService } from './sign-in-policy.service';

const reader = (values: Record<string, string>): SignInPolicyReaderPort => ({
  resolve: async () => values,
});
const clockAt = (iso: string) => ({ now: () => new Date(iso) });

describe('SignInPolicyService.evaluate (040 FR-011/012)', () => {
  it('SSO-required refuses the password path at the boundary (grace 0)', async () => {
    const svc = new SignInPolicyService(
      reader({ ssoRequired: 'true' }),
      clockAt('2026-06-20T00:00:00Z'),
    );
    await expect(
      svc.evaluate('t1', 'a1', {
        graceStartedAt: new Date('2026-06-20T00:00:00Z'),
        mfaActive: false,
        via: 'password',
      }),
    ).rejects.toBeInstanceOf(SsoRequiredError);
  });

  it('SSO-required does NOT block the federated path', async () => {
    const svc = new SignInPolicyService(
      reader({ ssoRequired: 'true' }),
      clockAt('2026-06-20T00:00:00Z'),
    );
    await expect(
      svc.evaluate('t1', 'a1', {
        graceStartedAt: new Date('2026-06-20T00:00:00Z'),
        mfaActive: false,
        via: 'federation',
      }),
    ).resolves.toEqual({ mfaEnforcementBlocks: false });
  });

  it('SSO grace defers the password-path refusal', async () => {
    const svc = new SignInPolicyService(
      reader({ ssoRequired: 'true', ssoGracePeriodDays: '5' }),
      clockAt('2026-06-22T00:00:00Z'),
    );
    await expect(
      svc.evaluate('t1', 'a1', {
        graceStartedAt: new Date('2026-06-20T00:00:00Z'),
        mfaActive: false,
        via: 'password',
      }),
    ).resolves.toEqual({ mfaEnforcementBlocks: false });
  });

  it('MFA-required blocks after the grace window for a member with no active factor', async () => {
    const svc = new SignInPolicyService(
      reader({ mfaRequired: 'true', mfaEnrollmentGraceDays: '7' }),
      clockAt('2026-06-28T00:00:00Z'),
    );
    const d = await svc.evaluate('t1', 'a1', {
      graceStartedAt: new Date('2026-06-20T00:00:00Z'),
      mfaActive: false,
      via: 'federation',
    });
    expect(d.mfaEnforcementBlocks).toBe(true);
  });

  it('MFA-required does NOT block within the grace window or when the member has MFA active', async () => {
    const svc = new SignInPolicyService(
      reader({ mfaRequired: 'true', mfaEnrollmentGraceDays: '7' }),
      clockAt('2026-06-24T00:00:00Z'),
    );
    const within = await svc.evaluate('t1', 'a1', {
      graceStartedAt: new Date('2026-06-20T00:00:00Z'),
      mfaActive: false,
      via: 'federation',
    });
    expect(within.mfaEnforcementBlocks).toBe(false);
    const active = await svc.evaluate('t1', 'a1', {
      graceStartedAt: new Date('2026-06-01T00:00:00Z'),
      mfaActive: true,
      via: 'federation',
    });
    expect(active.mfaEnforcementBlocks).toBe(false);
  });
});
