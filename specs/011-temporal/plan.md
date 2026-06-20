# Implementation Plan: Temporal Graph — Time-Travel, Diff & Non-Destructive Restore

**Branch**: `011-temporal` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/011-temporal/spec.md`

## Summary

Make the append-only CRDT op log usable as a time-travel surface for the document layer (PRD §7,
Constitution Art. V). Introduce a new framework-agnostic package `@novaflow/temporal` whose `TemporalService`
sits over the existing `OpLogStore` port and:

1. **As-of reconstruction (P1)** — `asOfVersion(docId, version)` rebuilds the exact CRDT state after every op
   with `server_seq <= version` by loading the nearest snapshot at-or-before that version (when one exists
   and is not newer than the requested version) and applying only the ops since it; `asOfTimestamp(docId, T)`
   maps a timestamp to the latest `server_seq` whose op `created <= T` and reconstructs that version.
   `history(docId)` exposes the op-log timeline (`serverSeq`, `lamport`, `clientId`, `created`) for scrubbing.
2. **Diff (P2)** — `diffTextDoc` / `diffListDoc` reconstruct both endpoints and compare: text returns
   `{ before, after, changed }`; list returns a value-set `{ added, removed }` ("what changed since").
3. **Non-destructive restore (P1)** — `restoreText` reconstructs the target version's text, then appends a
   NEW op that re-creates that text on top of the current state. It deletes nothing in the log; a no-op
   restore (target equals current) appends nothing and returns `null`. History stays intact and the restore
   is reversible — the headline safety property of Art. V.

To support timestamp time-travel and the timeline, the CRDT op record gains a server-assigned `created`
field: `StoredOp.created` is added and `PgOpLogStore` now selects/normalizes the `crdt_ops.created` column on
`append` and `listOps`. Three HTTP routes are wired in the sync-server (`GET /v1/docs/:docId/history`,
`GET /v1/docs/:docId/at/:version`, `POST /v1/docs/:docId/restore`); restore is authorization-gated on
`node:update`.

**Technical approach**: one new domain package (`packages/temporal`) over the existing `@novaflow/crdt`
adapter and `OpLogStore` port — no new table, no new persistence logic. The only change to `@novaflow/crdt`
is surfacing the already-existing `crdt_ops.created` column on `StoredOp`/`PgOpLogStore`. The sync-server
adds three thin routes. The named safety invariant — **TIME-TRAVEL: as-of reconstructs each historical state;
restore adds an op (history intact, reversible)** — is proven by a new invariants-project test
(`packages/temporal/src/time-travel.invariant.test.ts`).

## Technical Context

**Language/Version**: TypeScript (strict) on Node 20 (sync-server + the new package), per the locked stack.

**Primary Dependencies**: `@novaflow/crdt` (`createDoc`, `applyUpdate`, `captureUpdate`, `text`, `list`,
`encodeState`, the `OpLogStore` port, `StoredOp`, `PgOpLogStore`) — the adapter and op-log this service rides
on; `@novaflow/database` (the `Pool` type + test harness `createTestPool`/`applyMigrations`/`resetDatabase`/
`hasTestDb`); `@novaflow/shared-kernel` (`uuidv7` in tests; `envelope` at the route layer);
`@novaflow/permissions` (`PolicyService.assertCan('node:update')` on restore); Fastify (`apps/sync-server`).
Build via `tsup` (ESM, `dts`, `target: node20`); typecheck via `tsc --noEmit`.

**Storage**: PostgreSQL via the existing `crdt_ops` (append-only, DB-trigger-enforced) and `crdt_snapshots`
tables, read through `PgOpLogStore` (`listOps`, `latestSnapshot`, `append`). **No new table, no migration, no
new persistence logic** — this feature only surfaces the existing `crdt_ops.created` column on the store and
reads via the existing port.

**Testing**: Vitest projects — `unit` (`packages/temporal/src/diff.unit.test.ts` for the pure text/list
diffs; the `created` field added to `packages/crdt/src/op-log.unit.test.ts`), `integration`
(`apps/sync-server/src/temporal-routes.integration.test.ts` drives the history + as-of routes end-to-end
against `TEST_DATABASE_URL`, skipping cleanly when unset), `invariants`
(`packages/temporal/src/time-travel.invariant.test.ts` — the NAMED time-travel safety invariant). DB-backed
tests use `describe.skipIf(!hasTestDb)`.

**Target Platform**: Linux/Node sync-server; the package is platform-agnostic domain logic (no browser/RN
surface in this feature — there is no web/mobile time-travel UI yet).

**Project Type**: Backend domain package (`packages/temporal`) + Fastify API service (`apps/sync-server`)
over the existing CRDT/op-log packages.

**Performance Goals**: As-of reconstruction is snapshot-anchored — it loads the latest snapshot `<= version`
and replays only the ops since it (the same load-path GC strategy the CRDT load already uses), so cost is
bounded by `snapshotEvery` ops, not the full history length. No per-epic latency target beyond that.

**Constraints**: The `crdt_ops` log is append-only (DB triggers block UPDATE/DELETE) — restore MUST be a new
op, never a destructive overwrite (Art. V). Every route returns the `{ data, meta }` envelope; the restore
body is JSON-schema validated (never a 500 on bad input); restore requires `node:update`. Clients never
invent ops by hand — restore captures a Yjs update through `captureUpdate` and appends it as binary.

**Scale/Scope**: One new small package (3 source files + an index + diff + invariant + unit test), a 2-line
addition to `@novaflow/crdt`'s `StoredOp`, an 8-line change to `PgOpLogStore`, and 3 thin routes (~38 lines)
plus a route integration test. No migration, no new dependency beyond workspace packages.

## Constitution Check

*GATE: re-checked after design below. All touched principles PASS.*

- **V. Temporal & append-only (NON-NEGOTIABLE)** — PASS. This is the feature's reason to exist. `crdt_ops`
  is append-only (DB triggers from earlier features); history is the source of truth for time-travel —
  `asOfVersion`/`asOfTimestamp` reconstruct from the log (+ snapshots) and never mutate it. **Restores are
  new ops, never destructive overwrites**: `restoreText` reconstructs the target text and `store.append`s a
  NEW op re-creating it (`temporal-service.ts:87-105`); it deletes/updates nothing, returns `null` for a
  no-op, and leaves earlier versions reconstructable (history intact, reversible). The named invariant
  `packages/temporal/src/time-travel.invariant.test.ts` proves both halves: as-of reconstructs each
  historical state, and after a restore the op count is `previous + 1` while the pre-restore state at v3 is
  unchanged and a forward restore recovers it.
- **IV. CRDT correctness** — PASS. All reconstruction goes through the `@novaflow/crdt` adapter
  (`createDoc` + `applyUpdate` of snapshot state and binary ops). Restore does not hand-craft an op: it
  mutates a doc inside `captureUpdate` (`text.delete` + `text.insert`) and appends the resulting binary
  update, so collaborative edits stay binary over the op path and merges remain deterministic. Diffs read
  field state via the adapter's `text(...).toString()` / `list(...).toArray()`.
- **IX. API & error discipline** — PASS. All three routes return the `{ data, meta }` envelope via
  `envelope(...)` (`routes.ts:200-235`) and are `/v1`-versioned. The `POST /v1/docs/:docId/restore` body is
  validated by a Fastify JSON schema (`required: ['version','clientId']`, `version: integer`,
  `clientId: string`, `additionalProperties: false`) so malformed input is a typed 4xx, never a 500. As-of
  state is returned base64-encoded; restore returns `{ restored: boolean }`.
- **III. Authorization — node/edge RBAC (NON-NEGOTIABLE)** — PASS. Every temporal route resolves an
  authenticated principal via the existing `requirePrincipal`. Restore is a write to the doc's history, so it
  additionally enforces `policy.assertCan(policyPrincipal(p), 'node:update')` (`routes.ts:226`) — the server
  is the sole authority. History and as-of reads require an authenticated principal.
- **X. Clean / hexagonal architecture** — PASS. `TemporalService` is framework-agnostic domain logic in
  `packages/temporal`, depending only on the `@novaflow/crdt` `OpLogStore` port (constructor-injected), never
  on Fastify or `pg` directly. The routes are thin presentation that construct the service from the existing
  `PgOpLogStore`. Strict TypeScript; boundary validation via the route JSON schema. Logic lives in a reusable
  package, not in the app shell.

Not touched by this epic (no gate impact): I Graph integrity (no node/edge model change — doc-layer only),
II Multi-tenancy (no new tenant-scoped read surface beyond the existing op-log routes; restore carries the
principal's `workspaceId` into the append), VI Idempotency, VII Sandbox & egress, VIII Privacy & E2EE. This
epic adds no untrusted code, no E2EE-sensitive path, and no new idempotency surface.

## Project Structure

### Documentation (this feature)

```text
specs/011-temporal/
├── spec.md              # Feature spec (this backfill)
├── plan.md              # This file
└── tasks.md             # As-built task breakdown
```

(No research.md / data-model.md / contracts/ — no open research question, no schema change, and the
op-log/snapshot contracts already exist in `@novaflow/crdt` and the spec's Key Entities.)

### Source Code (repository root) — real monorepo paths (from the 011-temporal diff)

```text
packages/temporal/                                   # NEW package @novaflow/temporal
├── package.json                                     # NEW: deps @novaflow/crdt, /database, /shared-kernel
├── tsconfig.json                                    # NEW: extends ../../tsconfig.base.json, types: [node]
├── tsup.config.ts                                   # NEW: esm, dts, target node20
└── src/
    ├── index.ts                                     # NEW: re-exports TemporalService, diff fns + types
    ├── temporal-service.ts                          # NEW: TemporalService — history, asOfVersion,
    │                                                 #   asOfTimestamp, diffTextDoc, diffListDoc, restoreText
    ├── diff.ts                                       # NEW: diffText (TextDiff), diffArray (ArrayDiff<T>)
    ├── diff.unit.test.ts                             # NEW (unit): diffArray added/removed, diffText changed
    └── time-travel.invariant.test.ts                # NEW (invariants): NAMED safety invariant — as-of
    │                                                 #   reconstruction + non-destructive, reversible restore

