import type { Aggregate, Literal, Predicate, Query, Traversal } from './ast';
import type { QueryContext } from './context';
import { effectiveDepth, MAX_VISITED_NODES } from './cost-guard';

export interface PlannedQuery {
  sql: string;
  params: unknown[];
  kind: 'nodes' | 'aggregate';
}

/**
 * Default page size applied when a NovaQL query omits an explicit `limit` (045 FR-011). Bounds every
 * node query so an empty filter can never pull an unbounded result set (INV-QUERY-BOUNDED). An explicit
 * `limit` always wins — this default only fills the gap.
 */
export const DEFAULT_PAGE_SIZE = 100;

const NODE_COLUMNS = 'id, workspace_id, type, properties, created_by, created, updated, deleted';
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

function fieldExpr(field: string, params: ParamList, alias = ''): string {
  const prefix = alias ? `${alias}.` : '';
  return COLUMN_FIELDS.has(field) ? `${prefix}${field}` : `${prefix}properties->>${params.add(field)}`;
}

/**
 * Safe numeric extraction for `sum <field>` (FR-008): a non-numeric jsonb text value contributes NULL
 * (and so 0 via the COALESCE wrapper) instead of raising a Postgres cast error that would surface as a
 * 500. Numeric-looking text is cast; everything else is skipped. The field name stays bound.
 */
function numericExpr(field: string, params: ParamList, alias = ''): string {
  const raw = fieldExpr(field, params, alias);
  return `CASE WHEN (${raw}) ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN (${raw})::numeric ELSE NULL END`;
}

function predicateSql(pred: Predicate, ctx: QueryContext, params: ParamList, alias = ''): string {
  if (pred.op === 'in') {
    const lhs = fieldExpr(pred.field, params, alias);
    const arr = (pred.value as Literal[]).map((l) => String(literalValue(l, ctx)));
    return `${lhs} = ANY(${params.add(arr)})`;
  }
  if (pred.op === 'contains') {
    const lhs = fieldExpr(pred.field, params, alias);
    const v = literalValue(pred.value as Literal, ctx);
    return `${lhs} ILIKE ${params.add(`%${String(v)}%`)}`;
  }

  const v = literalValue(pred.value as Literal, ctx);
  if (v === null) {
    const lhs = fieldExpr(pred.field, params, alias);
    return pred.op === 'ne' ? `${lhs} IS NOT NULL` : `${lhs} IS NULL`;
  }

  const op = COMPARISON_SQL[pred.op as keyof typeof COMPARISON_SQL];
  if (typeof v === 'number' && !COLUMN_FIELDS.has(pred.field)) {
    return `(${alias ? `${alias}.` : ''}properties->>${params.add(pred.field)})::numeric ${op} ${params.add(v)}`;
  }
  return `${fieldExpr(pred.field, params, alias)} ${op} ${params.add(v)}`;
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
    selects.push(`COALESCE(SUM(${numericExpr(agg.field!, params)}), 0)::float AS sum`);
  }
  const order = agg.by ? ' ORDER BY 1' : '';
  return {
    sql: `SELECT ${selects.join(', ')} FROM nodes WHERE ${whereSql}${groupSql}${order}`,
    params: params.values,
    kind: 'aggregate',
  };
}

/** Plan a NovaQL query against the nodes table + its indexes (PRD §6.1). Base (no-traversal) path. */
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
  // FR-011 / INV-QUERY-BOUNDED: bound every node query. An explicit limit wins; otherwise the default
  // page size is applied so an empty filter cannot pull an unbounded set. Aggregates are inherently
  // bounded (one row per group) and keep their existing shape above.
  const effectiveLimit = query.limit ?? DEFAULT_PAGE_SIZE;
  sql += ` LIMIT ${params.add(effectiveLimit)}`;
  return { sql, params: params.values, kind: 'nodes' };
}

/**
 * Plan a MULTI-HOP NovaQL query: a base seed followed by one or more traversals (recursive and/or
 * reverse), optionally finished by a post-traversal aggregate (FR-001..FR-007, FR-009).
 *
 * The whole pipeline is ONE Postgres statement built from a chain of CTEs:
 *   - `seed` selects the base node ids (workspace-pinned, soft-delete excluded, filters applied);
 *   - each traversal becomes a `WITH RECURSIVE` expansion `hopN` whose seed is the previous set. The
 *     recursive member joins `edges` honoring `direction` ('out' = from_id->to_id, 'in' reversed),
 *     pins `workspace_id = $1` on EVERY hop (Art. II isolation holds across hops, not just the first),
 *     excludes soft-deleted edges AND target nodes, carries a `depth` column bounded by the cost guard,
 *     and uses a path-cycle guard (`NOT (n.id = ANY(path))`) plus `DISTINCT` so each node is produced
 *     exactly once (cycle-safe, diamond fan-in counted once — FR-004);
 *   - the final node set is materialized once and either returned as nodes or aggregated.
 *
 * Field names/values are ALWAYS parameter-bound (never interpolated) so recursion preserves NovaQL's
 * injection-safety. The visited-node cap is enforced both here (a `LIMIT` safety net on the final set)
 * and re-checked in the executor.
 */
