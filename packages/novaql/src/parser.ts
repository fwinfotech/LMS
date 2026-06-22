import { ParseError } from '@repo/novaflow-shared-kernel';

import type { Aggregate, Literal, Operator, Predicate, Query, RenderClause, SortClause, Traversal } from './ast';
import { tokenize } from './lexer';
import type { Token, TokenType } from './token';

/**
 * NovaQL grammar (recursive descent, PRD §6.1):
 *
 *   query     := IDENT ['(' ['filter' ':' object] ')'] clause*
 *   clause    := traversal | 'sort' ':' IDENT [asc|desc] | 'limit' ':' NUMBER
 *              | 'aggregate' ':' (count | sum IDENT) ['by' IDENT]
 *              | 'render' ':' IDENT '(' [opt (',' opt)*] ')'
 *   traversal := '->' IDENT '->' [IDENT]
 *   object    := '{' [pair (',' pair)*] '}'
 *   pair      := IDENT ':' (value | '{' OP ':' value '}' | array)
 *   value     := STRING | NUMBER | true | false | null | ('me'|'now') '(' ')'
 *
 * Every failure is a ParseError carrying 1-based line/column — never an unhandled throw.
 */

const TYPE_ALIASES: Record<string, string> = {
  tasks: 'Task',
  task: 'Task',
  epics: 'Epic',
  epic: 'Epic',
  docs: 'Doc',
  doc: 'Doc',
  goals: 'Goal',
  goal: 'Goal',
  people: 'Person',
  person: 'Person',
  teams: 'Team',
  team: 'Team',
  views: 'View',
  view: 'View',
  sprints: 'Sprint',
  sprint: 'Sprint',
  externalobjects: 'ExternalObject',
};

const OPERATORS: Record<string, Operator> = {
  eq: 'eq',
  ne: 'ne',
  gt: 'gt',
  gte: 'gte',
  lt: 'lt',
  lte: 'lte',
  in: 'in',
  contains: 'contains',
};

const CLAUSE_KEYWORDS = new Set(['sort', 'limit', 'aggregate', 'render']);

const resolveType = (raw: string): string => TYPE_ALIASES[raw.toLowerCase()] ?? raw;

class Parser {
  private pos = 0;

  constructor(private readonly tokens: Token[]) {}

  private peek(): Token {
    return this.tokens[this.pos]!;
  }

  private next(): Token {
    return this.tokens[this.pos++]!;
  }

  private describe(t: Token): string {
    return t.type === 'EOF' ? 'end of input' : `'${t.value}'`;
  }

  private expect(type: TokenType): Token {
    const t = this.peek();
    if (t.type !== type) {
      throw new ParseError(`Expected ${type} but found ${this.describe(t)}`, t.line, t.column);
    }
    return this.next();
  }

  private isKeyword(value: string): boolean {
    const t = this.peek();
    return t.type === 'IDENT' && t.value.toLowerCase() === value;
  }

  parse(): Query {
    const source = this.expect('IDENT');
    const query: Query = { type: resolveType(source.value), filters: [], traversals: [] };

    if (this.peek().type === 'LPAREN') {
      this.next();
      if (this.peek().type !== 'RPAREN') {
        const kw = this.expect('IDENT');
        if (kw.value.toLowerCase() !== 'filter') {
          throw new ParseError(`Expected 'filter' but found '${kw.value}'`, kw.line, kw.column);
        }
        this.expect('COLON');
        query.filters = this.parseFilterObject();
      }
      this.expect('RPAREN');
    }

    while (this.peek().type !== 'EOF') {
      const t = this.peek();
      if (t.type === 'ARROW' || t.type === 'RARROW') {
        query.traversals.push(this.parseTraversal());
        continue;
      }
      if (t.type === 'IDENT') {
        const kw = t.value.toLowerCase();
        if (kw === 'sort') query.sort = this.parseSort();
        else if (kw === 'limit') query.limit = this.parseLimit();
        else if (kw === 'aggregate') query.aggregate = this.parseAggregate();
        else if (kw === 'render') query.render = this.parseRender();
        else throw new ParseError(`Unknown clause '${t.value}'`, t.line, t.column);
        continue;
      }
      throw new ParseError(`Unexpected ${this.describe(t)}`, t.line, t.column);
    }
    return query;
  }

  private parseFilterObject(): Predicate[] {
    this.expect('LBRACE');
    const preds: Predicate[] = [];
    if (this.peek().type !== 'RBRACE') {
      preds.push(this.parsePair());
      while (this.peek().type === 'COMMA') {
        this.next();
        if (this.peek().type === 'RBRACE') break;
        preds.push(this.parsePair());
      }
    }
    this.expect('RBRACE');
    return preds;
  }

  private parsePair(): Predicate {
    const field = this.expect('IDENT').value;
    this.expect('COLON');
    const t = this.peek();

    if (t.type === 'LBRACE') {
      this.next();
      const opTok = this.expect('IDENT');
      const op = OPERATORS[opTok.value.toLowerCase()];
      if (!op) throw new ParseError(`Unknown operator '${opTok.value}'`, opTok.line, opTok.column);
      this.expect('COLON');
      const value = op === 'in' ? this.parseArray() : this.parseValue();
      this.expect('RBRACE');
      return { field, op, value };
    }
    if (t.type === 'LBRACKET') {
      return { field, op: 'in', value: this.parseArray() };
    }
    return { field, op: 'eq', value: this.parseValue() };
  }

  private parseArray(): Literal[] {
    this.expect('LBRACKET');
    const items: Literal[] = [];
    if (this.peek().type !== 'RBRACKET') {
      items.push(this.parseValue());
      while (this.peek().type === 'COMMA') {
        this.next();
        items.push(this.parseValue());
      }
    }
    this.expect('RBRACKET');
    return items;
  }

