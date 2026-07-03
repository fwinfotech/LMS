export interface IdempotencyKeyParts {
  readonly key: string;
  readonly method: string;
  readonly path: string;
  readonly tenantId?: string;
  /**
   * The caller's principal id (or, for an unauthenticated route, an IP fallback). Folded into the key so
   * two DIFFERENT callers that happen to reuse the same Idempotency-Key on the same tenant + route can't
   * collide — without it the second caller would be served the first's cached response (review: the
   * idempotency key omitted the principal, and `tenantId` came from the attacker-controllable X-Org-Id).
   */
  readonly accountId?: string;
}

/** Deterministic dedup key scoped by tenant + principal + route + client key (Art. X). */
export const buildIdempotencyKey = (p: IdempotencyKeyParts): string =>
  `idem:${p.tenantId ?? 'global'}:${p.accountId ?? 'anon'}:${p.method.toUpperCase()}:${p.path}:${p.key}`;

export const MUTATING_METHODS: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export const IDEMPOTENCY_HEADER = 'idempotency-key';
