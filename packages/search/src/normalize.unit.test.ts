import { describe, expect, it } from 'vitest';

import { MAX_TERM_LENGTH, type NormalizedTerm, normalizeTerm } from './normalize';
import { SEARCH_ERROR_CODES, SearchTermTooLongError } from './port';

/** Narrow to the `ok` variant for assertions on `words`. */
function words(n: NormalizedTerm): readonly string[] {
  expect(n.kind).toBe('ok');
  return (n as Extract<NormalizedTerm, { kind: 'ok' }>).words;
}

describe('normalizeTerm', () => {
  it('returns the empty signal for an empty or whitespace-only term (FR-013)', () => {
    expect(normalizeTerm('')).toEqual({ kind: 'empty' });
    expect(normalizeTerm('   ')).toEqual({ kind: 'empty' });
    expect(normalizeTerm('\t\n  ')).toEqual({ kind: 'empty' });
  });

  it('trims and collapses internal whitespace runs', () => {
    const r = normalizeTerm('  quarterly   roadmap  ');
    expect(r).toEqual({ kind: 'ok', key: 'quarterly roadmap', words: ['quarterly', 'roadmap'] });
  });

  it('throws the typed SEARCH_TERM_TOO_LONG error for an oversized term, NOT a raw exception (FR-014)', () => {
    const tooLong = 'x'.repeat(MAX_TERM_LENGTH + 1);
    expect(() => normalizeTerm(tooLong)).toThrow(SearchTermTooLongError);
    try {
      normalizeTerm(tooLong);
      expect.unreachable('expected SearchTermTooLongError');
    } catch (err) {
      expect(err).toBeInstanceOf(SearchTermTooLongError);
      const e = err as SearchTermTooLongError;
      expect(e.searchCode).toBe(SEARCH_ERROR_CODES.SEARCH_TERM_TOO_LONG);
      expect(e.code).toBe('VALIDATION_FAILED');
      expect(e.httpStatus).toBe(422);
      expect(e.details).toMatchObject({ searchCode: 'SEARCH_TERM_TOO_LONG', maxLength: MAX_TERM_LENGTH });
    }
  });

  it('accepts a term exactly at the maximum length (boundary)', () => {
    const atMax = 'a'.repeat(MAX_TERM_LENGTH);
    const r = normalizeTerm(atMax);
    expect(r.kind).toBe('ok');
  });

  it('treats FTS-special / operator characters as literal, never as operators (FR-010)', () => {
    // `&`, `|`, `:`, quotes, parens etc. are stripped from the literal word list — they can never act
    // as tsquery operators or inject. The remaining words are the plain literal text.
    expect(words(normalizeTerm('a & b'))).toEqual(['a', 'b']);
    expect(words(normalizeTerm('foo | bar'))).toEqual(['foo', 'bar']);
    expect(words(normalizeTerm('status:done'))).toEqual(['statusdone']);
    expect(words(normalizeTerm(`"quoted"`))).toEqual(['quoted']);
    expect(words(normalizeTerm('(grouped)'))).toEqual(['grouped']);
    expect(words(normalizeTerm('prefix*'))).toEqual(['prefix']);
  });

  it('returns the empty signal when the term is nothing but special characters (FR-010/013)', () => {
    expect(normalizeTerm('& | : ( )').kind).toBe('empty');
    expect(normalizeTerm('***').kind).toBe('empty');
  });

  it('folds case- and accent-equivalent inputs to the same key (FR-011, SC-006)', () => {
    const a = normalizeTerm('Roadmap');
    const b = normalizeTerm('roadmap');
    const c = normalizeTerm('ROADMAP');
    expect(a).toEqual(b);
    expect(b).toEqual(c);

    // accent folding: "rôadmap" / "résumé" fold to their ASCII equivalents.
    expect(normalizeTerm('rôadmap')).toEqual(normalizeTerm('roadmap'));
    expect(normalizeTerm('Résumé')).toEqual(normalizeTerm('resume'));
  });
});
