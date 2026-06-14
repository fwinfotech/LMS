import { describe, expect, it } from 'vitest';
import { en } from './en';
import { hi } from './hi';

/**
 * T069 — SC-012: every analytics.* viewer-facing string exists in BOTH en and hi with no missing
 * key (the attendance-i18n parity precedent). No literal copy in the components.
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

describe('admin analytics i18n parity (T069)', () => {
  it('every analytics.* key is present in both locales', () => {
    const enKeys = flatKeys((en as unknown as Dict)['analytics'] as Dict).sort();
    const hiKeys = flatKeys((hi as unknown as Dict)['analytics'] as Dict).sort();
    expect(hiKeys).toEqual(enKeys);
    expect(enKeys).toContain('usage.title');
    expect(enKeys).toContain('suppressed');
    expect(enKeys).toContain('metric.meetingHeld');
    expect(enKeys).toContain('range.last30');
  });

  it('the analytics nav keys exist in both locales', () => {
    const enNav = flatKeys((en as unknown as Dict)['nav'] as Dict);
    const hiNav = flatKeys((hi as unknown as Dict)['nav'] as Dict);
    for (const key of [
      'analyticsUsage',
      'analyticsPractitioner',
      'analyticsRevenue',
      'analyticsVertical',
      'analyticsCompliance',
    ]) {
      expect(enNav).toContain(key);
      expect(hiNav).toContain(key);
    }
  });
});
