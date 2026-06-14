import { ParseError } from '@novaflow/shared-kernel';
import { describe, expect, it } from 'vitest';

import { tokenize } from './lexer';

describe('tokenize', () => {
  it('tokenizes a query with positions', () => {
    const tokens = tokenize('tasks(filter: {n: 3})');
    expect(tokens.map((t) => t.type)).toEqual([
      'IDENT',
      'LPAREN',
      'IDENT',
      'COLON',
      'LBRACE',
      'IDENT',
      'COLON',
      'NUMBER',
      'RBRACE',
      'RPAREN',
      'EOF',
    ]);
    expect(tokens[0]).toMatchObject({ value: 'tasks', line: 1, column: 1 });
  });

  it('lexes the arrow operator', () => {
    expect(tokenize('->x->')[0]).toMatchObject({ type: 'ARROW', value: '->' });
  });

  it('tracks line/column across newlines and reports unexpected chars', () => {
    try {
      tokenize('tasks\n  @');
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(ParseError);
      expect((err as ParseError).line).toBe(2);
      expect((err as ParseError).column).toBe(3);
    }
  });

  it('throws ParseError on an unterminated string', () => {
    expect(() => tokenize('tasks(filter: {t: "open')).toThrow(ParseError);
  });
});
