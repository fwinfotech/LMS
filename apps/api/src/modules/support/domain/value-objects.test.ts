import { ValidationFailedError } from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import {
  assertFeedbackKind,
  assertTicketCategory,
  isFeedbackKind,
  isTicketCategory,
  PRIMARY_LOCALE,
  resolveLocale,
  selectTranslation,
} from './value-objects';

describe('TicketCategory / FeedbackKind guards', () => {
  it('accepts known ticket categories and rejects unknown', () => {
    expect(isTicketCategory('billing')).toBe(true);
    expect(assertTicketCategory('technical')).toBe('technical');
    expect(isTicketCategory('refund')).toBe(false);
    expect(() => assertTicketCategory('refund')).toThrow(ValidationFailedError);
  });

  it('accepts known feedback kinds and rejects unknown', () => {
    expect(isFeedbackKind('praise')).toBe(true);
    expect(assertFeedbackKind('complaint')).toBe('complaint');
    expect(() => assertFeedbackKind('rage')).toThrow(ValidationFailedError);
  });
});

describe('Locale resolution + translation fallback', () => {
  it('resolves supported locales and falls back to en for unknown/absent', () => {
    expect(resolveLocale('hi')).toBe('hi');
    expect(resolveLocale('en')).toBe('en');
    expect(resolveLocale('fr')).toBe(PRIMARY_LOCALE);
    expect(resolveLocale(undefined)).toBe(PRIMARY_LOCALE);
    expect(resolveLocale(null)).toBe(PRIMARY_LOCALE);
  });

  it('accepts a BCP-47 region tag by primary subtag', () => {
    expect(resolveLocale('hi-IN')).toBe('hi');
    expect(resolveLocale('en-US')).toBe('en');
  });

  it('selectTranslation returns the requested locale when present', () => {
    const map = new Map([
      ['en', { title: 'English' }],
      ['hi', { title: 'Hindi' }],
    ]);
    expect(selectTranslation(map, 'hi')).toEqual({ title: 'Hindi' });
  });

  it('selectTranslation falls back to en when the requested locale is absent', () => {
    const map = new Map([['en', { title: 'English' }]]);
    expect(selectTranslation(map, 'hi')).toEqual({ title: 'English' });
  });

  it('selectTranslation returns null when neither requested nor en exists', () => {
    const map = new Map([['hi', { title: 'Hindi' }]]);
    expect(selectTranslation(map, 'hi')?.title).toBe('Hindi');
    const onlyFr = new Map([['fr', { title: 'French' }]]);
    expect(selectTranslation(onlyFr, 'hi')).toBeNull();
  });
});
