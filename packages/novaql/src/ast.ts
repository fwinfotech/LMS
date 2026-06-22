export type Operator = 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'contains';

export type Literal =
  | { kind: 'string'; value: string }
  | { kind: 'number'; value: number }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'null' }
  | { kind: 'call'; name: 'me' | 'now' };

export interface Predicate {
  field: string;
  op: Operator;
  value: Literal | Literal[];
}

export interface SortClause {
  field: string;
  direction: 'asc' | 'desc';
}

export interface Traversal {
  edgeType: string;
  targetType?: string;
  /**
   * Walk direction over the edge type. `'out'` (default) follows `from_id -> to_id`; `'in'`
   * reverses it (`to_id -> from_id`), so `assigned_to` (Task -> Person) can be walked Person -> Tasks.
   */
  direction: 'out' | 'in';
  /** When true the edge type is followed transitively (one hop to fixpoint), not exactly once. */
  recursive: boolean;
  /** Optional max depth for a recursive traversal; omitted = the system default (see cost-guard). */
  depth?: number;
}

export interface Aggregate {
  fn: 'count' | 'sum';
  field?: string;
  by?: string;
}

export interface RenderClause {
  renderer: string;
  options: Record<string, string>;
}

/** Parsed NovaQL query AST (PRD §6.1). */
export interface Query {
  type: string;
  filters: Predicate[];
  traversals: Traversal[];
  sort?: SortClause;
  limit?: number;
  aggregate?: Aggregate;
  render?: RenderClause;
}
