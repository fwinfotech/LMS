import { describe, expect, it } from 'vitest';

import { directionFor } from './direction';
import { formatDate, formatNumber, formatRelativeTime } from './format';

/** UNIT formatting (FR-021): dates/numbers/relative times reformat per locale. */
describe('UNIT i18n formatting', () => {
  it('formats numbers per locale convention', () => {
    expect(formatNumber('en', 1234.5)).toBe('1,234.5');
    expect(formatNumber('es', 1234.5)).toBe('1234,5');
  });

  it('formats dates per locale', () => {
    const d = new Date(Date.UTC(2026, 0, 15, 12, 0, 0));
    const enStr = formatDate('en', d, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
    const esStr = formatDate('es', d, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
    expect(enStr).toContain('January');
    expect(esStr).toContain('enero');
    expect(enStr).not.toBe(esStr);
  });

  it('formats relative times per locale', () => {
    const day = 1000 * 60 * 60 * 24;
    expect(formatRelativeTime('en', 3 * day)).toContain('days');
    expect(formatRelativeTime('es', 3 * day)).toContain('días');
    expect(formatRelativeTime('en', -1 * day)).toBe('yesterday');
  });

  it('resolves text direction (structural RTL)', () => {
    expect(directionFor('en')).toBe('ltr');
    expect(directionFor('es')).toBe('ltr');
    expect(directionFor('ar')).toBe('rtl');
    expect(directionFor('he-IL')).toBe('rtl');
  });
});
