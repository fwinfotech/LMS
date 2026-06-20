# Implementation Plan: Rule-Based Notification Engine

**Branch**: `015-notifications` | **Date**: 2026-06-20 (as-built backfill) | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/015-notifications/spec.md`

## Summary

Ship the pure decision core for NovaFlow notifications (PRD §9.2, the #1 real-world notification pain):
given one notification event, one user's routing rules, and the current time, decide whether to deliver
now, batch into a digest, or defer past quiet hours — and record a human-readable `reasons[]` trace of
*why* that action fired. The whole feature is one framework-agnostic domain package,
`@novaflow/notifications`, exporting a single decision function `decide(event, rules, now)` plus three
UTC time helpers (`isWithinQuietHours`, `nextOccurrenceOfHour`, `quietHoursEnd`).

**Technical approach**: a single source file `packages/notifications/src/rules.ts` holds the entire
domain: the `NotificationEvent` / `UserRules` / `QuietHours` / `Decision` types and the `decide` function
with a strict precedence — urgent bypass → quiet-hours defer → digest batch → immediate deliver, first
match wins and returns. There is no class, no port, no I/O, no clock read: `now` is an injected argument
and all hour math is UTC (`getUTC*` / `Date.UTC`), which is exactly what makes the engine deterministic
and lets the named **NOTIFY** invariant assert "identical inputs → identical decision". The wrap-around
quiet-window classification (`isWithinQuietHours`, end-exclusive, may span midnight) is the trickiest
correctness surface and is covered both by the invariant and by a focused unit suite. The package sends
nothing and persists nothing — delivery, scheduling, and the durable queue are the caller's job.

## Technical Context

**Language/Version**: TypeScript (strict, per `tsconfig.base.json`), ESM (`"type": "module"`), build
target `node20`. No framework — this is a pure domain package consumed by Node and browser callers alike.

**Primary Dependencies**: None at runtime. `package.json` declares `@novaflow/shared-kernel`
(`workspace:*`) as a dependency for stack consistency, but the implementation imports nothing from it —
`rules.ts` is self-contained (only the standard `Date`). Dev/build tooling: `tsup` (bundle + `dts`),
`tsc` (`typecheck`), `eslint` (`lint`), Vitest (tests) — all inherited from the monorepo root.

**Storage**: None. The package is a pure function with no database, no migration, no persistence, and no
`workspace_id` of its own. The constitution's "durable notification queue must use a persistent/shared
store" requirement applies to the *delivery* layer that consumes this engine, not to this decision core.

**Testing**: Vitest projects — `invariants` (the named **NOTIFY** suite,
`packages/notifications/src/notifications.invariant.test.ts`: digest-batch, quiet-hours-defer,
urgent-bypass, and determinism) and `unit` (`packages/notifications/src/rules.unit.test.ts`:
`isWithinQuietHours` inside/outside/end-exclusive boundary, and `nextOccurrenceOfHour` today/tomorrow
roll). No `integration` project is needed: there is no DB, no route, no I/O to integrate.

**Target Platform**: Platform-agnostic library — runs unchanged in the Node sync-server and in the
browser/RN clients. Bundled ESM with type declarations via `tsup`.

**Project Type**: Domain package (`packages/*`) in the NovaFlow Turborepo/pnpm monorepo. No app, no
service, no route is added by this feature.

**Performance Goals**: `decide` is O(1) — a handful of branch comparisons and at most two `Date`
constructions. No perf target beyond "constant-time, allocation-light"; there is no I/O to bound.

**Constraints**: Pure and deterministic (no ambient clock, no mutation, no I/O); UTC-only time math; end
hour exclusive; windows may wrap midnight; the precedence order is fixed (urgent → defer → batch →
deliver); every `Decision` carries a non-empty `reasons[]` trace (explainability is a hard requirement,
not a nicety).

**Scale/Scope**: Tiny, sharp surface — one exported function, three helpers, four types, two test files.
130 LOC of implementation (`rules.ts`). No new app, no migration, no route, no client wiring.

## Constitution Check

*GATE: re-checked against the as-built code. All touched principles PASS.*

- **I. Graph integrity & invariants (NON-NEGOTIABLE)** — PASS. This feature ships a named safety-invariant
  test — the trust spine — proving the property it claims: the **NOTIFY** suite
  (`packages/notifications/src/notifications.invariant.test.ts`) asserts a digest batches a normal event
  to the digest hour, quiet hours defer a non-urgent event to the window end, urgent bypasses quiet hours,
  and identical inputs yield a deeply-equal decision. The package does not touch the graph store (no nodes,
  no edges), so it adds no graph denormalization risk; its invariant guards the *decision* property, which
  is the safety property this feature is responsible for.
- **IX. API & error discipline** — PASS. This is the article the commit title cites. The engine never
  produces an ambiguous or unexplained outcome: every `Decision` carries a machine-and-human-readable
  `reasons[]` trace ("why it fired"), and `decide` returns a typed `Decision` for every well-formed input
  rather than throwing — the discipline of precise, explainable, typed results that Art. IX demands of a
  decision surface. It introduces no HTTP route or error envelope of its own (it is a pure core), so the
  `{ data, meta }` / `/v1` / `Idempotency-Key` aspects of IX are the consuming API layer's concern, not
  this package's.
- **X. Clean / hexagonal architecture** — PASS. The decision logic lives in a framework-agnostic domain
  package (`@novaflow/notifications`) with zero infrastructure dependency — no Fastify, no `pg`, no React,
  no ambient clock; `now` is injected. It is reusable unchanged by both the Node server and the web/mobile
  clients (shared core, thin shells), and it is written in strict TypeScript with exhaustive typed inputs
  (`Importance`, `Channel`, `QuietHours`, `UserRules`) and gated by the suite. Domain has no back-edge to
  infrastructure: the package sends/persists nothing and exposes only the pure function and its helpers.

Not touched by this feature (no gate impact): II Multi-tenancy (no `workspace_id`, no rows — isolation is
the consuming layer's concern), III Authorization (no protected action, no role), IV CRDT correctness
(no collaborative ops), V Temporal/append-only (no `crdt_ops`/`audit_log` writes), VI Idempotency (no
unsafe write surface; determinism here is a *function* property, not an exactly-once write key), VII
Sandbox & egress (no untrusted code, no network), VIII Privacy & E2EE (no personal-data subgraph, no
E2EE-sensitive path). This pure core deliberately has no persistence, no tenant column, and no route; the
durability/isolation requirements land on the delivery layer that will consume it, tracked separately.

## Project Structure

### Documentation (this feature)

```text
specs/015-notifications/
├── spec.md              # Feature spec (as-built backfill)
├── plan.md              # This file (as-built backfill)
└── tasks.md             # As-built task list (backfill)
```

(No research.md / data-model.md / contracts/ exist or are needed: there was no open research question,
no schema, and no external contract — the data shapes are the TypeScript interfaces in `rules.ts` and the
behavior is captured by the invariant + unit suites.)

### Source Code (repository root) — real monorepo paths

```text
packages/notifications/
├── package.json                              # @novaflow/notifications: private ESM domain package;
│                                             #   scripts typecheck/lint/build (tsup); declares
│                                             #   @novaflow/shared-kernel dep (not imported by src)
├── tsconfig.json                             # extends ../../tsconfig.base.json, includes src
├── tsup.config.ts                            # ESM bundle, dts, sourcemap, clean, target node20
└── src/
    ├── index.ts                              # public surface: export * from './rules'
    ├── rules.ts                              # THE FEATURE — types + decide() + 3 UTC helpers:
    │                                         #   Channel, Importance, NotificationEvent, QuietHours,
    │                                         #   UserRules, Decision; isWithinQuietHours (wrap-around,
    │                                         #   end-exclusive), nextOccurrenceOfHour, quietHoursEnd,
    │                                         #   decide (urgent→defer→batch→deliver, reasons[] trace)
    ├── notifications.invariant.test.ts       # NAMED SAFETY INVARIANT — "NOTIFY": batch-to-digest,
    │                                         #   defer-past-quiet-hours, urgent-bypass, determinism
    └── rules.unit.test.ts                    # unit: isWithinQuietHours (inside/outside/end-exclusive),
                                              #   nextOccurrenceOfHour (today/tomorrow roll)
```

**Structure Decision**: A single new domain package, `packages/notifications`, was created. The entire
feature — types, decision function, and helpers — lives in one file, `src/rules.ts`, re-exported by
`src/index.ts`. No app, service, route, migration, or client wiring was added: this is the pure decision
core only, in line with Principle X (logic in a framework-agnostic package, reusable by web and mobile)
and the spec's "decides what/when, does not deliver" boundary. The `@novaflow/shared-kernel` dependency is
declared for monorepo consistency but is currently unused by the implementation, which depends only on the
standard `Date`.

## Complexity Tracking

No constitutional deviations. The feature is a single pure function with three helpers and no
infrastructure: no new architectural pattern, no migration, no port, no back-edge. The one notable item —
`@novaflow/shared-kernel` is declared in `package.json` but not imported by `src/` — is a harmless,
consistency-only dependency, not a complexity or a deviation. Complexity Tracking is therefore not
applicable.
