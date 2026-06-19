# Research: Audit Logging

**Feature ID:** `025-audit-logging`

Key decisions and the alternatives considered. Grounded in the shipped implementation
(`apps/api/src/common/audit/prisma-audit.adapter.ts`, `apps/api/src/modules/audit/audit.module.ts`).

## D1 — Tamper-evidence via a per-tenant SHA-256 hash chain
**Decision:** Each entry stores `hash = sha256(prevHash ‖ canonical(record))` linking it to its
predecessor; `verifyAuditChain` re-derives the whole per-tenant sequence to detect any alteration,
removal, insertion, or reorder.
**Alternatives rejected:** (a) DB-only append-only with no chain — catches edits/deletes but not silent
reordering or out-of-band row mutation; the chain adds reorder/insertion detection. (b) Signed entries
with an external KMS — heavier; deferred until external attestation is required.

## D2 — Canonical hash excludes timestamps
**Decision:** The canonical form covers only the persisted business fields (`prevHash, action, actorId,
tenantId, resource, resourceId, metadata`) and omits `occurredAt`/`createdAt`.
**Why:** the chain must re-derive **exactly** from the stored columns; including a clock value the row
doesn't persist (or that the DB rewrites) would make verification non-deterministic.
**Alternative rejected:** hashing over `createdAt` too — would couple verification to DB timestamp
fidelity for no integrity gain.

## D3 — Per-tenant serialization via a Postgres advisory lock (not Redis)
**Decision:** Appends acquire `pg_advisory_xact_lock(hashtext(tenantId))` inside the write transaction so
the chain head read and the new write are linear per tenant, without serializing across tenants.
**Alternatives rejected:** (a) a Redis chain-head lock (as the input plan suggested) — adds a coordinator
and a failure mode while the DB sequence remains the source of truth (Art. VIII); the advisory lock keeps
correctness entirely in the transaction. (b) a global lock — needlessly serializes unrelated tenants.

## D4 — Append-only enforced at the database
**Decision:** Reuse the 002 trigger that rejects UPDATE/DELETE on `audit_log` (raises `append-only`).
**Why:** enforcing immutability in the DB means no application path — accidental or malicious — can edit
the trail. Verified by the invariant test.
**Alternative rejected:** app-layer "no update" discipline — not enforceable against direct SQL.

## D5 — Single-source recording through the 001 audit-record port (terminal sink)
**Decision:** The `PrismaAuditAdapter` realizes the 001 `AuditRecordPort` and is rebound globally
(replacing the in-memory adapter) so every feature records through one writer; audit emits no further
events (Art. XIV).
**Alternative rejected:** an outbox-driven audit subscriber — risks double-recording (the action and a
re-published event both writing) and turns a terminal sink into an event producer.

## D6 — No personal data on read; payload withheld
**Decision:** Review reads `select` only `id, action, actorId, resource, resourceId, createdAt` — the
`payload` is never returned (FR-008/015).
**Alternative rejected:** per-field redaction rules per action type (input FR-015) — finer-grained but
unnecessary once the whole detail payload is withheld; tracked as a follow-up if descriptor-level
disclosure is later needed.

## D7 — Scope trimmed to a read + verify surface (no export job / anchor table / SPA)
**Decision:** Ship `GET /v1/audit` and `GET /v1/audit/verify` only; the review SPA lands in 031.
**Alternatives deferred:** `audit_chain_anchor` (periodic seal), `audit_export` job-state + BullMQ export
queue, and `POST /v1/audit/verify` over a range with first-divergence — all documented follow-ups, none
required for the MVP trail.

## Open clarifications carried forward
- The authoritative launch **catalogue** of auditable actions + exact descriptor per action (FR-013).
- External **anchoring/sealing** cadence for the chain over time (FR-014).
- **Per-field redaction** rules if finer disclosure than "withhold payload" is needed (FR-015).
- An explicit **cross-organization super-admin** review allowance.