  private parseValue(): Literal {
    const t = this.peek();
    if (t.type === 'STRING') {
      this.next();
      return { kind: 'string', value: t.value };
    }
    if (t.type === 'NUMBER') {
      this.next();
      const value = Number(t.value);
      if (Number.isNaN(value)) throw new ParseError(`Invalid number '${t.value}'`, t.line, t.column);
      return { kind: 'number', value };
    }
    if (t.type === 'IDENT') {
      const v = t.value.toLowerCase();
      if (v === 'true' || v === 'false') {
        this.next();
        return { kind: 'boolean', value: v === 'true' };
      }
      if (v === 'null') {
        this.next();
        return { kind: 'null' };
      }
      if (v === 'me' || v === 'now') {
        this.next();
        this.expect('LPAREN');
        this.expect('RPAREN');
        return { kind: 'call', name: v };
      }
      throw new ParseError(`Unexpected identifier '${t.value}' (expected a value)`, t.line, t.column);
    }
    throw new ParseError(`Expected a value but found ${this.describe(t)}`, t.line, t.column);
  }

  private parseTraversal(): Traversal {
    // Opening arrow chooses direction: `->` forward (out), `<-` reverse (in). 046: FR-002.
    const open = this.next(); // ARROW | RARROW (guarded by caller)
    const direction: 'out' | 'in' = open.type === 'RARROW' ? 'in' : 'out';

    const edgeType = this.expect('IDENT').value;

    // Optional recursion marker `*` right after the edge type (046: FR-001).
    let recursive = false;
    if (this.peek().type === 'STAR') {
      this.next();
      recursive = true;
    }

    // Closing arrow MUST match the opening direction so a query states direction unambiguously.
    const closeType = direction === 'in' ? 'RARROW' : 'ARROW';
    const close = this.peek();
    if (close.type !== closeType) {
      throw new ParseError(
        `Expected ${closeType === 'RARROW' ? "'<-'" : "'->'"} to close the ${direction === 'in' ? 'reverse' : 'forward'} traversal but found ${this.describe(close)}`,
        close.line,
        close.column,
      );
    }
    this.next();

    const traversal: Traversal = { edgeType, direction, recursive };

    // Optional target-type filter.
    const t = this.peek();
    if (t.type === 'IDENT' && t.value.toLowerCase() !== 'depth' && !CLAUSE_KEYWORDS.has(t.value.toLowerCase())) {
      this.next();
      traversal.targetType = resolveType(t.value);
    }

    // Optional `depth(n)` bound (046: FR-003). Only meaningful on a recursive traversal; a depth on a
    // single-hop traversal is a validation error (it would silently do nothing).
    if (this.isKeyword('depth')) {
      const kw = this.next();
      this.expect('LPAREN');
      const numTok = this.expect('NUMBER');
      const n = Number(numTok.value);
      if (!Number.isInteger(n) || n < 1) {
        throw new ParseError('depth must be a positive integer', numTok.line, numTok.column);
      }
      this.expect('RPAREN');
      if (!recursive) {
        throw new ParseError('depth(n) is only valid on a recursive traversal (use `*`)', kw.line, kw.column);
      }
      traversal.depth = n;
    }

    return traversal;
  }

  private parseSort(): SortClause {
    this.next();
    this.expect('COLON');
    const field = this.expect('IDENT').value;
    let direction: 'asc' | 'desc' = 'asc';
    const t = this.peek();
    if (t.type === 'IDENT' && (t.value.toLowerCase() === 'asc' || t.value.toLowerCase() === 'desc')) {
      this.next();
      direction = t.value.toLowerCase() as 'asc' | 'desc';
    }
    return { field, direction };
  }

  private parseLimit(): number {
    this.next();
    this.expect('COLON');
    const t = this.expect('NUMBER');
    const n = Number(t.value);
    if (!Number.isInteger(n) || n < 0) {
      throw new ParseError('limit must be a non-negative integer', t.line, t.column);
    }
    return n;
  }

  private parseAggregate(): Aggregate {
    this.next();
    this.expect('COLON');
    const fnTok = this.expect('IDENT');
    const fn = fnTok.value.toLowerCase();
    if (fn !== 'count' && fn !== 'sum') {
      throw new ParseError(`Unknown aggregate '${fnTok.value}' (count|sum)`, fnTok.line, fnTok.column);
    }
    const agg: Aggregate = { fn };
    if (fn === 'sum') agg.field = this.expect('IDENT').value;
    if (this.isKeyword('by')) {
      this.next();
      agg.by = this.expect('IDENT').value;
    }
    return agg;
  }

  private parseRender(): RenderClause {
    this.next();
    this.expect('COLON');
    const renderer = this.expect('IDENT').value;
    const options: Record<string, string> = {};
    if (this.peek().type === 'LPAREN') {
      this.next();
      const readOpt = (): void => {
        const key = this.expect('IDENT').value;
        this.expect('COLON');
        const t = this.peek();
        if (t.type !== 'STRING' && t.type !== 'IDENT' && t.type !== 'NUMBER') {
          throw new ParseError(`Expected a render option value but found ${this.describe(t)}`, t.line, t.column);
        }
        this.next();
        options[key] = t.value;
      };
      if (this.peek().type !== 'RPAREN') {
        readOpt();
        while (this.peek().type === 'COMMA') {
          this.next();
          readOpt();
        }
      }
      this.expect('RPAREN');
    }
    return { renderer, options };
  }
}

export function parse(input: string): Query {
  return new Parser(tokenize(input)).parse();
}
