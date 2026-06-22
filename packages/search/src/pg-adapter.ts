/**
 * Postgres full-text `SearchPort` adapter (FR-002). Backed by the generated `title_tsv` tsvector +
 * GIN index from migration 0005. This is the only PRODUCTION adapter shipped in this epic; later
 * Meilisearch/pgvector adapters slot in behind the same port.
 *
 * Infrastructure-only: it imports the `pg` Pool as a TYPE (erased at build) so re-exporting it
 * through the package barrel cannot pull `pg` into the browser bundle (browser-safe boundary).
 * Every query is parameterized and scoped `workspace_id = $1 AND deleted IS NULL`; the term is
 * carried as literal parameter text via {@link normalizeTerm}, so a full-text operator character can
 * never be interpreted as an operator or inject (FR-010).
 */
import type { Pool } from '@repo/novaflow-database';

import { normalizeTerm } from './normalize';
import type { SearchHit, SearchPort, SearchQuery, SearchResult } from './port';

interface Row {
  id: string;
  type: string;
  title: string;
  rank: number;
}

interface CountRow {
  total: string;
}

export class PgSearchAdapter implements SearchPort {
  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async search(query: SearchQuery): Promise<SearchResult> {
    const empty: SearchResult = { hits: [], total: 0, limit: query.limit, offset: query.offset };

    const normalized = normalizeTerm(query.term);
    if (normalized.kind === 'empty') return empty;

    const { key, words } = normalized;
    // Build a parameterized prefix tsquery: each literal word becomes `word:*` AND-joined. The words
    // are already stripped of operator characters by normalizeTerm, and to_tsquery receives them only
    // as a bound parameter string, so no injection / operator interpretation is possible (FR-010).
    const tsqueryText = words.map((w) => `${w}:*`).join(' & ');

    // Predicate:  the GIN-backed tsvector prefix match OR a lowered-title substring match (catches
    // mid-word fragments that tsquery prefix matching would miss). ts_rank orders by relevance, with
    // an exact / prefix bonus so exact and leading matches rank above looser substrings (FR-009).
    const where = `
      n.workspace_id = $1
      AND n.deleted IS NULL
      AND coalesce(n.properties->>'title','') <> ''
      AND (n.title_tsv @@ to_tsquery('simple', $2) OR lower(n.properties->>'title') LIKE $3)`;
    const likeArg = `%${key}%`;

    const rankExpr = `
      ts_rank(n.title_tsv, to_tsquery('simple', $2))
      + CASE WHEN lower(n.properties->>'title') = $5 THEN 1.0
             WHEN lower(n.properties->>'title') LIKE $5 || '%' THEN 0.5
             ELSE 0 END`;

    const sql = `
      SELECT n.id, n.type, n.properties->>'title' AS title, (${rankExpr})::float AS rank
      FROM nodes n
      WHERE ${where}
      ORDER BY rank DESC, n.id ASC
      LIMIT $4 OFFSET $6`;

    const params = [query.workspaceId, tsqueryText, likeArg, query.limit, key, query.offset];
    const { rows } = await this.pool.query<Row>(sql, params);

    const countSql = `SELECT count(*)::text AS total FROM nodes n WHERE ${where}`;
    const { rows: countRows } = await this.pool.query<CountRow>(countSql, [
      query.workspaceId,
      tsqueryText,
      likeArg,
    ]);
    const total = Number(countRows[0]?.total ?? '0');

    const hits: SearchHit[] = rows.map((r) => ({
      id: r.id,
      type: r.type,
      title: r.title,
      rank: Number(r.rank),
    }));
    return { hits, total, limit: query.limit, offset: query.offset };
  }
}
