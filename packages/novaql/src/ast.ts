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
