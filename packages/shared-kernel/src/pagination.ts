/** Standard collection + envelope shapes (Art. X). Mirrored in the OpenAPI components. */

export interface PageParams {
  readonly page: number; // 1-based
  readonly limit: number;
  readonly sort?: string; // e.g. "-createdAt,name"
}

export const DEFAULT_PAGE = 1;
export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 100;

export const normalizePageParams = (raw: Partial<PageParams>): PageParams => {
  const page = Math.max(1, Math.trunc(raw.page ?? DEFAULT_PAGE));
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.trunc(raw.limit ?? DEFAULT_LIMIT)));
  return raw.sort === undefined ? { page, limit } : { page, limit, sort: raw.sort };
};

export interface PaginationMeta {
  readonly page: number;
  readonly limit: number;
  readonly total: number;
  readonly totalPages: number;
}

export interface ResponseMeta {
  readonly requestId: string;
  readonly pagination?: PaginationMeta;
}

/** Successful response envelope: { data, meta }. */
export interface Envelope<T> {
  readonly data: T;
  readonly meta: ResponseMeta;
}

/** Error response body (Art. X): machine-readable code + correlation id, no stack leakage. */
export interface ErrorBody {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly correlationId: string;
    readonly details?: ReadonlyArray<{ field?: string; message: string }>;
  };
}

export const buildPaginationMeta = (
  page: number,
  limit: number,
  total: number,
): PaginationMeta => ({
  page,
  limit,
  total,
  totalPages: Math.max(1, Math.ceil(total / limit)),
});
