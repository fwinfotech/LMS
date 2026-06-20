import { describe, expect, it } from 'vitest';

import { analyzerLocaleFor, tsConfigFor } from './analyzer';

describe('047 analyzerLocaleFor — per-language analysis (FR-006, Clarification 1)', () => {
  const dedicated = ['en', 'hi'];

  it('English and Hindi get dedicated analysis at launch', () => {
    expect(analyzerLocaleFor('en', dedicated)).toBe('en');
    expect(analyzerLocaleFor('EN', dedicated)).toBe('en'); // case-insensitive
    expect(analyzerLocaleFor('hi', dedicated)).toBe('hi');
  });

  it('every other locale falls back to the neutral analyzer', () => {
    expect(analyzerLocaleFor('fr', dedicated)).toBe('neutral');
    expect(analyzerLocaleFor('ta', dedicated)).toBe('neutral');
    expect(analyzerLocaleFor('', dedicated)).toBe('neutral');
    expect(analyzerLocaleFor(undefined, dedicated)).toBe('neutral');
  });

  it('the dedicated set is config-driven — a regional language can be enabled without code change', () => {
    expect(analyzerLocaleFor('ta', ['en', 'hi', 'ta'])).toBe('ta');
  });

  it('maps analyzer locales to Postgres ts configs — only English stems', () => {
    expect(tsConfigFor('en')).toBe('english');
    expect(tsConfigFor('hi')).toBe('simple');
    expect(tsConfigFor('neutral')).toBe('simple');
  });
});
