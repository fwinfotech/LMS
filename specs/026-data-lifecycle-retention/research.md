# Research: Data Lifecycle & Retention

**Feature ID:** `026-data-lifecycle-retention`

Key decisions and the alternatives weighed. The hardest constraint is the Art. VI (right-to-erasure) vs
Art. II/IX (append-only audit/consent) tension; everything below serves resolving it without deviation.

## D1 — Reconcile erasure with the append-only audit trail
- **Decision:** Structurally exclude `audit_log` / `consent_record` from every disposal plan (in code
  via `APPEND_ONLY_TABLES` *and* via the feature-002 DB triggers). Personal-data erasure is delegated to
  feature 009's crypto-shred + pseudonymize primitive, which renders PII unreadable without deleting
  audit rows.
- **Alternatives rejected:** (a) deleting audit rows for erased subjects — violates Art. II and destroys
  the tamper-evident chain; (b) a second, retention-owned erasure path — creates exactly the divergence
  FR-010 forbids. Convergence on one technique is the point.

## D2 — Retention policy as code-level data vs a `retention_policy` table
- **Decision:** Declare windows + the never-purge set as a typed, ordered constant
  (`PURGEABLE_TABLES`, `APPEND_ONLY_TABLES`) — the single source of truth read by both the purge and the
  offboarding manifest.
- **Why:** windows are platform defaults that change with releases, not per-request; encoding them lets
  the FK-safe ordering and the never-purge guard be unit/invariant-tested with no migration.
- **Alternative rejected:** a DB-backed editable policy table — added surface area and config-drift risk
  for values that are effectively constants; deferred until per-tenant override is actually needed.

## D3 — Exactly-once-effective bulk disposal
- **Decision:** Batched `DELETE … WHERE id IN (SELECT id … LIMIT 500 FOR UPDATE SKIP LOCKED)` loop, run
  until a short batch. Raw SQL is the Art. IX-sanctioned exception for locking/bulk paths.
- **Why:** `SKIP LOCKED` makes concurrent, overlapping, or interrupted runs dispose each candidate at
  most once (FR-006) and keeps each transaction short so the sweep never long-locks (the request path is
  unaffected). Table names come from the fixed allow-list, never user input.
- **Alternatives rejected:** ORM bulk delete (long-locks, cannot skip locked rows); a single giant
  transaction (locks/bloat, not resumable).

## D4 — Disposal cadence and trigger
- **Decision:** The purge is driven by the feature-003 scheduler tick (off-peak) and is also invocable
  on demand by a platform administrator via `POST /v1/retention/purge`.
- **Alternative rejected:** three dedicated BullMQ queues (purge/export/erasure) from the source plan —
  unnecessary at this volume since the batched loop is already idempotent and resumable; consolidated to
  the service + shared tick. Dedicated queues remain a documented follow-up.

## D5 — Offboarding export format
- **Decision:** A per-table row-count **manifest** across every store the organization owns (purgeable +
  append-only), returned with the request and recorded in the `tenant.offboarded` audit metadata; the
  org root is then soft-deleted so its data enters the retention window.
- **Alternative considered:** a full packaged data dump to object storage (large attachments by
  reference via feature 013). Deferred — the manifest is the structured account shipped today; full
  packaging is a follow-up.

## D6 — Authorization model
- **Decision:** Purge and offboarding are platform-administrator (`super_admin`) actions; the policy view
  is gated to any administrator (`canManageMembers`). All routes JWT-guarded; reuses feature-008
  `PolicyService`.
- **Why:** purge/offboarding are irreversible, cross-org-capable control operations — the highest gate is
  correct; the read-only policy view is safe for org administrators reviewing compliance.

## Documented follow-ups (not blockers)
- Outbox lifecycle events (`DataDisposed`, `OrganizationOffboarded`) instead of audit-only recording.
- A fuller offboarding state machine (requested→exported→confirmed→disposed) with 409/422 + Idempotency-Key.
- Full packaged export to object storage; per-tenant policy overrides; dedicated async queues if volumes grow.
