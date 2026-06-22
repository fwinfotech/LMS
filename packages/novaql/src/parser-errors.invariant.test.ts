import { ParseError } from '@repo/novaflow-shared-kernel';
import { describe, expect, it } from 'vitest';

import { parse } from './parser';

/**
 * NEVER-500 (PRD §6.1 acceptance): a malformed query always produces a ParseError with a
 * precise line/column and HTTP 422 — never an unhandled exception that would surface as a 500.
 */
describe('NEVER-500: malformed queries yield precise ParseError, not crashes', () => {
  const malformed = [
    '',
    '   ',
    'tasks(',
    'tasks(filter: {status})',
    'tasks(filter: {status: })',
    'tasks(filter: {status: "open}',
    'tasks() sort:',
    'tasks() sort: status asc desc extra',
    'tasks() limit: abc',
    'tasks() limit: -3',
    'tasks() bogusclause: 1',
    'tasks() aggregate: median',
    'tasks() aggregate: sum',
    'tasks() ->',
    'tasks() ->depends_on',
    'tasks(filter: {f: {frobnicate: 1}})',
    '@#$%',
    'tasks(filter: {f: me(})',
    '123abc',
    'tasks() render: kanban(columns:)',
    // 046: malformed multi-hop syntax → ParseError with line/col, never a crash.
    'goals ->part_of<- tasks',
    'goals <-part_of-> tasks',
    'goals ->part_of-> depth(2)',
    'goals ->part_of*-> depth(0)',
    'goals ->part_of*-> depth(abc)',
    'goals <-',
    'goals ->*->',
  ];

  it('every malformed query throws a ParseError with line/column and status 422', () => {
    for (const input of malformed) {
      let thrown: unknown;
      try {
        parse(input);
      } catch (err) {
        thrown = err;
      }
      expect(thrown, `expected "${input}" to throw`).toBeInstanceOf(ParseError);
      const pe = thrown as ParseError;
      expect(pe.httpStatus, `status for "${input}"`).toBe(422);
      expect(typeof pe.line, `line for "${input}"`).toBe('number');
      expect(typeof pe.column, `column for "${input}"`).toBe('number');
      expect(pe.line).toBeGreaterThanOrEqual(1);
      expect(pe.column).toBeGreaterThanOrEqual(1);
    }
  });

  it('valid queries do not throw', () => {
    expect(() => parse('tasks(filter: {status: "open"}) sort: due desc limit: 5')).not.toThrow();
  });
});
