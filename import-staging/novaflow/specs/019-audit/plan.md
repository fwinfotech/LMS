# Implementation Plan: Append-Only Hash-Chained Audit Log

**Branch**: `019-audit` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/019-audit/spec.md`

**Status**: Built — as-built plan (backfilled 2026-06-20)

## Summary

Make the workspace audit log tamper-evident, satisfying constitution Art. V (Temporal & append-only) and
PRD §11. The `audit_log` table and its append-only UPDATE/DELETE triggers already exist from the database
package; the gap is that the triggers stop *mutation* of existing rows but neither prevent a forged INSERT
nor say anything about ordering or content integrity. This feature adds a small, framework-agnostic domain
package, `@novaflow/audit`, that layers a per-workspace hash chain over that table:

1. **Append a linked entry** — `AuditService.append(input)` opens a transaction, takes a per-workspace
   transaction-scoped advisory lock (`pg_advisory_xact_lock(hashtext(workspaceId))`) so writers serialize
   and the chain stays linear, reads the workspace's latest `hash`, computes
   `hash = sha256(canonical(prevHash + entry))` via a pure `computeHash`, INSERTs the row, and commits.
   `created` is taken from an injectable `Clock` so appends are deterministic under test.
2. **Verify the chain** — `AuditService.verify(workspaceId)` lists the workspace's entries in `seq` order,
   recomputes each expected hash from the running previous hash, and returns `{ ok: true }` or
   `{ ok: false, brokenAt }` at the first entry whose stored `prevHash`/`hash` does not recompute —
   catching a forged INSERT that the DB triggers (UPDATE/DELETE-only) cannot block.

**Technical approach**: one new leaf package, no new route, no migration. The package depends only on the
`@novaflow/database` `Pool` port and the `@novaflow/shared-kernel` `Clock` — it has no HTTP/framework
dependency, in line with hexagonal architecture (Art. X). The named safety invariant **AUDIT-CHAIN** is
proven by a real invariant test that this feature ships:
`packages/audit/src/audit-chain.invariant.test.ts`. Wiring audit emission into sync-server routes is a
deliberate follow-up (no consumer imports the package yet).

## Technical Context

**Language/Version**: TypeScript (strict) on Node 20, per the locked stack. Hashing uses Node's built-in
`node:crypto` `createHash('sha256')`.

**Primary Dependencies**: `@novaflow/database` (the `Pool` / `PoolClient` port over raw `pg`, plus the
`@novaflow/database/testing` harness — `createTestPool`, `applyMigrations`, `resetDatabase`, `hasTestDb` —
used by the invariant test) and `@novaflow/shared-kernel` (`Clock`, `systemClock`, and `fixedClock` for
deterministic test time). No third-party runtime dependency is added; sha256 is from the Node standard
library.

**Storage**: PostgreSQL via raw `pg`. Reads and writes the existing `audit_log` table — `id` (uuid),
`seq` (bigserial, the chain order), `workspace_id`, `actor_id`, `action`, `target`, `payload` (jsonb),
`prev_hash`, `hash`, `ip`, `created` (timestamptz) — with the `audit_log_ws_idx (workspace_id, seq)` index
and the `audit_log_append_only` trigger. **This feature adds no migration**; the table and triggers were
created by the database package (migrations `0001_init` / `0002_append_only`).

**Testing**: Vitest projects — `unit` (the pure `computeHash` determinism/sensitivity:
`packages/audit/src/hash.unit.test.ts`) and `invariants` (the DB-backed **AUDIT-CHAIN** invariant:
`packages/audit/src/audit-chain.invariant.test.ts`, which skips cleanly via `describe.skipIf(!hasTestDb)`
when `TEST_DATABASE_URL` is unset). The package contributes to the 142-tests-green total at merge.

**Target Platform**: Linux/Node sync-server side (the audit service runs in-process behind a `Pool`); there
is no browser or mobile surface in this feature.

**Project Type**: Backend domain package within the NovaFlow monorepo (`packages/audit`), consumed by
server-side writers. No app/route/UI is added in this feature.

**Performance Goals**: Append is a single short transaction: one advisory-lock acquisition, one indexed
`SELECT ... ORDER BY seq DESC LIMIT 1`, one INSERT. `verify` is a single indexed
`SELECT ... ORDER BY seq ASC` plus an O(n) recomputation over the workspace's entries. No per-feature
latency target beyond keeping append a single round-trip-bounded transaction.

**Constraints**: append-only (Art. V) — the service never UPDATEs or DELETEs `audit_log`; tamper-evidence
is detective for forged INSERTs and preventive (at the DB) for UPDATE/DELETE; appends must stay linear
under concurrency (advisory lock); the hash serialization is canonical and frozen; `created` is
clock-injected for deterministic tests; transactional safety with rollback + client release on error.

**Scale/Scope**: Small, self-contained: one service class (~160 lines), one pure hash function, one
exported barrel, plus build config (`tsup`/`tsconfig`/`package.json`). One invariant test file, one unit
test file. No route, no migration, no client, no UI.

## Constitution Check

*GATE: re-checked against the built code. All touched principles PASS.*

- **V. Temporal & append-only (NON-NEGOTIABLE)** — PASS. This is the feature's reason to exist. `audit_log`
  is append-only at the database (UPDATE/DELETE blocked by the `audit_log_append_only` trigger, from the
  database package). `AuditService` only ever INSERTs — never UPDATEs or DELETEs — and adds the
  tamper-evidence the constitution requires: a per-workspace hash chain
  (`hash = sha256(prevHash + canonical entry)`) whose integrity `verify()` can recompute, catching a forged
  INSERT (the one mutation the triggers do not block). History stays the source of truth; nothing is
  overwritten. The named safety invariant **AUDIT-CHAIN** is proven by the real invariant test
  `packages/audit/src/audit-chain.invariant.test.ts`.
- **I. Graph integrity & invariants (NON-NEGOTIABLE)** — PASS. The constitution requires every feature to
  prove at least one safety property with a named invariant test. This feature ships exactly that:
  `audit-chain.invariant.test.ts` asserts verifiable links, linearity under 12 concurrent appends, forged
  -entry detection, and per-workspace isolation.
- **II. Multi-tenancy — workspace isolation (NON-NEGOTIABLE)** — PASS. Every `AuditService` query
  (`append`, `list`, `verify`) is filtered by `workspace_id`, and each entry's `workspaceId` is part of the
  hashed canonical tuple. The advisory lock is keyed per workspace, and the invariant test's
  "keeps chains isolated per workspace" case asserts one workspace's chain never enters another's.
- **X. Clean / hexagonal architecture** — PASS. `@novaflow/audit` is a framework-agnostic domain package:
  it depends only on the `@novaflow/database` `Pool` port and the `@novaflow/shared-kernel` `Clock`
  abstraction — no Fastify, no HTTP, no app import. `computeHash` is a pure function; the time source is an
  injected port (`Clock`), not a hard-wired `Date.now()`. Strict TypeScript with typed `AuditInput` /
  `AuditRecord` boundaries and an explicit `index.ts` barrel.

Not touched by this feature (no gate impact): III Authorization, IV CRDT correctness, VI Idempotency,
VII Sandbox & egress, VIII Privacy & E2EE, IX API & error discipline. This feature adds no route, no
authorization surface, no collaborative op, no untrusted code, and no API envelope — it is a standalone
domain service. (Route-level authorization and error envelopes will attach when the follow-up wires audit
emission into sync-server.)

## Project Structure

### Documentation (this feature)

```text
specs/019-audit/
├── spec.md              # Feature spec (as-built, backfilled)
├── plan.md              # This file (as-built, backfilled)
└── tasks.md             # As-built task list (backfilled)
```

(No research.md / data-model.md / contracts/ were needed: there was no open research question, no new
schema — the `audit_log` table and triggers predate this feature in the database package — and no HTTP
contract, since this feature ships a domain service, not a route.)

### Source Code (repository root) — real monorepo paths

```text
packages/audit/
├── package.json                         # NEW: @novaflow/audit; deps @novaflow/database + shared-kernel
├── tsconfig.json                        # NEW: extends tsconfig.base; types: ["node"]
├── tsup.config.ts                       # NEW: esm build, dts, node20 target
└── src/
    ├── audit-service.ts                 # NEW: computeHash() (pure sha256 over canonical tuple);
    │                                     #   AuditService.append/list/verify; AuditInput/AuditRecord types
    ├── index.ts                         # NEW: barrel — AuditService, computeHash, AuditInput, AuditRecord
    ├── hash.unit.test.ts                # NEW (unit): computeHash determinism + field/prev sensitivity
    └── audit-chain.invariant.test.ts    # NEW (invariants): AUDIT-CHAIN — the NAMED safety invariant
                                          #   (verifiable links, linear under 12 concurrent appends,
                                          #   forged INSERT detected, chains isolated per workspace)
