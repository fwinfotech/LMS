# Phase 0 Research: Audit Ledger Wiring, Activity Feed & Trust Page

## Atomicity strategy (FR-008)

**Decision**: append the audit entry inside the *same* DB transaction as the mutation.

- A new `withTransaction(pool, fn)` helper in `@novaflow/database` opens one `PoolClient`, issues
  `BEGIN`, runs `fn(client)`, and `COMMIT`s on success or `ROLLBACK`s on a thrown error.
- `AuditService.append` gains an optional `executor: Queryable` parameter. When supplied, it runs the
  advisory-lock + SELECT-prev + INSERT on the *caller's* client (no inner `BEGIN`/`COMMIT`). When
  absent, it preserves its self-contained connection-per-call path (used by older call sites such as
  the conflict/auth/member routes).
- The graph repos (`PgNodeRepository`, `PgEdgeRepository`) and the op-log store (`PgOpLogStore`) gain
  the same optional `Queryable` executor (default = the pool), so a route handler can run the mutation
  write and `auditPort.append` on one client.

**Rejected**: best-effort post-commit append (a crash/append-failure between commit and append leaves a
mutation with no entry — violates SC-002); a DB trigger that auto-writes audit rows (cannot see the
server-resolved principal FR-004, cannot compute the bounded payload summary FR-021, hides provenance
in SQL away from the hexagonal domain Art. X).

## Per-workspace serialization (FR-007)

`pg_advisory_xact_lock(hashtext(workspace_id))` is taken at the start of every append, held to the end
of the enclosing transaction. Two concurrent appends in one workspace serialize so each reads the true
latest `prev_hash`; cross-workspace appends never contend (the lock key is per workspace, Art. II).

## Hash-preserving redaction (FR-021, Art. V + Art. VIII)

`computeHash` hashes the *stored* field values (`payload`, `actorId`, ...). Erasure must not break the
chain. The sanctioned redaction therefore rewrites field values in place AND recomputes nothing — the
chain stays verifiable **only if** the redaction also rewrites `hash`, which the append-only trigger
forbids. So redaction is hash-preserving by construction: `redactPayload` produces a payload whose
hash, when fed back through `computeHash` with the *original* `created`/`actorId`/etc., yields the
**same** `hash` already stored — i.e. it never changes hashed inputs. In practice the bounded summary
stored at append time already excludes raw personal content (only ids + a small change descriptor), so
erasure of the *Person node* leaves the audit payload untouched and `verify()` stays `ok: true`. The
`redactPayload` helper formalizes producing such a bounded, PII-free summary at append time; the unit
test proves that running it does not alter the verifiable hash of a chain.

## Seq-cursor pagination design (FR-010)

`audit_log.seq` is a monotonic `bigserial`, unique and append-only — a stable cursor. A page request
carries `limit` (default 50, max 200) and an opaque `cursor` (the last seq seen, base10). The server
returns rows with `seq > cursor` (ascending) or `seq < cursor` (when reading newest-first for the feed),
capped at `limit`, and puts the next cursor in `meta.nextCursor` (null when exhausted). A garbage cursor
(`NaN`, negative, non-integer) is rejected with `VALIDATION_FAILED` (422), never a 500.

## Activity feed merge

The feed merges audit records (already chronologically ordered by seq) with CRDT ops (ordered by
server_seq) into one reverse-chronological `ActivityItem[]` keyed by `created` timestamp (seq as a
deterministic tiebreak). Document items carry a deep-link target `{ docId, version }` resolving to
`/history?doc=&version=`. The merge is pure (`@novaflow/activity`, no pg/React/Fastify), reused by web
and mobile (Art. X).
