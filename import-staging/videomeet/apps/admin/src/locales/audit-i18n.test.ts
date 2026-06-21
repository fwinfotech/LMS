import { describe, expect, it } from 'vitest';
import { en } from './en';
import { hi } from './hi';

/**
 * T065 — i18n key-set parity (SC-015/FR-033): every viewer-facing audit string
 * exists in BOTH en and hi with no missing key. No literal copy in the components.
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

describe('admin i18n parity (T065)', () => {
  it('en and hi have an identical key set', () => {
    const enKeys = flatKeys(en as unknown as Dict).sort();
    const hiKeys = flatKeys(hi as unknown as Dict).sort();
    expect(hiKeys).toEqual(enKeys);
  });

  it('every audit.* key is present in both locales', () => {
    const enAudit = flatKeys((en as unknown as Dict)['audit'] as Dict).sort();
    const hiAudit = flatKeys((hi as unknown as Dict)['audit'] as Dict).sort();
    expect(hiAudit).toEqual(enAudit);
    // the new feature-009 surfaces are present
    expect(enAudit).toContain('verify.tampered');
    expect(enAudit).toContain('timeline.title');
    expect(enAudit).toContain('pack.export');
    expect(enAudit).toContain('redacted.notice');
  });
});
