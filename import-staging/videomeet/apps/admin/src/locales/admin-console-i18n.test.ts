import { describe, expect, it } from 'vitest';
import { en } from './en';
import { hi } from './hi';

/**
 * T064 — SC-015/FR-032: every admin-console (feature 014) viewer-facing string exists in
 * BOTH en and hi with no missing/dangling key (the attendance/audit i18n-parity precedent).
 * Also pins the server-emitted compliance explanationKeys + the new error codes so the
 * checklist + typed errors always resolve. The non-color-cue + labeling a11y assertions live
 * in the per-page component tests (status rendered as TEXT, not color alone).
 */

type Dict = Record<string, unknown>;

function flatKeys(obj: Dict, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([key, value]) => {
    const path = prefix === '' ? key : `${prefix}.${key}`;
    return value !== null && typeof value === 'object'
      ? flatKeys(value as Dict, path)
      : [path];
  });
}

const NAMESPACES = [
  'meetingDefaults',
  'retention',
  'legalHolds',
  'diagnostics',
  'compliance',
  'dashboard',
  'billing',
  'branding',
] as const;

describe('admin-console i18n parity (T064)', () => {
  for (const ns of NAMESPACES) {
    it(`every ${ns}.* key is present in both locales`, () => {
      const enNs = flatKeys((en as unknown as Dict)[ns] as Dict).sort();
      const hiNs = flatKeys((hi as unknown as Dict)[ns] as Dict).sort();
      expect(enNs.length).toBeGreaterThan(0);
      expect(hiNs).toEqual(enNs);
    });
  }

  it('the new nav labels exist in both locales', () => {
    const enNav = (en as unknown as Dict)['nav'] as Dict;
    const hiNav = (hi as unknown as Dict)['nav'] as Dict;
    for (const key of [
      'meetingDefaults',
      'retention',
      'legalHolds',
      'diagnostics',
      'compliance',
      'billing',
      'branding',
    ]) {
      expect(typeof enNav[key]).toBe('string');
      expect(typeof hiNav[key]).toBe('string');
    }
  });

  it('the new error codes resolve in both locales', () => {
    const enErr = (en as unknown as Dict)['errors'] as Dict;
    const hiErr = (hi as unknown as Dict)['errors'] as Dict;
    for (const code of ['RETENTION_OUT_OF_BOUNDS', 'LEGAL_HOLD_CONFLICT']) {
      expect(typeof enErr[code]).toBe('string');
      expect(typeof hiErr[code]).toBe('string');
    }
  });

  it('every server-emitted compliance explanationKey resolves in both locales', () => {
    // Mirrors apps/api/src/admin/compliance-compute.ts CHECK_META (ok + gap per check).
    const checks = ['retention', 'consent', 'mfa', 'audit', 'waitingroom', 'legalhold'];
    const enC = (en as unknown as Dict)['compliance'] as Dict;
    const hiC = (hi as unknown as Dict)['compliance'] as Dict;
    for (const check of checks) {
      const enCheck = enC[check] as Dict;
      const hiCheck = hiC[check] as Dict;
      expect(typeof enCheck['ok']).toBe('string');
      expect(typeof enCheck['gap']).toBe('string');
      expect(typeof hiCheck['ok']).toBe('string');
      expect(typeof hiCheck['gap']).toBe('string');
    }
  });
});