packages/crdt/src/
├── op-log.ts                                        # EDIT: add `created: string` to StoredOp (op-log timeline)
├── pg-op-log.ts                                     # EDIT: select/normalize crdt_ops.created on append+listOps
└── op-log.unit.test.ts                              # EDIT: include `created` in the StoredOp test fixture

apps/sync-server/
├── package.json                                     # EDIT: add @novaflow/temporal dependency
└── src/
    ├── routes.ts                                    # EDIT: construct TemporalService; wire 3 routes —
    │                                                 #   GET /v1/docs/:docId/history,
    │                                                 #   GET /v1/docs/:docId/at/:version,
    │                                                 #   POST /v1/docs/:docId/restore (assertCan node:update)
    └── temporal-routes.integration.test.ts          # NEW (integration): history + as-of routes end-to-end

pnpm-lock.yaml                                       # EDIT: lock the new workspace package
```

**Structure Decision**: A NEW domain package `@novaflow/temporal` is created (this feature's time-travel
logic is reusable framework-agnostic domain code, per Principle X), depending only on existing workspace
packages — it adds no third-party runtime dependency and no migration. The only edits outside the new package
are: surfacing the already-existing `crdt_ops.created` column on `@novaflow/crdt`'s `StoredOp`/`PgOpLogStore`
(needed by timestamp time-travel and the timeline), and three thin routes in `apps/sync-server`. Everything
else (op log, snapshots, append-only triggers, the CRDT adapter, the policy service, principal resolution) is
reused unchanged, in line with "shared core, thin shells" and "ports before runtimes."

## Complexity Tracking

No constitutional deviations. The feature adds one domain package over an existing port, surfaces an existing
DB column, and wires three thin routes; it introduces no new table, no migration, no new architectural
pattern, and no untrusted-code path. Complexity Tracking is therefore not applicable.
