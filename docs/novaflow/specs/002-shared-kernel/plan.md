# Implementation Plan: Shared Kernel — Pure Building Blocks Every Layer Inherits

**Branch**: `002-shared-kernel` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/002-shared-kernel/spec.md`

**Status**: Built — as-built plan (backfilled 2026-06-20)

## Summary

Ship `@novaflow/shared-kernel`: the pure, zero-infrastructure building blocks every NovaFlow layer inherits,
in one dependency-free package re-exported from a single barrel. Six concerns, each a small self-contained
module:

1. **Ids (`id.ts`)** — `uuidv7(opts?)`: a hand-rolled UUIDv7 with a 48-bit unix-millisecond prefix (so ids
   are time-sortable and Postgres index locality stays good), version nibble `7`, variant nibble `8`–`b`, and
   an injectable `now`/`random` so id generation is deterministic under test; plus `isUuid` (canonical-UUID
   type-guard). (PRD §5.1.)
2. **Errors (`errors.ts`)** — an abstract `DomainError` (readonly `code` + `httpStatus` + optional `details`,
   `name` set to the subclass) with one concrete subclass per failure mode and a fixed code→status map
   (422/401/403/404/409/429), a `ParseError(message, line, column)` that surfaces position in `details`, and
   `isDomainError` so the HTTP boundary maps a status rather than inventing one. (Art. IX.)
3. **Result (`result.ts`)** — `Result<T,E>` discriminated union with `Ok`/`Err`, `isOk`/`isErr`, `unwrap`
   (value or throw), and `map`.
4. **Clock (`clock.ts`)** — a `Clock` port (`now(): Date`), `systemClock`, and `fixedClock(at)` so code under
   test never reads the wall clock directly.
5. **Lamport / LWW (`lamport.ts`)** — `LamportClock` (`tick`/`observe`/`value`), `compareLamport` (total
   order: lamport then clientId), and `resolveLww(writes)` — the pure, **order-independent** last-write-wins
   resolution the `@novaflow/crdt` scalar registers build on. (PRD §5.3, Art. IV.)
6. **Envelope (`envelope.ts`)** — `envelope(data, meta?)` / `errorEnvelope(code, message, details?, meta?)`
   builders for the uniform `{ data, meta }` / `{ error, meta }` API response shape. (Art. IX.)

**Technical approach**: A single TypeScript-strict package under `packages/shared-kernel`, with **zero
runtime dependencies**, built with `tsup` to ESM + `.d.ts` (target `node20`) and consumed across the
workspace via a `link:` workspace dependency. The public surface is the explicit named re-exports in
`src/index.ts`. The headline safety property — **last-write-wins resolution is order-independent** — is
proven by a dedicated invariant test (`lww.invariant.test.ts`) that enumerates all 24 arrival permutations of
a tie-broken write set; the remaining five modules each ship a colocated `*.unit.test.ts`.

## Technical Context

**Language/Version**: TypeScript (strict), ESM (`"type": "module"`), build target `node20`. The package is
isomorphic — pure logic with no Node- or browser-specific APIs, so it runs identically on the sync-server and
in the browser/RN clients.

**Primary Dependencies**: **None at runtime.** `package.json` declares no `dependencies`. Dev/build tooling
is the workspace-shared `tsup` (build → ESM + dts), `tsc` (typecheck), `eslint` (lint), and `vitest` (tests),
inherited from the monorepo root. This is the leaf of the dependency graph — every other package depends on
it, it depends on no other `@novaflow/*` package.

**Storage**: None. The kernel touches no database, no filesystem, no network. (`uuidv7` produces ids the
database layer stores, but the kernel itself does no I/O.)

**Testing**: Vitest `unit` project — colocated unit suites `id.unit.test.ts`, `errors.unit.test.ts`,
`result.unit.test.ts`, `lamport.unit.test.ts`; plus the `invariants` project — `lww.invariant.test.ts` (the
named convergence invariant, 24 permutations). No DB-backed integration tests (nothing to integrate against).

**Target Platform**: Universal — Node (sync-server) and browser/React Native (clients). The package is the
shared vocabulary all of them import.

**Project Type**: Pure library package within the NovaFlow pnpm + Turborepo monorepo. No app, no route, no
migration.

**Performance Goals**: All operations are O(1) or O(n) over a small in-memory set. `resolveLww` is a single
linear fold over the write set. No latency target beyond "trivially fast"; the only correctness-relevant
property is `resolveLww`'s order-independence (the named invariant).

**Constraints**: Zero runtime dependencies; strict TypeScript; pure (no infrastructure / no I/O); single
barrel export; deterministic under injected time/randomness; the LWW resolution MUST be order-independent.

**Scale/Scope**: 6 source modules + 1 barrel, 4 unit suites + 1 invariant suite, package/build config. Tiny
surface, maximal blast radius — 13 workspace consumers import it.

## Constitution Check

*GATE: re-checked against the as-built code. All touched principles PASS.*

- **IV. CRDT correctness** — PASS. The kernel ships the scalar LWW primitive the whole CRDT story rests on:
  `compareLamport` is a total order (higher `lamport`, then `clientId`), and `resolveLww` folds a write set
  to a single deterministic winner. The named safety invariant —
  `packages/shared-kernel/src/lww.invariant.test.ts`, "CONVERGENCE: LWW resolution is order-independent" —
  enumerates all 24 permutations of a tie-broken 4-write set and asserts the identical winner each time, and
  asserts `resolveLww([])` is `undefined`. The constitution's server-seq tiebreak is applied downstream in
  `@novaflow/crdt`; this package owns only the pure, order-independent resolution it builds on. Clients never
  invent ops by hand — they reuse this primitive.
- **IX. API & error discipline** — PASS. The kernel defines the machine-readable error taxonomy
  (`DomainError` with stable `code` + `httpStatus`, one subclass per failure mode mapping to
  422/401/403/404/409/429) and the `{ data, meta }` / `{ error, meta }` envelope builders, so the API
  boundary maps a domain failure to a precise status and never invents a 500 for bad input. `ParseError`
  carries precise `line`/`column` so parser errors point at the offending position. `isDomainError` lets
  presentation narrow and read `code`/`httpStatus` rather than guessing. `errors.unit.test.ts` asserts every
  code→status pair, the `name`=constructor-name property, the `ParseError` position, and the `isDomainError`
  guard.
- **X. Clean / hexagonal architecture** — PASS. This *is* the domain-with-no-infrastructure-dependency leaf:
  zero runtime dependencies, no database, no HTTP, pure framework-agnostic logic that web, mobile, and the
  server all reuse — exactly the "logic lives in framework-agnostic packages reused by web and mobile"
  mandate. Strict TypeScript throughout; the `Clock` port and the `Result` type are the seams higher layers
  inject against. The single `index.ts` barrel is the package's only public surface.

Not touched by this feature (no gate impact): I Graph integrity (the kernel defines no node/edge model — it
provides the id/error/envelope primitives the graph layer uses), II Multi-tenancy, III Authorization, V
Temporal/append-only, VI Idempotency, VII Sandbox & egress, VIII Privacy & E2EE. The kernel supplies
primitives several of those layers build on (e.g. `uuidv7` for idempotency keys and append-only op ids,
`isUuid` for boundary validation), but it enforces none of those invariants itself.

## Project Structure

### Documentation (this feature)

```text
specs/002-shared-kernel/
├── spec.md              # Feature spec (as-built, backfilled)
├── plan.md              # This file (as-built, backfilled)
└── tasks.md             # As-built task list (backfilled)
```

(No research.md / data-model.md / contracts/: no open research question, no persisted schema, and no HTTP
contract — the package's "contract" is its typed barrel exports.)

### Source Code (repository root) — real monorepo paths

```text
packages/shared-kernel/
├── package.json                       # @novaflow/shared-kernel: private, ESM, exports ./dist;
│                                       #   scripts typecheck/lint/build; ZERO runtime dependencies
├── tsconfig.json                      # extends ../../tsconfig.base.json, include ["src"]
├── tsup.config.ts                     # entry src/index.ts → ESM + dts, clean, sourcemap, target node20
└── src/
    ├── id.ts                          # uuidv7(opts?) (48-bit ms prefix, v7+variant nibbles, injectable
    │                                   #   now/random), randomHex helper, isUuid type-guard (UUID_RE)
    ├── id.unit.test.ts                # well-formed v7 (version+variant), 5000-unique, time-sortable,
    │                                   #   isUuid rejects non-uuids
    ├── errors.ts                      # ErrorCode union; abstract DomainError (code/httpStatus/details/
    │                                   #   name); 10 concrete subclasses w/ fixed status map; ParseError
    │                                   #   (line,col → details); isDomainError guard
    ├── errors.unit.test.ts            # code+status per subclass, name=ctor, ParseError line/col/details,
    │                                   #   isDomainError false for plain Error
    ├── result.ts                      # Result<T,E>; Ok/Err; isOk/isErr; unwrap (value or throw); map
    ├── result.unit.test.ts            # Ok carries value, Err throws on unwrap, map transforms/passes-through
    ├── clock.ts                       # Clock port (now(): Date); systemClock; fixedClock(at)
    ├── lamport.ts                     # LamportTimestamp; LamportClock (tick/observe/value); compareLamport
    │                                   #   (lamport then clientId); LwwWrite<T>; resolveLww (order-indep fold)
    ├── lamport.unit.test.ts           # tick monotonic, observe advances past remote, compareLamport order
    ├── lww.invariant.test.ts          # ★ NAMED INVARIANT — CONVERGENCE: resolveLww identical across all 24
    │                                   #   permutations; undefined for empty set (Art. IV)
    ├── envelope.ts                    # Meta; DataEnvelope/ErrorEnvelope/ErrorBody; envelope/errorEnvelope
    └── index.ts                       # barrel: named re-exports of clock, envelope, errors, id, lamport,
                                        #   result (the package's entire public surface)

pnpm-lock.yaml                         # workspace link entry for @novaflow/shared-kernel (2 lines added)
```

**Structure Decision**: A single pure library package — the leaf of the monorepo dependency graph. No app,
no route, no migration, no new architectural pattern. Each of the six concerns is its own small module with a
colocated test; `index.ts` is the only public surface. The package builds to ESM + `.d.ts` via `tsup` and is
consumed by every domain package and the sync-server through a pnpm `link:` workspace dependency
(`pnpm-lock.yaml`), in line with Principle X (logic in framework-agnostic packages reused by web, mobile, and
server).

## Complexity Tracking

No constitutional deviations. The package introduces zero runtime dependencies, no infrastructure, and no new
architectural pattern — it is the pure-domain leaf every other layer inherits. The one deliberate, low-risk
choice (a hand-rolled `uuidv7` rather than an external uuid library) is to keep time/randomness injectable for
deterministic tests and to keep the dependency count at zero; it is documented in the spec Assumptions, not a
constitutional deviation. Complexity Tracking is therefore not applicable.
