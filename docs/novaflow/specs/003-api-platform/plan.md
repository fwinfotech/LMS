# Implementation Plan: API Platform — Fastify sync-server, error envelope, request context & idempotency

**Branch**: `003-api-platform` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/003-api-platform/spec.md`

## Summary

Stand up the NovaFlow HTTP platform — the `apps/sync-server` Fastify app that every later route mounts on
(PRD §3). One `buildApp(deps)` factory wires three cross-cutting concerns the whole API inherits:

1. **Request context / principal (Article II)** — an `onRequest` hook resolves a `principal` from the dev/test
   header stand-in (`x-account-id` / `x-workspace-id` / `x-role`) into `{ accountId, workspaceId, role }` (or
   `null`), isolated as the single swappable authentication seam so real WebAuthn/SSO replaces it without
   touching routes. The `Principal` type and the request decorations (`principal`, `idempotencyKey`) live in
   `context.ts`.
2. **Error → envelope mapping (Article IX)** — `setErrorHandler` maps a thrown `DomainError` to its own
   `httpStatus` + the `{ error, meta }` envelope (code/message/details), a Fastify validation failure to `422`
   `VALIDATION_FAILED`, a sub-500 framework error to that status with `REQUEST_ERROR`, and anything else to a
   generic logged `500` `INTERNAL`. `setNotFoundHandler` returns the `404` `NOT_FOUND` envelope. `GET /v1/health`
   returns the success envelope.
3. **Idempotency / exactly-once (Article VI)** — a claim-first `preHandler` + `onSend` pair on `POST`s carrying
   an `Idempotency-Key`: pre-insert a claim row (`ON CONFLICT DO NOTHING`), finalize the cached response on a
   2xx, release the claim on failure; a duplicate replays the finalized response (`idempotent-replay: true`) or
   gets `409` `CONFLICT` (`idempotent-replay: in-progress`). Backed by a new migration `0003_idempotency`.

**Technical approach**: a new `apps/sync-server` package (Fastify 5, tsup build, tsx dev) plus a two-line
extension to `packages/database` (the `idempotency_keys` migration + schema registration). The success/error
envelope helpers and the `DomainError` taxonomy are reused unchanged from `@novaflow/shared-kernel` (002).
The named safety invariant — **EXACTLY-ONCE** — is proven by a real `*.invariant.test.ts` shipped in this
feature.

## Technical Context

**Language/Version**: TypeScript (strict, `tsconfig.base.json`) on Node 20 (ESM, `"type": "module"`), per the
locked stack.

**Primary Dependencies**: Fastify `^5.2.0` (`apps/sync-server`); `@novaflow/database` (`Pool`, `getPool`, and
`@novaflow/database/testing` — `createTestPool`, `applyMigrations`, `resetDatabase`, `hasTestDb`);
`@novaflow/shared-kernel` (`envelope`, `errorEnvelope`, `DomainError`/`isDomainError` taxonomy with each
subtype's `code` + `httpStatus`, e.g. `NotFoundError`/`NOT_FOUND`/404). Build/dev tooling: `tsup` (esm,
`target: node20`), `tsx watch`, `vitest`, `eslint`, `tsc --noEmit`.

**Storage**: PostgreSQL via raw `pg`. This feature adds one mutable (NOT append-only) table `idempotency_keys`
keyed `(workspace_id, key)` with `status int`, `response jsonb`, `created timestamptz`, via the hand-written
migration runner (`0003_idempotency` in `packages/database/src/migrations.ts`). No ORM (deliberate stack
deviation). The claim/finalize/release lifecycle is plain SQL (`INSERT ... ON CONFLICT DO NOTHING RETURNING`,
`UPDATE`, `DELETE`).

**Testing**: Vitest projects — `unit`/`integration` (`apps/sync-server/src/app.integration.test.ts`: health
envelope, 404 envelope, DomainError→status mapping, with no DB) and `invariants`
(`apps/sync-server/src/idempotency.invariant.test.ts`: the EXACTLY-ONCE replay invariant, run against
`TEST_DATABASE_URL` and skipped cleanly via `describe.skipIf(!hasTestDb)` when unset). The feature lands with
the repository at 80 tests green.

**Target Platform**: Linux/Node sync-server (`server.ts` listens on `0.0.0.0:${PORT ?? 3000}`); the app is
also driven in-process via `app.inject(...)` in tests.

**Project Type**: Web-service / platform package — a Fastify API service (`apps/sync-server`) over shared
domain/infra packages (`packages/*`). It is the seam later routes and client surfaces mount on.

**Performance Goals**: No per-feature throughput target; the platform path is a thin set of hooks. The
idempotency claim is a single indexed upsert on the `(workspace_id, key)` primary key per unsafe write.

**Constraints**: every response is `{ data, meta }` or `{ error, meta }`; machine-readable error codes; `/v1`
versioning; never a 500 for bad input (validation → 422, domain error → its own status); the dev header
auth stand-in is isolated behind one principal-resolution seam swappable without touching routes; unsafe
`POST`s carrying `Idempotency-Key` produce exactly one effect; idempotency state is durable in Postgres (no
in-memory map). The platform runs with `logger: false` for now; structured request-id logging and a metrics
surface are deferred to a later feature.

**Scale/Scope**: Small surface — one new app package (8 source/config files), one concrete route
(`/v1/health`), three cross-cutting hooks/handlers, and a two-line database extension. No client packages and
no graph/CRDT/NovaQL routes (those mount in 007).

## Constitution Check

*GATE: re-checked after the design below. All touched principles PASS.*

- **II. Multi-tenancy — workspace isolation (NON-NEGOTIABLE)** — PASS. The `principal` carries the explicit
  `workspaceId`, resolved from headers in one `onRequest` hook and never inferred. The idempotency claim
  namespace is scoped per `workspaceId` (`INSERT INTO idempotency_keys (workspace_id, key, …)` keyed
  `(workspace_id, key)`), so the same `Idempotency-Key` in two workspaces is two independent claims; the
  `'global'` fallback only applies when no principal is resolved (dev/anon path). The dev header stand-in is
  isolated behind the single principal-resolution seam (`context.ts` / the `onRequest` hook) so real auth
  replaces it without touching routes — exactly the constitution's Security requirement.
- **VI. Idempotency & exactly-once** — PASS. Unsafe writes (`POST`) carrying an `Idempotency-Key` go through
  the claim-first lifecycle in `apps/sync-server/src/idempotency.ts`: a claim row is inserted before the
  handler (`ON CONFLICT (workspace_id, key) DO NOTHING RETURNING key`), finalized to the cached response on a
  2xx, released on failure; a duplicate replays the finalized response or gets `409` while in-flight. The
  natural-key + unique-constraint requirement is met by the `(workspace_id, key)` primary key on
  `idempotency_keys`. This is the **named safety invariant** of the feature, proven by the real test
  `apps/sync-server/src/idempotency.invariant.test.ts` (EXACTLY-ONCE: a replayed POST runs the effect once and
  returns the cached response; distinct keys each run once).
- **IX. API & error discipline** — PASS. Every response is the `{ data, meta }` / `{ error, meta }` envelope
  via `envelope` / `errorEnvelope`; error codes are machine-readable (`NOT_FOUND`, `VALIDATION_FAILED`,
  `CONFLICT`, `REQUEST_ERROR`, `INTERNAL`); routes are `/v1`-versioned; bad input never 500s (validation →
  `422`, domain error → its own `httpStatus`, unknown route → `404`); unexpected errors are logged and
  returned as a generic `INTERNAL` 500 that leaks nothing. `app.integration.test.ts` asserts the health, 404,
  and DomainError-mapping envelopes exactly.

- **X. Clean / hexagonal architecture** — PASS (supporting). Fastify is the only framework dependency; the
  error mapping consumes the framework-agnostic `DomainError` taxonomy and envelope helpers from
  `@novaflow/shared-kernel` rather than re-deriving status codes in presentation. Persistence goes through the
  `@novaflow/database` `Pool` port; strict TypeScript throughout. The principal-resolution seam keeps the
  auth stand-in swappable behind one function.

Not touched by this feature (no gate impact): I Graph integrity (no graph mutation here), III Authorization
(role gating arrives with the protected routes in 007 — this feature only resolves and carries the role),
IV CRDT correctness, V Temporal/append-only (`idempotency_keys` is deliberately mutable, distinct from the
append-only `crdt_ops`/`audit_log`), VII Sandbox & egress, VIII Privacy & E2EE.

## Project Structure

### Documentation (this feature)

```text
specs/003-api-platform/
├── spec.md              # Feature spec (backfilled as-built)
├── plan.md              # This file
└── tasks.md             # As-built task list
```

(No research.md / data-model.md / contracts/ needed: the envelope and error contracts already exist in
`@novaflow/shared-kernel`, the single new table is captured here and in the migration, and there was no open
research question.)

### Source Code (repository root) — real files added/changed by this feature

```text
apps/sync-server/
├── package.json                            # NEW: @novaflow/sync-server — fastify ^5.2.0, db + shared-kernel
│                                           #   workspace deps; typecheck/lint/build(tsup)/dev(tsx)/start scripts
├── tsconfig.json                           # NEW: extends tsconfig.base.json, types: ["node"], include: ["src"]
├── tsup.config.ts                          # NEW: esm build of src/server.ts, target node20, sourcemaps
└── src/
    ├── app.ts                              # NEW: buildApp(deps) factory — request decorations, onRequest
    │                                        #   principal hook (header stand-in), registerErrorHandler,
    │                                        #   registerIdempotency (when pool), GET /v1/health envelope
    ├── context.ts                          # NEW: Principal interface; Fastify module augmentation adding
    │                                        #   request.principal + request.idempotencyKey (the auth seam)
    ├── errors.ts                           # NEW: registerErrorHandler — DomainError→status+envelope,
    │                                        #   validation→422, sub-500→REQUEST_ERROR, else logged 500;
    │                                        #   setNotFoundHandler→404 NOT_FOUND envelope
    ├── idempotency.ts                       # NEW: registerIdempotency — claim-first preHandler + onSend
    │                                        #   finalize/release; replay (idempotent-replay: true) / 409
    ├── server.ts                           # NEW: process entrypoint — buildApp({ pool: getPool() }).listen
    ├── app.integration.test.ts             # NEW: health envelope, 404 envelope, DomainError→status mapping
    └── idempotency.invariant.test.ts       # NEW: NAMED INVARIANT — EXACTLY-ONCE idempotent POST replay

packages/database/src/
├── migrations.ts                           # EDIT: add IDEMPOTENCY DDL + MIGRATIONS entry 0003_idempotency
└── schema.ts                               # EDIT: register idempotency_keys in TABLES + TRUNCATE_ORDER

pnpm-lock.yaml                              # EDIT: fastify + transitive deps for the new app package
```

**Structure Decision**: A new `apps/sync-server` package is created — this is the HTTP platform app every
later route mounts on, so it must exist as its own deployable. It depends only on `@novaflow/database` (the
pool port + testing helpers) and `@novaflow/shared-kernel` (envelope + error taxonomy), keeping framework code
(Fastify) at the edge and domain/contract code in shared packages (Principle X). The only change outside the
new app is the two-line `packages/database` extension that creates and registers the `idempotency_keys` table
the idempotency middleware writes to.

## Complexity Tracking

No constitutional deviations. The one design choice worth noting is deliberate, not a violation: the
`idempotency_keys` table is **mutable** (claim → finalize → release), unlike the append-only `crdt_ops` /
`audit_log` tables guarded by Article V triggers — exactly-once requires updating and deleting claim rows, so
append-only would be the wrong shape. This is consistent with the constitution (idempotency is Article VI, not
the temporal/append-only Article V) and noted inline in the migration. No new package beyond the platform app
that the feature exists to create; no ORM (the existing raw-`pg` migration runner is reused). Complexity
Tracking is otherwise not applicable.
