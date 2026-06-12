import { describe, expect, it } from 'vitest';
import { en } from './en';
import { hi } from './hi';

/**
 * T086 — SC-016: every attendance.* viewer-facing string exists in BOTH en and hi with no
 * missing key (the audit-i18n parity precedent). No literal copy in the components.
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

describe('admin attendance i18n parity (T086)', () => {
  it('every attendance.* key is present in both locales', () => {
    const enAtt = flatKeys((en as unknown as Dict)['attendance'] as Dict).sort();
    const hiAtt = flatKeys((hi as unknown as Dict)['attendance'] as Dict).sort();
    expect(hiAtt).toEqual(enAtt);
    expect(enAtt).toContain('title');
    expect(enAtt).toContain('verdict.PRESENT');
    expect(enAtt).toContain('certificate.status.REVOKED');
    expect(enAtt).toContain('override.submit');
  });
});
