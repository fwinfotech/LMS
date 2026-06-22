import { ParseError } from '@repo/novaflow-shared-kernel';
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

  // 046 T008: multi-hop tokens — reverse arrow `<-`, recursion `*`.
  it('lexes the reverse-arrow operator', () => {
    expect(tokenize('<-x<-')[0]).toMatchObject({ type: 'RARROW', value: '<-' });
  });

  it('lexes the recursion marker', () => {
    const tokens = tokenize('->part_of*->');
    expect(tokens.map((t) => t.type)).toEqual(['ARROW', 'IDENT', 'STAR', 'ARROW', 'EOF']);
  });

  it('distinguishes forward and reverse arrows in one stream', () => {
    const tokens = tokenize('goals ->part_of*-> tasks <-assigned_to<- people');
    expect(tokens.filter((t) => t.type === 'ARROW').length).toBe(2);
    expect(tokens.filter((t) => t.type === 'RARROW').length).toBe(2);
    expect(tokens.filter((t) => t.type === 'STAR').length).toBe(1);
  });

  it('still lexes a bare negative number (not a reverse arrow)', () => {
    const tokens = tokenize('tasks(filter: {n: -3})');
    expect(tokens.some((t) => t.type === 'NUMBER' && t.value === '-3')).toBe(true);
  });

  it('tracks line/column for the reverse arrow', () => {
    expect(tokenize('a\n<-')[1]).toMatchObject({ type: 'RARROW', line: 2, column: 1 });
  });
});