```

Reused, not modified by this feature (context):

```text
packages/database/src/
├── migrations.ts                        # REUSE: audit_log table (0001_init) + append-only trigger
│                                         #   (0002_append_only) — pre-exist; no change here
└── pool.ts                              # REUSE: Pool / PoolClient port (raw pg)

packages/shared-kernel/src/
└── clock.ts                             # REUSE: Clock port, systemClock (default), fixedClock (tests)
```

**Structure Decision**: A single new leaf package, `packages/audit`, in the monorepo. It depends only on
the database `Pool` port and the shared-kernel `Clock` — no app, no route, no client. This keeps the audit
domain logic framework-agnostic and reusable (Art. X) and lets the eventual route integration import a
ready service rather than re-implementing chain logic inline. No new migration is introduced: the table and
its append-only triggers already live in `packages/database`. The only `pnpm-lock.yaml` change is the
workspace wiring of the new package.

## Complexity Tracking

No constitutional deviations. This feature adds one small framework-agnostic domain package over an
existing table and an existing port, with a pure hash function and an injected clock; it introduces no new
architectural pattern, no migration, and no cross-module back-edge. The one notable mechanism — a
per-workspace transaction-scoped advisory lock to serialize appends — is the simplest correct way to keep
the chain linear under concurrency (the rejected alternative, optimistic retry on a unique
`(workspace_id, seq)` collision, adds a retry loop and a partial-failure surface for no benefit at this
scale). Complexity Tracking is therefore not applicable.
