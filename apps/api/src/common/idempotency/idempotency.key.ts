export interface IdempotencyKeyParts {
  readonly key: string;
  readonly method: string;
  readonly path: string;
  readonly tenantId?: string;
}

/** Deterministic dedup key scoped by tenant + route + client key (Art. X). */
export const buildIdempotencyKey = (p: IdempotencyKeyParts): string =>
  `idem:${p.tenantId ?? 'global'}:${p.method.toUpperCase()}:${p.path}:${p.key}`;

export const MUTATING_METHODS: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export const IDEMPOTENCY_HEADER = 'idempotency-key';
