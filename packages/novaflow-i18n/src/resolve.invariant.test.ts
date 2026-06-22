import { describe, expect, it } from 'vitest';

import { MESSAGE_KEYS } from './catalog';
import { en } from './locales/en';
import { DEFAULT_LOCALE, messagesFor, resolveLocale, resolveMessage, SUPPORTED_LOCALES } from './resolve';

/**
 * INVARIANT i18n key-fallback (FR-022/SC-007): a missing catalog entry NEVER yields a raw key or a
 * blank — it falls back to the default-locale (`en`) string. This holds for every supported locale
 * and every registered key.
 */
describe('INVARIANT i18n key-fallback', () => {
  it('every key in every locale resolves to a non-empty, non-raw-key string', () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of MESSAGE_KEYS) {
        const value = resolveMessage(locale, key);
        expect(value, `${locale}:${key}`).toBeTruthy();
        // never the raw key itself
        expect(value, `${locale}:${key}`).not.toBe(key);
      }
    }
  });

  it('a key missing from a partial locale falls back to the default-locale string', () => {
    // 'empty.timeline.title' is intentionally absent from es; it must fall back to en.
    expect(resolveMessage('es', 'empty.timeline.title')).toBe(en['empty.timeline.title']);
  });

  it('messagesFor fills every key from the default locale', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const msgs = messagesFor(locale);
      for (const key of MESSAGE_KEYS) {
        expect(msgs[key], `${locale}:${key}`).toBeTruthy();
      }
    }
  });

  it('resolveLocale falls back to default for unknown/empty input', () => {
    expect(resolveLocale('xx')).toBe(DEFAULT_LOCALE);
    expect(resolveLocale(null)).toBe(DEFAULT_LOCALE);
    expect(resolveLocale('es-MX')).toBe('es');
    expect(resolveLocale('en')).toBe('en');
  });

  it('placeholders interpolate and unknown placeholders survive verbatim', () => {
    expect(resolveMessage('en', 'dnd.over', { target: 'Done' })).toContain('Done');
    expect(resolveMessage('en', 'dnd.over')).toContain('{target}');
  });
});
