import { ParseError } from '@repo/novaflow-shared-kernel';

import type { Token, TokenType } from './token';

const SINGLE: Record<string, TokenType> = {
  '(': 'LPAREN',
  ')': 'RPAREN',
  '{': 'LBRACE',
  '}': 'RBRACE',
  '[': 'LBRACKET',
  ']': 'RBRACKET',
  ':': 'COLON',
  ',': 'COMMA',
};

const isIdentStart = (c: string): boolean => /[A-Za-z_]/.test(c);
const isIdentPart = (c: string): boolean => /[A-Za-z0-9_]/.test(c);
const isDigit = (c: string): boolean => c >= '0' && c <= '9';

/** Tokenizer with 1-based line/column tracking; every failure is a ParseError (never a 500). */
export function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let pos = 0;
  let line = 1;
  let column = 1;

  const advance = (): string => {
    const c = input[pos] ?? '';
    pos += 1;
    if (c === '\n') {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
    return c;
  };

  while (pos < input.length) {
    const c = input[pos]!;
    const startLine = line;
    const startCol = column;

    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
      advance();
      continue;
    }

    if (c === '-' && input[pos + 1] === '>') {
      advance();
      advance();
      tokens.push({ type: 'ARROW', value: '->', line: startLine, column: startCol });
      continue;
    }

    // 046: reverse-traversal arrow `<-` (walk incoming edges of the named type).
    if (c === '<' && input[pos + 1] === '-') {
      advance();
      advance();
      tokens.push({ type: 'RARROW', value: '<-', line: startLine, column: startCol });
      continue;
    }

    // 046: recursion marker `*` (follow the edge type transitively to a bounded depth/fixpoint).
    if (c === '*') {
      advance();
      tokens.push({ type: 'STAR', value: '*', line: startLine, column: startCol });
      continue;
    }

    const single = SINGLE[c];
    if (single) {
      advance();
      tokens.push({ type: single, value: c, line: startLine, column: startCol });
      continue;
    }

    if (c === '"' || c === "'") {
      const quote = c;
      advance();
      let value = '';
      while (pos < input.length && input[pos] !== quote) {
        if (input[pos] === '\\') {
          advance();
          const esc = advance();
          value += esc === 'n' ? '\n' : esc === 't' ? '\t' : esc;
        } else {
          value += advance();
        }
      }
      if (pos >= input.length) {
        throw new ParseError('Unterminated string literal', startLine, startCol);
      }
      advance(); // closing quote
      tokens.push({ type: 'STRING', value, line: startLine, column: startCol });
      continue;
    }

    if (isDigit(c) || (c === '-' && isDigit(input[pos + 1] ?? ''))) {
      let value = advance();
      while (pos < input.length && (isDigit(input[pos]!) || input[pos] === '.')) value += advance();
      tokens.push({ type: 'NUMBER', value, line: startLine, column: startCol });
      continue;
    }

    if (isIdentStart(c)) {
      let value = advance();
      while (pos < input.length && isIdentPart(input[pos]!)) value += advance();
      tokens.push({ type: 'IDENT', value, line: startLine, column: startCol });
      continue;
    }

    throw new ParseError(`Unexpected character '${c}'`, startLine, startCol);
  }

  tokens.push({ type: 'EOF', value: '', line, column });
  return tokens;
}
