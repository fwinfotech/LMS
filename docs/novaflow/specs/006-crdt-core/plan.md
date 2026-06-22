# Implementation Plan: CRDT Core — Yjs adapter, op-log, snapshots, scalar LWW

**Branch**: `006-crdt-core` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/006-crdt-core/spec.md`

**Note**: As-built plan, backfilled 2026-06-20 from the merged code on `main` (commit
`b9c442b`). It describes what `packages/crdt` actually is, not an aspiration.

## Summary

`@novaflow/crdt` is the collaborative content engine of NovaFlow — the convergence spine the whole
real-time product inherits (PRD §3, §5.2, §5.3). It delivers three independently testable capabilities over
already-built database tables (`crdt_ops`, `crdt_snapshots` from the database foundation):

1. **A swappable Yjs adapter (P1)** — `yjs-adapter.ts` wraps Yjs behind a thin internal surface so the
   engine can be replaced (PRD §3). Collaborative content (rich text, checklists, board layout, doc bodies)
   lives in `CrdtDoc`s; mutations are run inside one transaction and captured as a single binary `Update`
   via `captureUpdate`; `createDoc` / `applyUpdate` / `encodeState` / `encodeStateVector` / `mergeUpdates` /
   `diffUpdate` round out delta-sync and snapshotting. The **CONVERGENCE** invariant proves two offline
   edits merge to a union with no lost/duplicated data, order-independent.
2. **An append-only op log + fast load with snapshots (P1)** — `op-log.ts` defines the `OpLogStore` port
   (`append` / `listOps(sinceSeq)` / `latestSnapshot` / `saveSnapshot`) and the pure client-side
   `boundLocalLog`; `pg-op-log.ts` is the Postgres adapter (server-assigned `server_seq`, per-doc Lamport
   via `MAX(lamport)+1`, `bytea` marshalling, idempotent snapshot upsert, never an UPDATE/DELETE on
   `crdt_ops`). `crdt-service.ts` (`CrdtService`) does `load` = latest snapshot + ops-since (compaction on
   the *load* path, fast load), `commit` (+ periodic `snapshotEvery`), and `snapshot`. The **RECONSTRUCT**
   invariant proves `load == full replay == live` and that snapshotting keeps full op history (time-travel).
3. **A scalar LWW register (P1)** — `scalar.ts` resolves single-valued node/edge metadata (status, assignee,
   due) by Lamport → server-seq → client-id, pure and order-independent (`resolveScalar` / `compareScalar`).

**Technical approach**: one new leaf package, `packages/crdt`, with no infrastructure dependency in its
domain logic — the engine talks to persistence only through the `OpLogStore` port (hexagonal, Principle X).
Yjs is reached only through the adapter so it stays swappable. The two named safety invariants ship inside
the package as `convergence.invariant.test.ts` and `reconstruct.invariant.test.ts`.

## Technical Context

**Language/Version**: TypeScript (strict, per `tsconfig.base.json`) targeting Node 20, ESM-only. `types:
["node"]`.

**Primary Dependencies**: `yjs@^13.6.20` (collaborative-content CRDT, used ONLY through the adapter so it
stays swappable — PRD §3); `@novaflow/database` (the `Pool` type for `PgOpLogStore`, and
`@novaflow/database/testing` — `createTestPool` / `applyMigrations` / `resetDatabase` / `hasTestDb` — for
DB-backed suites); `@novaflow/shared-kernel` (`uuidv7` for doc ids in tests). Build via `tsup` (ESM, dts,
sourcemap, `target: node20`).

**Storage**: PostgreSQL via the raw `pg` `Pool`. Reads/writes the **already-existing** append-only `crdt_ops`
(`server_seq bigserial`, `workspace_id`, `doc_id`, `op bytea`, `lamport bigint`, `client_id`, `created`) and
`crdt_snapshots` (`(doc_id, version)` PK, `state bytea`, `created`) tables, plus their `crdt_ops_doc_idx` /
`crdt_ops_ws_idx` indexes and the `crdt_ops_append_only` UPDATE/DELETE-blocking trigger. **This feature adds
no migration** — those tables and the trigger are created by the database-foundation feature
(`@novaflow/database` migrations `0001_init` + `0002_append_only`) and consumed here.

**Testing**: Vitest projects — `unit` (`scalar.unit.test.ts` LWW ordering/order-independence;
`op-log.unit.test.ts` `boundLocalLog`), `integration` (`crdt-service.integration.test.ts` commit→load and
`snapshotEvery` against `TEST_DATABASE_URL`), `invariants` (`convergence.invariant.test.ts` — in-memory, no
DB; `reconstruct.invariant.test.ts` — DB-backed). DB-backed suites use `describe.skipIf(!hasTestDb)` and
skip cleanly when `TEST_DATABASE_URL` is unset. 55 tests green at merge.

**Target Platform**: Node 20 server-side (the convergence primitives and scalar register are pure and also
run in any JS runtime; a dedicated browser-safe subpath is a *later* feature, `025-crdt-browser`, not this
one).

**Project Type**: Library — a framework-agnostic domain package under `packages/*`, consumed by the
sync-server and clients. No app, no route, no UI in this feature.

**Performance Goals**: `load` replays only ops *since* the latest snapshot, not the full history — a
long-lived doc loads in time proportional to ops-since-snapshot, not total ops (SC-005). `listOps` is a
single indexed `SELECT ... WHERE doc_id=$1 AND server_seq > $2 ORDER BY server_seq` over `crdt_ops_doc_idx`.

**Constraints**: Merges deterministic and order-independent (Art. IV); the server op log is append-only —
the engine NEVER issues UPDATE/DELETE on `crdt_ops`, GC happens on the load path (snapshot + ops-since) and
on the client (`boundLocalLog`), never by deleting server ops (Art. V); collaborative edits stay binary and
are never hand-written (Art. IV); domain logic has no framework/infrastructure dependency (Art. X).

**Scale/Scope**: One package, 8 source files (~480 LOC) + 5 test files. No app changes, no route, no
migration, no UI.

## Constitution Check

*GATE: re-checked against the merged code. All touched principles PASS.*

- **IV. CRDT correctness** — PASS. Collaborative content rides Yjs ops behind the `@novaflow/crdt` adapter
  (`yjs-adapter.ts`): `captureUpdate` runs a mutation in one `Y.transact` and captures a single binary
  `Update`, and callers never hand-write ops — exactly the article's "clients never invent ops by hand;
  collaborative edits stay binary." Scalars use an LWW register keyed by Lamport ts with a server-seq
  tiebreak and a client-id final tiebreak (`scalar.ts` `compareScalar`/`resolveScalar`), pure and
  order-independent. Merges are deterministic and order-independent — proven by the named
  **CONVERGENCE** invariant (`packages/crdt/src/convergence.invariant.test.ts`): two offline checklist/text
  edits exchanged in opposite orders converge to a union with nothing lost or duplicated. (The add-wins
  observed-remove *set* CRDT and Conflict Cards named by Art. IV are later features, out of scope here.)
- **V. Temporal & append-only (NON-NEGOTIABLE)** — PASS. `crdt_ops` is the append-only source of truth;
  `PgOpLogStore` only ever INSERTs into it and `listOps`/`latestSnapshot` only SELECT — there is no UPDATE
  or DELETE path against `crdt_ops` anywhere in the package, and the database trigger (from the foundation)
  blocks it at the DB regardless. Compaction is achieved on the *load* path (`CrdtService.load` = latest
  snapshot + ops-since) and on the *client* (`boundLocalLog`), never by deleting server ops, so history
  stays the source of truth for time-travel. Proven by the named **RECONSTRUCT** invariant
  (`packages/crdt/src/reconstruct.invariant.test.ts`): `load(snapshot + ops-since)` equals a full replay
  equals the live doc, and snapshotting leaves the full op log intact (`listOps` count unchanged).
- **X. Clean / hexagonal architecture** — PASS. The CRDT engine (`CrdtService`, the Yjs adapter, the scalar
  register, `boundLocalLog`) has no infrastructure dependency: persistence is reached only through the
  `OpLogStore` port (`op-log.ts`); `PgOpLogStore` (`pg-op-log.ts`) is the only file that touches `pg`, and
  it depends on the port, not vice-versa. The whole feature is a framework-agnostic package under
  `packages/*` (no Fastify, no React), exported from one `index.ts` barrel for reuse by server and clients.
  Strict TypeScript throughout; tested and gated by the Vitest unit/integration/invariants projects.

Not touched by this feature (no gate impact): I Graph integrity (this package is content/scalars, not
graph nodes/edges — though it provides Art. IV's named invariants the graph relies on), II Multi-tenancy
(every op carries `workspace_id` and the table is workspace-indexed, but no cross-tenant *read* surface is
introduced here — that lands with the op endpoints), III Authorization, VI Idempotency (the op endpoints,
not this package), VII Sandbox, VIII Privacy/E2EE, IX API & error discipline (no HTTP surface in this
feature). The append-only DB trigger this feature relies on is owned by the database-foundation feature.

## Project Structure

### Documentation (this feature)

```text
specs/006-crdt-core/
├── spec.md              # Feature spec (as-built, backfilled)
├── plan.md              # This file (as-built, backfilled)
└── tasks.md             # As-built task list (backfilled)
```

(No research.md / data-model.md / contracts/: no open research question, the tables are owned by the
database foundation, and there is no HTTP contract in this feature. The data shapes live in the spec's Key
Entities and the package's exported types.)

### Source Code (repository root) — real monorepo paths

```text
packages/crdt/
├── package.json                              # @novaflow/crdt; deps: yjs@^13.6.20, @novaflow/database,
│                                             #   @novaflow/shared-kernel; ESM, tsup build
├── tsconfig.json                             # extends ../../tsconfig.base.json; types: ["node"]
├── tsup.config.ts                            # ESM, dts, sourcemap, target node20; entry src/index.ts
└── src/
    ├── index.ts                              # public barrel: re-exports adapter, op-log port,
    │                                         #   PgOpLogStore, CrdtService, scalar register
    ├── yjs-adapter.ts                        # SWAPPABLE Yjs wrapper: createDoc/applyUpdate/encodeState/
    │                                         #   encodeStateVector/mergeUpdates/diffUpdate/captureUpdate;
    │                                         #   text/list/map accessors; Update = Uint8Array
    ├── op-log.ts                             # OpLogStore port (append/listOps/latestSnapshot/
    │                                         #   saveSnapshot); StoredOp/Snapshot/AppendOpInput types;
    │                                         #   pure boundLocalLog (client bounded history)
    ├── pg-op-log.ts                          # PgOpLogStore: INSERT crdt_ops (server_seq + MAX(lamport)+1),
    │                                         #   SELECT listOps(sinceSeq)/latestSnapshot, upsert snapshot;
    │                                         #   bytea↔Uint8Array marshalling; never UPDATE/DELETE ops
    ├── crdt-service.ts                       # CrdtService: load = snapshot + ops-since (throughSeq);
    │                                         #   commit (+ periodic snapshotEvery); snapshot(encodeState)
    ├── scalar.ts                             # scalar LWW register: compareScalar / resolveScalar
    │                                         #   (lamport → serverSeq → clientId), pure, order-independent
    ├── convergence.invariant.test.ts         # NAMED INVARIANT (Art. IV): offline checklist + text edits
    │                                         #   merge to a union, order-independent, no loss/dup
    ├── reconstruct.invariant.test.ts         # NAMED INVARIANT (Art. V): load == full replay == live;
    │                                         #   snapshot keeps full op history (DB-backed, skipIf)
    ├── crdt-service.integration.test.ts      # DB-backed: commit→load merged doc; snapshotEvery autosnap
    ├── op-log.unit.test.ts                   # boundLocalLog: keep most-recent maxOps; drop ≤ keepAfterSeq
    └── scalar.unit.test.ts                   # resolveScalar: LWW order, ties, order-independence, empty

# Consumed (NOT created by this feature) — owned by the database-foundation feature:
packages/database/src/migrations.ts           # crdt_ops + crdt_snapshots tables, indexes, AND the
                                              #   crdt_ops_append_only UPDATE/DELETE trigger (Art. V)
packages/database/src/testing.ts (exported)   # createTestPool / applyMigrations / resetDatabase / hasTestDb
```

**Structure Decision**: A single new framework-agnostic leaf package, `packages/crdt`, in the existing
NovaFlow monorepo. It owns the CRDT engine end-to-end behind a port; the only infrastructure file is
`pg-op-log.ts`. It creates **no** app, route, UI, or migration — the durable tables and the append-only
trigger are owned by the database-foundation feature and consumed here. This honors Principle X (domain has
no infrastructure dependency; logic lives in a reusable package) and the constitution's "ports before
runtimes" guidance: the `OpLogStore` port admits an in-memory or alternate adapter without touching the
engine.

## Complexity Tracking

No constitutional deviations. The package is a clean hexagonal leaf: domain logic behind an `OpLogStore`
port, Yjs reached only through a swappable adapter, the only infrastructure dependency isolated in
`PgOpLogStore`, and both required safety invariants shipped inside the package. There is no new
architectural pattern, no migration, and no deviation from the locked stack to justify. Complexity Tracking
is therefore not applicable.
