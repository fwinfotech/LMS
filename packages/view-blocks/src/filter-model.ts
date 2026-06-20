/**
 * The NovaQL operator set, MIRRORED here (not imported) to keep `view-blocks` free of `@novaflow/novaql`
 * — which transitively pulls `pg`, and `view-blocks` is bundled into the browser SPA (browser-safe
 * boundary). This is a small, stable value object; it MUST stay in sync with `novaql/src/ast.ts`'s
 * `Operator`. A type-level assertion in the unit test guards the contract.
 */
export type Operator = 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'contains';

/**
 * Framework-agnostic filter model (045 US1, FR-002/FR-030). UI controls (a filter bar's predicate
 * chips, collection selector, and free-text box) produce a {@link FilterState}; this module compiles
 * that state into a NovaQL query STRING submitted to the existing `POST /v1/query` path. There is NO
 * parallel query engine here — the server's parser/planner/executor remain the single authority. The
 * same logic is reused by web and mobile (no per-platform duplication).
 */

/** The six collections the views can read (un-hardcoded from 'tasks'). NovaQL plural tokens. */
export const COLLECTIONS = ['tasks', 'epics', 'docs', 'goals', 'people', 'teams'] as const;
export type Collection = (typeof COLLECTIONS)[number];

export function isCollection(value: string): value is Collection {
  return (COLLECTIONS as readonly string[]).includes(value);
}

/** The operators a filter chip can carry — the full NovaQL Operator set (FR-005). */
export const FILTER_OPERATORS: readonly Operator[] = [
  'eq',
  'ne',
  'gt',
  'gte',
  'lt',
  'lte',
  'in',
  'contains',
];

/**
 * A single filter predicate as the UI holds it. `value` is the user-facing literal: a string for a
 * scalar op, a string[] for `in`, or one of the server-resolved call markers `'me()'` / `'now()'`. The
 * call markers are emitted verbatim into the NovaQL string so the SERVER resolves the principal/clock —
 * the client never substitutes its own identity or time (FR-006, FR-028).
 */
export interface FilterPredicate {
  field: string;
  op: Operator;
  value: string | string[];
}

export interface SortState {
  field: string;
  direction: 'asc' | 'desc';
}

export interface FilterState {
  predicates: FilterPredicate[];
  /** Free-text title search; compiled to a `title contains "..."` predicate (FR-004, SC-004). */
  text?: string;
  sort?: SortState;
  limit?: number;
}

export const ME_CALL = 'me()';
export const NOW_CALL = 'now()';

const isCall = (v: string): boolean => v === ME_CALL || v === NOW_CALL;

/** Escape a string literal for the NovaQL object grammar (double-quoted, backslash + quote escaped). */
function quote(v: string): string {
  return `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Render one user value as a NovaQL literal: a bare call for me()/now(), a number, else a quoted string. */
function literal(v: string): string {
  if (isCall(v)) return v;
  // Numeric-looking values stay numbers so comparisons/casts work; everything else is a string.
  if (v !== '' && !Number.isNaN(Number(v)) && /^-?\d+(\.\d+)?$/.test(v)) return v;
  return quote(v);
}

/** Render one predicate as a `field: ...` pair inside the filter object. */
function predicatePair(p: FilterPredicate): string {
  if (p.op === 'in') {
    const arr = Array.isArray(p.value) ? p.value : [p.value];
    return `${p.field}: [${arr.map(literal).join(', ')}]`;
  }
  const v = Array.isArray(p.value) ? (p.value[0] ?? '') : p.value;
  if (p.op === 'eq') return `${p.field}: ${literal(v)}`;
  return `${p.field}: {${p.op}: ${literal(v)}}`;
}

/**
 * Compile a collection + filter state into a NovaQL query string (FR-002). Field names and the
 * me()/now() markers are emitted as-is; user VALUES are escaped/quoted. The resulting string is parsed
 * server-side, so injection-safety is the planner's parameter binding — this only produces grammar.
 */
export function buildNovaQL(collection: Collection, state: FilterState = { predicates: [] }): string {
  const pairs = state.predicates.map(predicatePair);
  if (state.text && state.text.trim().length > 0) {
    pairs.push(`title: {contains: ${quote(state.text.trim())}}`);
  }
  let q = collection;
  if (pairs.length > 0) q += `(filter: {${pairs.join(', ')}})`;
  else q += '()';
  if (state.sort) q += ` sort: ${state.sort.field} ${state.sort.direction}`;
  if (state.limit !== undefined) q += ` limit: ${state.limit}`;
  return q;
}

/** An empty, valid filter state (means "all nodes of the collection", subject to the default limit). */
export function emptyFilter(): FilterState {
  return { predicates: [] };
}

/** Immutable helpers the UI uses to mutate filter state without sharing references. */
export function addPredicate(state: FilterState, predicate: FilterPredicate): FilterState {
  return { ...state, predicates: [...state.predicates, predicate] };
}

export function updatePredicate(state: FilterState, index: number, predicate: FilterPredicate): FilterState {
  const predicates = state.predicates.map((p, i) => (i === index ? predicate : p));
  return { ...state, predicates };
}

export function removePredicate(state: FilterState, index: number): FilterState {
  return { ...state, predicates: state.predicates.filter((_, i) => i !== index) };
}

export function setText(state: FilterState, text: string): FilterState {
  return { ...state, text };
}
