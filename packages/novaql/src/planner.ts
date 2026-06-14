import type { Aggregate, Literal, Predicate, Query } from './ast';
import type { QueryContext } from './context';

export interface PlannedQuery {
  sql: string;
  params: unknown[];
  kind: 'nodes' | 'aggregate';
}

const NODE_COLUMNS = 'id, workspace_id, type, properties, created, updated, deleted';
const COLUMN_FIELDS = new Set(['id', 'type', 'created', 'updated']);
const COMPARISON_SQL: Record<'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte', string> = {
  eq: '=',
  ne: '<>',
  gt: '>',
  gte: '>=',
  lt: '<',
  lte: '<=',
};

/**
 * Param collector. Field names and values are ALWAYS bound as parameters (`properties->>$k`),
 * never string-interpolated, so NovaQL is injection-safe even though fields come from user
 * input (gotcha: interpolated identifiers are unsafe). Postgres binds `$n` by number, so the
 * textual order of clauses does not matter.
 */
class ParamList {
  readonly values: unknown[] = [];
  add(value: unknown): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }
}

function literalValue(lit: Literal, ctx: QueryContext): unknown {
  switch (lit.kind) {
    case 'string':
      return lit.value;
    case 'number':
      return lit.value;
    case 'boolean':
      return lit.value;
    case 'null':
      return null;
    case 'call':
      return lit.name === 'me' ? ctx.me : ctx.now;
  }
}

function fieldExpr(field: string, params: ParamList): string {
  return COLUMN_FIELDS.has(field) ? field : `properties->>${params.add(field)}`;
}

function predicateSql(pred: Predicate, ctx: QueryContext, params: ParamList): string {
  if (pred.op === 'in') {
    const lhs = fieldExpr(pred.field, params);
    const arr = (pred.value as Literal[]).map((l) => String(literalValue(l, ctx)));
    return `${lhs} = ANY(${params.add(arr)})`;
  }
  if (pred.op === 'contains') {
    const lhs = fieldExpr(pred.field, params);
    const v = literalValue(pred.value as Literal, ctx);
    return `${lhs} ILIKE ${params.add(`%${String(v)}%`)}`;
  }

  const v = literalValue(pred.value as Literal, ctx);
  if (v === null) {
    const lhs = fieldExpr(pred.field, params);
    return pred.op === 'ne' ? `${lhs} IS NOT NULL` : `${lhs} IS NULL`;
  }

  const op = COMPARISON_SQL[pred.op as keyof typeof COMPARISON_SQL];
  if (typeof v === 'number' && !COLUMN_FIELDS.has(pred.field)) {
    return `(properties->>${params.add(pred.field)})::numeric ${op} ${params.add(v)}`;
  }
  return `${fieldExpr(pred.field, params)} ${op} ${params.add(v)}`;
}

function planAggregate(agg: Aggregate, whereSql: string, params: ParamList): PlannedQuery {
  const selects: string[] = [];
  let groupSql = '';
  if (agg.by) {
    const byExpr = fieldExpr(agg.by, params);
    selects.push(`${byExpr} AS "group"`);
    groupSql = ` GROUP BY ${byExpr}`;
  }
  if (agg.fn === 'count') {
    selects.push('count(*)::int AS count');
  } else {
    selects.push(`COALESCE(SUM((${fieldExpr(agg.field!, params)})::numeric), 0)::float AS sum`);
  }
  const order = agg.by ? ' ORDER BY 1' : '';
  return {
    sql: `SELECT ${selects.join(', ')} FROM nodes WHERE ${whereSql}${groupSql}${order}`,
    params: params.values,
    kind: 'aggregate',
  };
}

/** Plan a NovaQL query against the nodes table + its indexes (PRD §6.1). */
export function plan(query: Query, workspaceId: string, ctx: QueryContext): PlannedQuery {
  const params = new ParamList();
  const where = [
    `workspace_id = ${params.add(workspaceId)}`,
    'deleted IS NULL',
    `type = ${params.add(query.type)}`,
  ];
  for (const pred of query.filters) where.push(predicateSql(pred, ctx, params));
  const whereSql = where.join(' AND ');

  if (query.aggregate) return planAggregate(query.aggregate, whereSql, params);

  let sql = `SELECT ${NODE_COLUMNS} FROM nodes WHERE ${whereSql}`;
  if (query.sort) {
    const sortExpr = fieldExpr(query.sort.field, params);
    sql += ` ORDER BY ${sortExpr} ${query.sort.direction === 'desc' ? 'DESC' : 'ASC'}`;
  } else {
    sql += ' ORDER BY created ASC, id ASC';
  }
  if (query.limit !== undefined) sql += ` LIMIT ${params.add(query.limit)}`;
  return { sql, params: params.values, kind: 'nodes' };
}
