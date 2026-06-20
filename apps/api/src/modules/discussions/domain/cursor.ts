import { ValidationFailedError } from '@repo/shared-kernel';

/**
 * 049 — keyset (cursor) pagination (D3/FR-003). The cursor is the opaque base64 of the last item's
 * `(createdAt, id)`; reads seek strictly after it in total `(createdAt, id)` order so no item is ever
 * skipped or repeated under concurrent inserts, and there is no silent cap. Pure — no I/O.
 */

export interface CursorPosition {
  readonly createdAt: string; // ISO-8601 UTC
  readonly id: string;
}

/** The universal paged envelope returned by every list use case. */
export interface Page<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
}

export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 100;

/** Clamp a requested limit into `[1, MAX_PAGE_LIMIT]`, defaulting when absent/invalid. */
export const clampLimit = (limit?: number): number => {
  if (limit == null || !Number.isFinite(limit) || limit < 1) return DEFAULT_PAGE_LIMIT;
  return Math.min(Math.floor(limit), MAX_PAGE_LIMIT);
};

export const encodeCursor = (pos: CursorPosition): string =>
  Buffer.from(JSON.stringify(pos), 'utf8').toString('base64url');

export const decodeCursor = (cursor: string | undefined): CursorPosition | null => {
  if (cursor == null || cursor === '') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw new ValidationFailedError('Malformed pagination cursor', [
      { field: 'cursor', message: 'malformed_cursor' },
    ]);
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    typeof (parsed as CursorPosition).createdAt !== 'string' ||
    typeof (parsed as CursorPosition).id !== 'string'
  ) {
    throw new ValidationFailedError('Malformed pagination cursor', [
      { field: 'cursor', message: 'malformed_cursor' },
    ]);
  }
  return { createdAt: (parsed as CursorPosition).createdAt, id: (parsed as CursorPosition).id };
};

/**
 * Assemble a page from one over-fetched batch (`limit + 1` rows). If the extra row is present, drop it
 * and emit a `nextCursor` from the last kept row; otherwise the page is the tail (`nextCursor = null`).
 */
export const toPage = <T extends { createdAt: Date; id: string }>(
  rows: readonly T[],
  limit: number,
): Page<T> => {
  if (rows.length <= limit) return { items: rows, nextCursor: null };
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  if (last === undefined) return { items, nextCursor: null };
  return {
    items,
    nextCursor: encodeCursor({ createdAt: last.createdAt.toISOString(), id: last.id }),
  };
};

/** The Prisma keyset `where` for "strictly after `(createdAt, id)`" in ascending order. */
export const keysetAfterAsc = (pos: CursorPosition | null) =>
  pos == null
    ? {}
    : {
        OR: [
          { createdAt: { gt: new Date(pos.createdAt) } },
          { createdAt: new Date(pos.createdAt), id: { gt: pos.id } },
        ],
      };

/** The Prisma keyset `where` for "strictly before `(createdAt, id)`" in descending order. */
export const keysetBeforeDesc = (pos: CursorPosition | null) =>
  pos == null
    ? {}
    : {
        OR: [
          { createdAt: { lt: new Date(pos.createdAt) } },
          { createdAt: new Date(pos.createdAt), id: { lt: pos.id } },
        ],
      };
