import { describe, expect, it } from 'vitest';

import { TraversalLimitError } from './cost-guard';
import { parse } from './parser';
import { DEFAULT_PAGE_SIZE, plan, planMultiHop } from './planner';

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

  // --- 046 T010: recursive-CTE multi-hop planning ---

  it('emits a recursive CTE for a recursive traversal pinned to the workspace on every hop', () => {
    const p = planMultiHop(parse('goals(filter: {id: "G"}) ->part_of*-> tasks'), 'WS', ctx);
    expect(p.kind).toBe('nodes');
    expect(p.sql).toContain('WITH RECURSIVE');
    // $1 is the workspace id, reused on the seed and the recursive join (isolation across hops).
    expect(p.params[0]).toBe('WS');
    expect(p.sql).toContain('e.workspace_id = $1');
    expect(p.sql).toContain('tn.workspace_id = $1');
    // soft-delete exclusion on edges and target nodes.
    expect(p.sql).toContain('e.deleted IS NULL');
    expect(p.sql).toContain('tn.deleted IS NULL');
    // cycle guard via the visited path.
    expect(p.sql).toContain('w.path');
    expect(p.sql).toMatch(/NOT \(e\.\w+ = ANY\(w\.path\)\)/);
  });

  it('honors reverse direction (in) by matching to_id and advancing from_id', () => {
    const p = planMultiHop(parse('people <-assigned_to<- tasks'), 'WS', ctx);
    // reverse: match on to_id, next = from_id.
    expect(p.sql).toContain('e.to_id =');
    expect(p.sql).toContain('e.from_id');
  });

  it('forward single-hop matches from_id and advances to_id', () => {
    const p = planMultiHop(parse('tasks(filter: {id: "A"}) ->depends_on-> tasks'), 'WS', ctx);
    expect(p.sql).toContain('e.from_id =');
    expect(p.sql).toContain('e.to_id');
    // a non-recursive hop does not emit the recursive walk path guard.
    expect(p.sql).not.toContain('w.path');
  });

  it('binds the depth bound as a parameter', () => {
    const p = planMultiHop(parse('goals ->part_of*-> depth(3)'), 'WS', ctx);
    expect(p.params).toContain(3);
  });

  it('throws a typed limit error for an over-large depth', () => {
    expect(() => planMultiHop(parse('goals ->part_of*-> depth(64)'), 'WS', ctx)).not.toThrow();
    expect(() => planMultiHop(parse('goals ->part_of*-> tasks'), 'WS', ctx)).not.toThrow();
    // depth(65) would be rejected at parse via cost guard only at plan time; build it directly.
    const q = parse('goals ->part_of*-> tasks');
    q.traversals[0]!.depth = 65;
    expect(() => planMultiHop(q, 'WS', ctx)).toThrow(TraversalLimitError);
  });

  it('plans a post-traversal sum aggregate that is non-numeric-safe', () => {
    const p = planMultiHop(parse('people <-assigned_to<- tasks aggregate: sum estimate'), 'WS', ctx);
    expect(p.kind).toBe('aggregate');
    expect(p.sql).toContain('COALESCE(SUM(');
    // non-numeric jsonb text is skipped (CASE/regex guard) so sum-over-non-numeric never raises a 500.
    expect(p.sql).toContain('CASE WHEN');
  });

  it('plans a post-traversal grouped count and caps the visited set', () => {
    const p = planMultiHop(parse('people <-assigned_to<- tasks aggregate: count by status'), 'WS', ctx);
    expect(p.sql).toContain('count(*)::int AS count');
    expect(p.sql).toContain('GROUP BY');
    // visited-node cap appears as a bound LIMIT on the final set (cost guard).
    expect(p.sql).toContain('LIMIT');
  });

  it('keeps field names parameter-bound in a multi-hop aggregate (injection-safe)', () => {
    const p = planMultiHop(parse('people <-assigned_to<- tasks aggregate: sum estimate'), 'WS', ctx);
    expect(p.params).toContain('estimate');
    expect(p.sql).not.toContain("'estimate'");
  });
});

/**
 * INV-QUERY-BOUNDED (045 FR-011, SC-007 substrate): EVERY planned node query carries a LIMIT — an
 * explicit one when the query supplies it, otherwise the default page size. No view can plan an
 * unbounded result set, even from an empty filter. The named safety invariant for the bounded read.
 */
describe('INVARIANT INV-QUERY-BOUNDED: every node query is LIMIT-bounded', () => {
  const collections = ['tasks', 'epics', 'docs', 'goals', 'people', 'teams'];

  it('injects the default LIMIT when no explicit limit is given (each collection)', () => {
    for (const c of collections) {
      const p = plan(parse(`${c}()`), 'WS', ctx);
      expect(p.kind).toBe('nodes');
      expect(p.sql).toMatch(/LIMIT \$\d+$/);
      // The injected bound is the default page size, never unbounded.
      expect(p.params[p.params.length - 1]).toBe(DEFAULT_PAGE_SIZE);
    }
  });

  it('injects the default LIMIT for an empty-filter query', () => {
    const p = plan(parse('tasks(filter: {})'), 'WS', ctx);
    expect(p.sql).toContain('LIMIT');
    expect(p.params).toContain(DEFAULT_PAGE_SIZE);
  });

  it('never overrides an explicit limit', () => {
    const p = plan(parse('tasks() limit: 7'), 'WS', ctx);
    expect(p.params).toContain(7);
    expect(p.params).not.toContain(DEFAULT_PAGE_SIZE);
    // Exactly one LIMIT clause.
    expect(p.sql.match(/LIMIT/g)).toHaveLength(1);
  });

  it('an explicit limit of 0 is honored (bounded, not defaulted)', () => {
    const p = plan(parse('tasks() limit: 0'), 'WS', ctx);
    expect(p.params).toContain(0);
    expect(p.params).not.toContain(DEFAULT_PAGE_SIZE);
  });

  it('a multi-hop traversal is bounded by the visited-node cap LIMIT', () => {
    const p = planMultiHop(parse('people <-assigned_to<- tasks'), 'WS', ctx);
    expect(p.sql).toContain('LIMIT');
  });
});
