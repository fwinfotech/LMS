# Implementation Plan: API Client — Typed Transport, Auth/Refresh Bridge & Offline Queue

**Branch**: `021-api-client` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/021-api-client/spec.md`

## Summary

Build `@novaflow/api-client` — the framework-agnostic client foundation reused by web + mobile over the
already-built sync-server REST/CRDT API. It implements frontend-constitution Articles 1 (envelope
discipline), 2 (auth display-only + REFRESH-ONCE), and 4 (offline-first idempotent writes), as one new
package under `packages/api-client`, with no server change. Four cohesive slices:

1. **Typed transport (Article 1 plumbing)** — a `Transport` port (`send(HttpRequest) → HttpResponse`) with
   a production `FetchTransport` over the platform `fetch` (browser + RN), and a programmable `FakeTransport`
   + envelope helpers for tests. The transport resolves on 4xx/5xx and only rejects on a genuine transport
   failure; the client maps that to `NETWORK_ERROR`.
2. **Typed client + error mapping (Article 1)** — `NovaFlowClient`: typed methods over the health, node,
   edge, NovaQL, and CRDT routes that unwrap `.data` from `{ data, meta }`, return `undefined` on
   204/empty, and map `{ error: { code } }` onto a typed `ApiError` (with a `position` `{ line, column }`
   for `PARSE_ERROR`). Every POST stamps an `Idempotency-Key`, generated per request unless the caller
   supplies a stable one (the offline queue does).
3. **Auth/refresh bridge (Article 2 — REFRESH-ONCE)** — an `AuthProvider` port the client reads the active
   principal from and stamps as dev-auth headers (`x-account-id`/`x-workspace-id`/`x-role` + optional
   bearer). On a 401 the client refreshes **exactly once** and retries **exactly once**, reusing the
   already-generated `Idempotency-Key`; a `MemoryAuthProvider` single-flights `refresh()` so concurrent
   401s share one refresh call.
4. **Offline mutation queue (Article 4 — IDEMPOTENT-REPLAY)** — an `OfflineMutationQueue` over a
   `KeyValueStore` port (in-memory default) that dedups on enqueue by natural `key`, replays each mutation
   through the typed client carrying that key as the `Idempotency-Key`, classifies outcomes (ok/retry/drop),
   is re-entrant-safe, and survives restart.

**Technical approach**: one new package, zero server change. Hexagonal boundaries everywhere — `Transport`,
`AuthProvider`, `KeyValueStore`, `IdGenerator` are all ports, so the whole client is testable in the node
env with no network or DOM. The two named safety invariants — **REFRESH-ONCE** and **IDEMPOTENT-REPLAY** —
each get their own invariants-project test file, and the production `FetchTransport` is additionally proven
against a real `node:http` socket.

## Technical Context

**Language/Version**: TypeScript (strict) targeting the node, browser, and React Native runtimes, per the
locked stack. No React/DOM dependency — this is a pure logic package.

**Primary Dependencies**: None at runtime beyond the platform `fetch` and `crypto.randomUUID` (both
optional-injected behind ports). Wire types are kept independent of the server packages (`src/types.ts`
mirrors `apps/sync-server/src/routes.ts` shapes) so the client builds standalone. Build via `tsup`
(`tsup.config.ts`), typecheck via `tsc --noEmit`, lint via `eslint`. The client's typed methods target the
existing sync-server routes from epics 003/007/009 (health, nodes, edges, NovaQL query, CRDT
docs/ops/history/restore) — consumed, not modified.

**Storage**: No database. Durable CLIENT state (the offline mutation queue) persists through a
`KeyValueStore` port — `MemoryKeyValueStore` is the default; the web app backs it with `localStorage` and
React Native with `AsyncStorage` (in the consuming epics). Keeping it a port is what lets the queue be
tested deterministically in the node env (RN has no `localStorage`).

**Testing**: Vitest projects — `unit` (`client.unit.test.ts`, `errors.unit.test.ts` over the
`FakeTransport`), `integration` (`client.integration.test.ts` against a real `node:http` server over a
socket — proving URL building, header propagation, JSON parse, envelope unwrap, and error mapping
end-to-end), and `invariants` (the two named invariants — see Constitution Check below). The package ships
`src/test-support.ts` (`FakeTransport`, `ok`/`created`/`noContent`/`errEnvelope`) for the unit/invariant
suites.

**Target Platform**: Browser (web SPA), React Native (mobile), and Node (tests) — the package is
runtime-agnostic and ships ESM via `tsup`.

**Project Type**: Shared logic package in the NovaFlow monorepo (`packages/api-client`) consumed by the
client apps (`apps/web`, `apps/mobile`) in later epics.

**Performance Goals**: No per-epic latency target — the client adds a thin wrapper over `fetch`. The
exactly-once and refresh-once paths are O(1) per request; the queue flush is O(n) over pending mutations in
a stable replay order. No measurable overhead beyond a single JSON parse + header merge per call.

**Constraints**: Unwrap `.data` on every success; map `{ error: { code } }` to a typed `ApiError` (never a
raw envelope or bare throw); a 401 triggers **exactly one** refresh + retry, never a loop; unsafe writes
carry an `Idempotency-Key` generated once per logical request; offline mutations replay to **exactly one**
server effect; auth is display-only (server is the sole authority); the package stays framework-agnostic.

**Scale/Scope**: One new package; ~10 source modules (transport, client, auth, errors, ids, storage,
offline-queue, types, index, test-support) plus 5 test files. No migration, no server route, no React.

## Constitution Check

*GATE: re-checked after design below. All touched principles PASS.*

- **VI. Idempotency & exactly-once** — PASS. POSTs carry an `Idempotency-Key` generated **once** before the
  refresh-retry loop (`client.ts` `request`), so a refresh-retry reuses the same key and never becomes a
  second effect. The unsafe-write methods (`createNode`/`createEdge`/`commitOp`) accept an optional
  `{ idempotencyKey }` so a caller can supply a stable key. The `OfflineMutationQueue` dedups on enqueue by
  natural `key` (`offline-queue.ts` `enqueue`) and replays each mutation carrying that key as the
  `Idempotency-Key` (`clientSender`), so a replay after a *dropped ack* produces exactly one effect. The
  named invariant **IDEMPOTENT-REPLAY** is proven by
  `packages/api-client/src/offline-queue.invariant.test.ts` (dedup-on-enqueue, replay-after-dropped-ack =
  one effect, survives restart, poison-drop).
- **IX. API & error discipline** — PASS. The client unwraps `.data` from the `{ data, meta }` envelope and
  returns `undefined` on 204/empty (`client.ts` `request`); it maps every `{ error: { code, message,
  details } }` onto a typed `ApiError` with an unknown code falling back to `INTERNAL` (`errors.ts`
  `apiErrorFromEnvelope`), exposes a 1-based `position` `{ line, column }` for `PARSE_ERROR`
  (`ApiError.position`), and maps transport failures to `NETWORK_ERROR` (`networkError`). A 401 triggers
  exactly one refresh + retry, never a loop. The named invariant **REFRESH-ONCE** is proven by
  `packages/api-client/src/auth.invariant.test.ts` (401→one refresh/one retry, persistent 401→throws no
  loop, no-creds→no retry, concurrent single-flight).
- **X. Clean / hexagonal architecture** — PASS. The client logic lives in a framework-agnostic package
  reused by web + mobile (not duplicated per platform), with no infrastructure dependency baked in:
  `Transport`, `AuthProvider`, `KeyValueStore`, and `IdGenerator` are all ports, so the whole client is
  testable with fakes in the node env. Cross-module use goes through these ports, never a back-edge. Strict
  TypeScript throughout; wire types are kept independent of the server packages so the package builds
  standalone.

Touched at the boundary (mirrored, not owned here):

- **II. Multi-tenancy — workspace isolation** — the client makes workspace context *explicit on every
  request* by stamping `x-workspace-id` from the active `AuthState` (`auth.ts` `authHeaders`). The server
  enforces isolation; cache-purge-on-workspace-switch is the consuming web/mobile epic's responsibility
  (frontend Article 3), not this package's.
- **III. Authorization — node/edge RBAC** — auth on the client is display-only (`auth.ts` doc): the decoded
  role only gates UI affordances in the consuming apps; the server is the sole authority. This package
  carries the principal and refreshes it; it makes no authorization decision.
- **IV. CRDT correctness** — the client never invents Yjs ops by hand; collaborative edits stay binary over
  the base64 op endpoints (`commitOp`/`listOps`/`loadDoc`). It is a transport for ops, not a CRDT
  implementation.

Not touched by this epic (no gate impact): I Graph integrity (no graph mutation logic here — the client is
a transport over the existing graph routes), V Temporal/append-only (no audit/history mutation; it only
reads history/restore routes), VII Sandbox & egress (no untrusted code execution), VIII Privacy & E2EE (no
E2EE data path in this foundation).

## Project Structure

### Documentation (this feature)

```text
specs/021-api-client/
├── spec.md              # Feature spec (as-built, backfilled 2026-06-20)
├── plan.md              # This file
└── tasks.md             # As-built task list
```

(No research.md / data-model.md / contracts/ needed: no open research question and no new server contract —
the wire shapes mirror the existing `apps/sync-server/src/routes.ts` and live in `src/types.ts`.)

### Source Code (repository root) — real monorepo paths

```text
packages/api-client/
├── package.json                              # NEW: @novaflow/api-client (private ESM; tsup build,
│                                             #   tsc typecheck, eslint lint)
├── tsconfig.json                             # NEW: strict TS config for the package
├── tsup.config.ts                            # NEW: ESM bundle config
└── src/
    ├── transport.ts                          # NEW: Transport port + HttpRequest/HttpResponse +
    │                                         #   FetchTransport (binds fetch to globalThis)
    ├── client.ts                             # NEW: NovaFlowClient — typed methods + buildUrl + the
    │                                         #   request pipeline (unwrap .data, 204/empty → undefined,
    │                                         #   Idempotency-Key once-per-request, 401 → REFRESH-ONCE)
    ├── auth.ts                               # NEW: AuthState/AuthProvider, authHeaders (dev-auth
    │                                         #   stamping), MemoryAuthProvider (single-flighted refresh)
    ├── errors.ts                             # NEW: ApiError (code/status/details + position),
    │                                         #   apiErrorFromEnvelope, networkError, isApiError
    ├── offline-queue.ts                      # NEW: OfflineMutationQueue (dedup enqueue, flush
    │                                         #   ok/retry/drop, re-entrancy guard), outcomeForError,
    │                                         #   clientSender (replays w/ key as Idempotency-Key)
    ├── storage.ts                            # NEW: KeyValueStore port + MemoryKeyValueStore
    ├── ids.ts                                # NEW: IdGenerator port + uuidGenerator (crypto.randomUUID
    │                                         #   w/ robust fallback)
    ├── types.ts                              # NEW: wire types mirroring routes.ts (ApiErrorCode,
    │                                         #   GraphNode/Edge, QueryResult, DocState, StoredOp, …)
    ├── index.ts                              # NEW: public barrel (client/auth/errors/transport/
    │                                         #   storage/offline-queue/ids + wire types)
    ├── test-support.ts                       # NEW: FakeTransport + ok/created/noContent/errEnvelope
    ├── client.unit.test.ts                   # NEW [unit]: envelope unwrap, header/URL stamping,
    │                                         #   Idempotency-Key on POST, error mapping, 204 handling
    ├── errors.unit.test.ts                   # NEW [unit]: code mapping, unknown→INTERNAL, position
    ├── client.integration.test.ts           # NEW [integration]: FetchTransport vs a real node:http
    │                                         #   socket — end-to-end envelope + error mapping
    ├── auth.invariant.test.ts               # NEW [invariants]: NAMED — REFRESH-ONCE
    └── offline-queue.invariant.test.ts      # NEW [invariants]: NAMED — IDEMPOTENT-REPLAY

docs/
└── novaflow-frontend-roadmap.md             # NEW: the web+mobile build roadmap (frontend constitution
                                             #   Articles 1-7, rows 021-030); 021 is this feature's row

pnpm-lock.yaml                                # CHANGED: workspace wiring for the new package
```

**Structure Decision**: One new shared package (`packages/api-client`) in the existing NovaFlow monorepo —
no new app, no server change, no migration. Everything is reached through ports (`Transport`,
`AuthProvider`, `KeyValueStore`, `IdGenerator`) so the package is fully testable in the node env and reused
unchanged by web and mobile (Principle X — shared core, thin shells). The roadmap doc
(`docs/novaflow-frontend-roadmap.md`) is added in the same commit to record the frontend constitution and
the client build order that this feature heads.

## Complexity Tracking

No constitutional deviations. This epic is a single new framework-agnostic package built entirely on ports;
it introduces no new server route, no migration, no React/DOM dependency, and no new architectural pattern
beyond the standard hexagonal boundary the constitution already mandates. Complexity Tracking is therefore
not applicable.