export function planMultiHop(query: Query, workspaceId: string, ctx: QueryContext): PlannedQuery {
  const params = new ParamList();
  const wsParam = params.add(workspaceId); // $1 — reused on every hop
  const typeParam = params.add(query.type);

  const seedWhere = [`workspace_id = ${wsParam}`, 'deleted IS NULL', `type = ${typeParam}`];
  for (const pred of query.filters) seedWhere.push(predicateSql(pred, ctx, params));

  const ctes: string[] = [`seed AS (SELECT id FROM nodes WHERE ${seedWhere.join(' AND ')})`];
  let currentSet = 'seed';

  query.traversals.forEach((t, i) => {
    const hop = `hop${i}`;
    ctes.push(buildHopCte(hop, currentSet, t, wsParam, params));
    currentSet = hop;
  });

  // Materialize the final distinct node set (deterministic ordering), capped at the visited limit + 1
  // so the executor can detect an overrun. The cap itself is a parameter-bound LIMIT.
  const capParam = params.add(MAX_VISITED_NODES + 1);
  const finalIds = `final_ids AS (
    SELECT DISTINCT node_id FROM ${currentSet} LIMIT ${capParam}
  )`;
  ctes.push(finalIds);

  const withClause = `WITH RECURSIVE ${ctes.join(',\n')}`;

  if (query.aggregate) {
    const agg = query.aggregate;
    const selects: string[] = [];
    let groupSql = '';
    if (agg.by) {
      const byExpr = fieldExpr(agg.by, params, 'n');
      selects.push(`${byExpr} AS "group"`);
      groupSql = ` GROUP BY ${byExpr}`;
    }
    if (agg.fn === 'count') {
      selects.push('count(*)::int AS count');
    } else {
      selects.push(`COALESCE(SUM(${numericExpr(agg.field!, params, 'n')}), 0)::float AS sum`);
    }
    const order = agg.by ? ' ORDER BY 1' : '';
    const sql = `${withClause}
      SELECT ${selects.join(', ')}
      FROM final_ids f JOIN nodes n ON n.id = f.node_id
      WHERE n.workspace_id = ${wsParam} AND n.deleted IS NULL${groupSql ? ` ${groupSql}` : ''}${order}`;
    return { sql, params: params.values, kind: 'aggregate' };
  }

  const sql = `${withClause}
    SELECT ${NODE_COLUMNS.split(', ').map((c) => `n.${c}`).join(', ')}
    FROM final_ids f JOIN nodes n ON n.id = f.node_id
    WHERE n.workspace_id = ${wsParam} AND n.deleted IS NULL
    ORDER BY n.created ASC, n.id ASC`;
  return { sql, params: params.values, kind: 'nodes' };
}

/**
 * Build one recursive traversal CTE expanding `prevSet` over a single edge type. Honors direction,
 * recursion (depth-bounded fixpoint) vs. a single hop, workspace pinning on every join, soft-delete
 * exclusion, optional target-type filter, and a path-based cycle guard. Emits a `node_id` column.
 */
function buildHopCte(
  hop: string,
  prevSet: string,
  t: Traversal,
  wsParam: string,
  params: ParamList,
): string {
  // direction 'out': follow from_id -> to_id (next = to_id, match on from_id)
  // direction 'in' : follow to_id   -> from_id (next = from_id, match on to_id)
  const matchCol = t.direction === 'in' ? 'to_id' : 'from_id';
  const nextCol = t.direction === 'in' ? 'from_id' : 'to_id';
  const edgeTypeParam = params.add(t.edgeType);

  const targetFilter = t.targetType
    ? ` AND tn.type = ${params.add(t.targetType)}`
    : '';

  if (!t.recursive) {
    // Single hop: no recursion needed, but expressed in the recursive-CTE namespace for a uniform
    // downstream join. Each reached node appears once via DISTINCT in the final set.
    return `${hop}(node_id) AS (
      SELECT e.${nextCol}
      FROM ${prevSet} p
      JOIN edges e ON e.${matchCol} = p.${prevSet === 'seed' ? 'id' : 'node_id'}
        AND e.workspace_id = ${wsParam} AND e.deleted IS NULL AND e.type = ${edgeTypeParam}
      JOIN nodes tn ON tn.id = e.${nextCol} AND tn.workspace_id = ${wsParam} AND tn.deleted IS NULL${targetFilter}
    )`;
  }

  const depth = effectiveDepth(t.depth);
  const depthParam = params.add(depth);
  const seedCol = prevSet === 'seed' ? 'id' : 'node_id';

  // Recursive walk. `path` accumulates visited ids so a cycle (or diamond re-entry) is pruned. The
  // base member starts AT the seed nodes with depth 0; the recursive member advances one edge per hop
  // up to the depth cap. Target-type filtering applies to produced nodes. The outer `node_id` is the
  // DISTINCT set of reached nodes (the seed itself is NOT included — traversal returns descendants).
  return `${hop}_walk(node_id, depth, path) AS (
      SELECT s.${seedCol}, 0, ARRAY[s.${seedCol}]
      FROM ${prevSet} s
    UNION ALL
      SELECT e.${nextCol}, w.depth + 1, w.path || e.${nextCol}
      FROM ${hop}_walk w
      JOIN edges e ON e.${matchCol} = w.node_id
        AND e.workspace_id = ${wsParam} AND e.deleted IS NULL AND e.type = ${edgeTypeParam}
      JOIN nodes tn ON tn.id = e.${nextCol} AND tn.workspace_id = ${wsParam} AND tn.deleted IS NULL${targetFilter}
      WHERE w.depth < ${depthParam} AND NOT (e.${nextCol} = ANY(w.path))
  ),
  ${hop}(node_id) AS (
    SELECT DISTINCT node_id FROM ${hop}_walk WHERE depth > 0
  )`;
}
