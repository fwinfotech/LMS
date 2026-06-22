# Implementation Plan: Conflict Cards for Unresolvable Scalar Merges

**Branch**: `010-offline-conflict` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/010-offline-conflict/spec.md`

**Note**: As-built plan, backfilled 2026-06-20 from the merged code on `main` (commit
`74aa2bc` — "010-offline-conflict: Conflict Cards for unresolvable scalar merges"). It describes what was
actually built, not an aspiration.

## Summary

Close the silent-data-loss path for offline scalar races. NovaFlow's scalar registers are last-write-wins
(`@novaflow/crdt` `resolveScalar`: Lamport ts, server-seq tiebreak, client-id final tiebreak), which
converges every replica but, for a class of fields, would silently discard a human decision when two people
set the same node's field to different values offline. The constitution (Art. IV) requires that
"unresolvable scalar intents produce exactly one Conflict Card with an owner and an audit entry."

This feature ships a new framework-agnostic domain package, **`@novaflow/conflicts`**, with one service,
`ConflictService`:

1. **`detect(workspaceId, nodeId, field, writes, owner, rule)`** — maps the attributed writes to candidates
   and applies the supplied `ConflictRule`. If the rule does **not** flag a conflict, it auto-resolves via
   `resolveScalar` and returns `{ kind: 'resolved', value }`. If it **does**, it opens **exactly one**
   Conflict Card (deduped per node+field via an `openByKey` index), carrying every candidate's value,
   author, device, timestamp and client id, plus an owner — and returns `{ kind: 'conflict', card }`.
2. **`inboxFor(owner)`** — the Unified Inbox: the open cards owned by a principal.
3. **`resolve(cardId, choice, resolvedBy)`** — resolves a card with `mine` / `theirs` / `{ merge }`,
   records the outcome on the card, writes **exactly one** `conflict.resolved` event through the injected
   `AuditPort`, clears the card from the dedup index, and rejects re-resolution (`ConflictError`) and
   unknown ids (`NotFoundError`).

**As-built scope**: an **in-memory** store (two `Map`s) for v1; the audit sink is an injected port
(`AuditPort`), not a concrete binding. No HTTP route, no UI, no migration, no persistence layer ship in this
slice — a durable DB-backed inbox and node activity-log wiring are an explicit follow-up (commit note). The
package depends only on `@novaflow/crdt` (the LWW resolver + `ScalarWrite` type) and
`@novaflow/shared-kernel` (`Clock`/`systemClock`/`fixedClock`, `uuidv7`, `ConflictError`, `NotFoundError`).

## Technical Context

**Language/Version**: TypeScript (strict), ESM, targeting Node 20 (tsup `target: 'node20'`), per the locked
stack.

**Primary Dependencies**:
- `@novaflow/crdt` — `resolveScalar` (scalar LWW resolution) and the `ScalarWrite<T>` interface that
  `AttributedWrite<T>` extends.
- `@novaflow/shared-kernel` — `Clock` / `systemClock` / `fixedClock` (injectable time), `uuidv7` (default
  card id generator), and the domain errors `ConflictError` (re-resolve guard) and `NotFoundError` (unknown
  card guard).
- Build: `tsup` (ESM, dts, sourcemaps, clean, `target: node20`). No runtime framework dependency.

**Storage**: **In-memory** (`Map<string, ConflictCard>` for cards keyed by id, `Map<string, string>` for the
open-by-`nodeId field` dedup index). No database, no migration, no schema change in this slice. Durable
DB-backed inbox is a documented follow-up.

**Testing**: Vitest. This slice ships:
- `packages/conflicts/src/conflict-cards.invariant.test.ts` — the named **CONFLICT-CARDS** safety invariant
  (invariants project): one card per forced conflict, deduped; auto-LWW when the rule does not flag; exactly
  one audit event on resolution; card cleared; re-resolution rejected.
- `packages/conflicts/src/conflict.unit.test.ts` — unit test for `distinctValuesRule` (flags on disagreement,
  not on agreement or a single candidate).

**Target Platform**: Node (the sync-server process and any in-process consumer). The package is
runtime-agnostic; no browser/RN entry is added in this slice.

**Project Type**: Domain library (`packages/conflicts`) in the NovaFlow pnpm + Turborepo monorepo. No app,
route, or UI is part of this slice.

**Performance Goals**: `detect` is O(n) over the competing writes (rule predicate + LWW scan); inbox/resolve
are `Map` lookups. No per-epic latency target beyond not blocking; the in-memory store is single-instance by
design for v1.

**Constraints**: Domain has no infrastructure dependency (Principle X — the audit sink is an injected port);
resolution is audited (Art. V) and idempotent / non-re-resolvable; conflict decision is rule-pluggable; the
LWW path reuses `@novaflow/crdt` rather than reinventing a merge. The in-memory store is an explicit,
documented v1 limitation against the constitution's "durable conflict inboxes" requirement (see Complexity
Tracking).

**Scale/Scope**: Tiny surface — one package, one service (`detect` / `inboxFor` / `get` / `resolve`), the
card/candidate/resolution/rule types, and one default rule. ~210 lines added across 9 files (per the diff).

## Constitution Check

*GATE: re-checked against the as-built code. Touched principles PASS; the one deviation (in-memory store) is
recorded in Complexity Tracking.*

- **IV. CRDT correctness** — PASS. This feature implements the principle's explicit clause: "Unresolvable
  scalar intents produce exactly one Conflict Card with an owner and an audit entry." `detect` reuses the
  CRDT LWW register (`resolveScalar`) for the auto-resolve path and opens exactly one card (deduped via
  `openByKey`) for the rule-flagged path, carrying both values, authors, devices and timestamps, plus an
  owner (`conflict-service.ts:55-90`). Merges stay deterministic — the card surfaces the human decision
  rather than inventing a value.
- **V. Temporal & append-only (NON-NEGOTIABLE)** — PASS (port-level). Every resolution records **exactly
  one** audit event through the injected `AuditPort` (`action: 'conflict.resolved'`, the node as `target`,
  payload `{ cardId, field, choice, value }`) before the card is considered resolved
  (`conflict-service.ts:126-131`); re-resolution is rejected (`ConflictError`) so no second audit event is
  emitted. This slice defines and consumes the port; binding it to the append-only `@novaflow/audit` log
  (019-audit) is the consumer's integration — the append-only/trigger guarantees live in that package, not
  here.
- **X. Clean / hexagonal architecture** — PASS. `@novaflow/conflicts` is a framework-agnostic domain
  package with no infrastructure dependency: it depends only on `@novaflow/crdt` and
  `@novaflow/shared-kernel`. The audit sink is an outbound **port** (`AuditPort`), and time/id are injected
  (`Clock`, `idGen`) — no back-edge into infrastructure. Strict TypeScript throughout; the public surface is
  the typed exports in `index.ts`.

**Invariant gate**: this feature ships its own named safety-invariant test —
`packages/conflicts/src/conflict-cards.invariant.test.ts` (**CONFLICT-CARDS**) — satisfying the
"invariant-first" workflow rule. It runs in the Vitest `invariants` project alongside the unit suite.

**Not touched by this slice** (no gate impact): I Graph integrity (no node/edge model change), II
Multi-tenancy (a card carries `workspaceId` but cross-workspace isolation is enforced by the future
persistence/consumers, not this in-memory engine), III Authorization (no route/RBAC surface here), VI
Idempotency (no unsafe write/Idempotency-Key surface — `resolve` is non-re-resolvable, but there is no HTTP
write path in this slice), VII Sandbox, VIII Privacy/E2EE, IX API & error discipline (no HTTP surface;
domain errors `ConflictError`/`NotFoundError` are reused and will map to `409`/`404` when a route is added).

## Project Structure

### Documentation (this feature)

```text
specs/010-offline-conflict/
├── spec.md              # Feature spec (as-built, backfilled)
├── plan.md              # This file (as-built, backfilled)
└── tasks.md             # Task list (as-built, backfilled)
```

(No research.md / data-model.md / contracts/: no open research question, no schema change, and the
card/candidate/resolution shapes live as TypeScript types in the package and the spec's Key Entities.)

### Source Code (repository root) — real monorepo paths (from the `74aa2bc` diff)

```text
packages/conflicts/
├── package.json                          # NEW: @novaflow/conflicts; deps @novaflow/crdt + shared-kernel;
│                                         #   scripts typecheck / lint / build (tsup)
├── tsconfig.json                         # NEW: extends ../../tsconfig.base.json, include ["src"]
├── tsup.config.ts                        # NEW: ESM, dts, sourcemap, clean, target node20
└── src/
    ├── conflict.ts                       # NEW: AttributedWrite / Candidate / Resolution / ConflictCard
    │                                     #   types; ConflictRule; distinctValuesRule; toCandidate
    ├── conflict-service.ts               # NEW: AuditPort port; ConflictServiceDeps; DetectResult;
    │                                     #   ConflictService (detect / get / inboxFor / resolve);
    │                                     #   in-memory cards + openByKey dedup index
    ├── index.ts                          # NEW: public exports (types + distinctValuesRule + toCandidate +
    │                                     #   AuditPort + ConflictService + ConflictServiceDeps + DetectResult)
    ├── conflict-cards.invariant.test.ts  # NEW: NAMED INVARIANT — CONFLICT-CARDS (surfaced once, audited,
    │                                     #   idempotent)
    └── conflict.unit.test.ts             # NEW: unit test for distinctValuesRule

