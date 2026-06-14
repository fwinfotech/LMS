import { describe, expect, it } from 'vitest';

import { resolveLocale } from './resolve';

describe('resolveLocale (FR-003/FR-005)', () => {
  it('prefers explicit, then profile, then accept-language', () => {
    expect(resolveLocale({ explicit: 'hi', profile: 'en', acceptLanguage: 'en' })).toBe('hi');
    expect(resolveLocale({ profile: 'hi', acceptLanguage: 'en' })).toBe('hi');
    expect(resolveLocale({ acceptLanguage: 'hi-IN,hi;q=0.9,en;q=0.8' })).toBe('hi');
  });

  it('falls back to English default when nothing supported is indicated', () => {
    expect(resolveLocale({})).toBe('en');
    expect(resolveLocale({ explicit: 'fr', acceptLanguage: 'fr-FR' })).toBe('en');
  });

  it('matches on base language (en-IN -> en)', () => {
    expect(resolveLocale({ explicit: 'en-IN' })).toBe('en');
  });
});
