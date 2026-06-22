import { describe, expect, it } from 'vitest';

import {
  addPredicate,
  buildNovaQL,
  type Collection,
  COLLECTIONS,
  emptyFilter,
  FILTER_OPERATORS,
  type FilterPredicate,
  type FilterState,
  isCollection,
  ME_CALL,
  NOW_CALL,
  type Operator,
  removePredicate,
  setText,
  updatePredicate,
} from './filter-model';

/**
 * Filter model (045 US1): UI controls compile to a NovaQL string the server parses. These tests pin
 * the compiled grammar so the round trip (chip → string → planner) holds.
 */
describe('filter-model: buildNovaQL', () => {
  it('an empty filter compiles to the bare collection (all nodes, default-limited server-side)', () => {
    expect(buildNovaQL('tasks', emptyFilter())).toBe('tasks()');
  });

  it('compiles the six collections', () => {
    for (const c of COLLECTIONS) expect(buildNovaQL(c, emptyFilter())).toBe(`${c}()`);
  });

  it('compiles an eq predicate to a bare key:value pair', () => {
    const s: FilterState = { predicates: [{ field: 'status', op: 'eq', value: 'open' }] };
    expect(buildNovaQL('tasks', s)).toBe('tasks(filter: {status: "open"})');
  });

  it('compiles a comparison predicate to an operator object', () => {
    const s: FilterState = { predicates: [{ field: 'estimate', op: 'gte', value: '5' }] };
    // Numeric-looking value stays a number so the planner casts it.
    expect(buildNovaQL('tasks', s)).toBe('tasks(filter: {estimate: {gte: 5}})');
  });

  it('compiles every operator in the set', () => {
    const ops: Operator[] = [...FILTER_OPERATORS];
    expect(ops).toEqual(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'contains']);
    for (const op of ops) {
      const value: FilterPredicate['value'] = op === 'in' ? ['a', 'b'] : 'x';
      const q = buildNovaQL('tasks', { predicates: [{ field: 'f', op, value }] });
      expect(q.startsWith('tasks(filter: {')).toBe(true);
    }
  });

  it('compiles an in predicate to an array literal', () => {
    const s: FilterState = { predicates: [{ field: 'status', op: 'in', value: ['open', 'blocked'] }] };
    expect(buildNovaQL('tasks', s)).toBe('tasks(filter: {status: ["open", "blocked"]})');
  });

  it('maps free text to a title contains predicate (SC-004)', () => {
    expect(buildNovaQL('docs', setText(emptyFilter(), 'roadmap'))).toBe(
      'docs(filter: {title: {contains: "roadmap"}})',
    );
  });

  it('emits me()/now() call markers verbatim so the SERVER resolves them (FR-006)', () => {
    const s: FilterState = {
      predicates: [
        { field: 'assignee', op: 'eq', value: ME_CALL },
        { field: 'due', op: 'lte', value: NOW_CALL },
      ],
    };
    const q = buildNovaQL('tasks', s);
    expect(q).toContain('assignee: me()');
    expect(q).toContain('due: {lte: now()}');
    // The markers are bare calls, never quoted (a quoted "me()" would be a literal string, not the call).
    expect(q).not.toContain('"me()"');
    expect(q).not.toContain('"now()"');
  });

  it('escapes quotes in user values (grammar-safe)', () => {
    const q = buildNovaQL('tasks', { predicates: [{ field: 'title', op: 'contains', value: 'a"b' }] });
    expect(q).toBe('tasks(filter: {title: {contains: "a\\"b"}})');
  });

  it('appends sort and limit', () => {
    const s: FilterState = { predicates: [], sort: { field: 'due', direction: 'desc' }, limit: 25 };
    expect(buildNovaQL('epics', s)).toBe('epics() sort: due desc limit: 25');
  });
});

describe('filter-model: immutable state helpers', () => {
  it('addPredicate returns a new state, leaving the original untouched', () => {
    const a = emptyFilter();
    const b = addPredicate(a, { field: 'status', op: 'eq', value: 'open' });
    expect(a.predicates).toHaveLength(0);
    expect(b.predicates).toHaveLength(1);
    expect(b).not.toBe(a);
  });

  it('updatePredicate replaces by index immutably', () => {
    const a = addPredicate(emptyFilter(), { field: 'status', op: 'eq', value: 'open' });
    const b = updatePredicate(a, 0, { field: 'status', op: 'eq', value: 'done' });
    expect(a.predicates[0]!.value).toBe('open');
    expect(b.predicates[0]!.value).toBe('done');
  });

  it('removePredicate drops by index immutably', () => {
    const a = addPredicate(emptyFilter(), { field: 'status', op: 'eq', value: 'open' });
    expect(removePredicate(a, 0).predicates).toHaveLength(0);
    expect(a.predicates).toHaveLength(1);
  });
});

describe('filter-model: isCollection', () => {
  it('accepts the six collections and rejects others', () => {
    for (const c of COLLECTIONS) expect(isCollection(c)).toBe(true);
    expect(isCollection('widgets')).toBe(false);
    const c: Collection = 'goals';
    expect(c).toBe('goals');
  });
});