pnpm-lock.yaml                            # EDIT: lockfile entry for the new workspace package
```

**Structure Decision**: A new self-contained domain package in the existing monorepo. No app, route,
migration, or UI is part of this slice. The package reuses the CRDT LWW resolver and shared-kernel
primitives unchanged; everything new is the conflict-decision engine, its types, and its named invariant.
This matches Principle X (logic in framework-agnostic packages) and the constitution's "ports before
runtimes" guidance — the audit sink and the durable store are ports/follow-ups, not blockers on the engine.

## Complexity Tracking

| Deviation | Why (as built) | Simpler / fuller alternative deferred because |
|-----------|----------------|-----------------------------------------------|
| **In-memory conflict store** (two `Map`s) instead of the durable, shared store the constitution requires for conflict inboxes | Ships the constitutional Art. IV engine and its named invariant now, decoupled from a schema/migration; the store is swappable behind `ConflictService` without changing the engine or its public surface | A DB-backed inbox + node activity-log wiring is a documented follow-up (commit note): it needs its own schema, append-only audit binding (`@novaflow/audit`), and HTTP/UI surfacing — out of scope for this engine slice. The v1 store is single-instance only and must not be trusted across instances until that follow-up lands. |

No other constitutional deviation. The slice introduces no new architectural pattern beyond the standard
port (`AuditPort`) and injectable `Clock`/`idGen` already used across NovaFlow domain packages.
