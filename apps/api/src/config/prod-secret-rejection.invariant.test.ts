import { describe, expect, it } from 'vitest';

import { validateEnv } from './env.schema';

/**
 * INV(097) — production secret hardening (review C2). The app must REFUSE TO BOOT in production if any
 * cryptographic secret is still its built-in dev default (which is committed to this repo) or is weak;
 * in development/test the defaults are allowed so the app boots without a secrets manager. Because
 * `verifyLmsAccessToken` is the cross-product trust spine, a forgotten `JWT_ACCESS_SECRET` override would
 * otherwise make `super_admin` tokens forgeable everywhere.
 */
const DEV_DEFAULTS: Record<string, string> = {
  JWT_ACCESS_SECRET: 'dev-access-secret-change-me-please',
  JWT_REFRESH_SECRET: 'dev-refresh-secret-change-me-please',
  NOTIFICATIONS_CALLBACK_SIGNING_SECRET: 'dev-notif-callback-secret-change-me',
  FEDERATION_SECRET_BOX_KEY: 'dev-federation-secret-box-key-change-me-please',
  INTEGRITY_PROCTORING_CALLBACK_SECRET: 'dev-proctoring-callback-secret-change-me',
};

const STRONG = 'k'.repeat(40); // not a dev default, >= 32 chars
const strongSecrets = Object.fromEntries(Object.keys(DEV_DEFAULTS).map((k) => [k, STRONG]));

describe('INV(097): production rejects dev-default / weak secrets', () => {
  it('boots in production when every secret has a strong override', () => {
    expect(() => validateEnv({ NODE_ENV: 'production', ...strongSecrets })).not.toThrow();
  });

  it('refuses to boot in production when ANY secret is left at its dev default', () => {
    for (const [key, devDefault] of Object.entries(DEV_DEFAULTS)) {
      expect(
        () => validateEnv({ NODE_ENV: 'production', ...strongSecrets, [key]: devDefault }),
        `${key} left at its dev default must be rejected in production`,
      ).toThrow(key);
    }
  });

  it('refuses to boot in production with a too-short custom secret', () => {
    // 23 chars: passes the base .min(16) but is below the production floor of 32.
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        ...strongSecrets,
        JWT_ACCESS_SECRET: 'short-but-over-16-chars',
      }),
    ).toThrow('JWT_ACCESS_SECRET');
  });

  it('allows the dev defaults in development and test (local boot)', () => {
    expect(() => validateEnv({ NODE_ENV: 'development' })).not.toThrow();
    expect(() => validateEnv({ NODE_ENV: 'test' })).not.toThrow();
  });
});
