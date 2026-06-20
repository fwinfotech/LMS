import { describe, expect, it } from 'vitest';

import { parse } from './parser';
import { plan } from './planner';

const ctx = { me: 'u1', now: '2026-06-15T00:00:00.000Z' };

describe('plan', () => {
  it('builds a parameterized node query with filter/sort/limit', () => {
    const p = plan(parse('tasks(filter: {status: "open"}) sort: due desc limit: 10'), 'WS', ctx);
    expect(p.kind).toBe('nodes');
    expect(p.params).toEqual(['WS', 'Task', 'status', 'open', 'due', 10]);
    expect(p.sql).toContain('workspace_id = $1');
    expect(p.sql).toContain('type = $2');
    expect(p.sql).toContain('properties->>$3 = $4');
    expect(p.sql).toContain('ORDER BY properties->>$5 DESC');
    expect(p.sql).toContain('LIMIT $6');
  });

  it('resolves me() and now() from context', () => {
    const p = plan(parse('tasks(filter: {assignee: me(), due: {lte: now()}})'), 'WS', ctx);
    expect(p.params).toContain('u1');
    expect(p.params).toContain('2026-06-15T00:00:00.000Z');
  });

  it('casts numeric property comparisons', () => {
    const p = plan(parse('tasks(filter: {estimate: {gte: 5}})'), 'WS', ctx);
    expect(p.sql).toContain('(properties->>$3)::numeric >= $4');
  });

  it('keeps injected SQL as a bound parameter (never interpolated)', () => {
    const evil = `'; DROP TABLE nodes; --`;
    const p = plan(parse(`tasks(filter: {title: "${evil}"})`), 'WS', ctx);
    expect(p.params).toContain(evil);
    expect(p.sql).not.toContain('DROP TABLE');
  });

  // 044 regression (FR-016): the substring `contains`→ILIKE planner path (planner.ts:60-63) must keep
  // working alongside the new indexed search service. A title `contains` filter still plans an ILIKE
  // with a bound `%...%` parameter and never interpolates the term.
  it('plans contains as a parameterized ILIKE %term% (unbroken by search)', () => {
    const p = plan(parse('tasks(filter: {title: {contains: "road"}})'), 'WS', ctx);
    expect(p.kind).toBe('nodes');
    expect(p.sql).toContain('ILIKE');
    expect(p.sql).toContain("properties->>$3 ILIKE $4");
    expect(p.params).toContain('%road%');
    // the term is bound, never spliced into the SQL text.
    expect(p.sql).not.toContain('road');
  });

  it('plans a grouped count aggregate', () => {
    const p = plan(parse('tasks() aggregate: count by status'), 'WS', ctx);
    expect(p.kind).toBe('aggregate');
    expect(p.sql).toContain('count(*)::int AS count');
    expect(p.sql).toContain('GROUP BY');
  });
});
