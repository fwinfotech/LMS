import { describe, expect, it } from 'vitest';

import { diffArray, diffText } from './diff';

describe('diff', () => {
  it('diffArray reports added and removed items', () => {
    expect(diffArray(['a', 'b'], ['b', 'c'])).toEqual({ added: ['c'], removed: ['a'] });
  });

  it('diffText flags whether the text changed', () => {
    expect(diffText('hi', 'ho').changed).toBe(true);
    expect(diffText('x', 'x')).toEqual({ before: 'x', after: 'x', changed: false });
  });
});
