import { describe, expect, it } from 'vitest';

import { type Candidate, distinctValuesRule } from './conflict';

const cand = (value: unknown, author: string): Candidate<unknown> => ({
  value,
  author,
  device: 'd',
  at: '2026-06-15T00:00:00.000Z',
  clientId: author,
});

describe('distinctValuesRule', () => {
  it('flags a conflict when candidates disagree', () => {
    expect(distinctValuesRule([cand('done', 'a'), cand('blocked', 'b')])).toBe(true);
  });

  it('does not flag when candidates agree', () => {
    expect(distinctValuesRule([cand('done', 'a'), cand('done', 'b')])).toBe(false);
    expect(distinctValuesRule([cand('done', 'a')])).toBe(false);
  });
});
