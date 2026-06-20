# Implementation Plan: Sharing, Guest Portals & Public Intake

**Branch**: `055-sharing-guest-intake` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/055-sharing-guest-intake/spec.md`

## Summary

Expose NovaFlow's already-built but unreachable primitives — the leak-proof `ShareScope.forShare`
builder (`packages/permissions/src/share-scope.ts`), NovaQL execution (`packages/novaql`), the
quota-bound workflow runner (`packages/workflow-engine`), and the hash-chained audit ledger
(`packages/audit`) — to people OUTSIDE the workspace for the first time: anonymous public readers,
named guests, and anonymous intake submitters. Today every route 401s without a principal
(`guards.ts:8-10`), no read/query/edge route enforces any read-scope, and no anonymous write path
exists.

Technical approach: add a durable `shares` table (new migration in `packages/database`) and a new
domain package `@novaflow/sharing` that owns the share record, the high-entropy token, the public
**token resolver**, and the read-scope **enforcement** wrappers around graph/query/edge results.
Mount four public, principal-less route groups on the Fastify app
(`POST/GET /v1/shares`, `GET /v1/shares/resolve/:token`, scoped guest read+comment,
`POST /v1/intake/:token`, embed resolve) that derive their identity and scope **solely** from the
resolved token row — never from client input or the dev `x-role` header. Reuse `ShareScope.forShare`
verbatim as the single scope source; reuse the existing idempotency hook (`idempotency.ts`),
audit `AuditService.append`, NovaQL `NovaqlExecutor.run`, and the `WorkflowRunner` sandbox.
On the web, add unauthenticated public routes (a `/share/:token` viewer, `/intake/:token` form,
embeddable view) plus an authenticated Share/Invite/Publish-form/Embed surface, with all transport
logic in `@novaflow/api-client` and presentation thin (Art. X). Anonymous surfaces are gated behind
the token + HTTP rate-limiter + abuse controls delivered by epics 041/043 and the per-node read-scope
enforcement of epic 056 (this epic provisions its own durable stores for shares/revocation/intake
idempotency/rate counters); embeds are gated behind the plan entitlement from epic 060.

## Technical Context

**Language/Version**: TypeScript (strict) across all packages and apps; Node for the sync-server,
browser ES2022 for web, Hermes/JSC for mobile.

**Primary Dependencies**: Fastify + `ws` (sync-server); raw `pg` + the hand-written SQL migration
runner (`packages/database` — NO ORM); Yjs behind `@novaflow/crdt` (comment bodies); React 19 + Vite
+ TanStack Query + Zustand + `react-router-dom` (web, `apps/web`); bare React Native (`apps/mobile`);
existing domain packages reused as-is: `@novaflow/permissions` (`ShareScope`, `PolicyService`),
`@novaflow/novaql` (`NovaqlExecutor`), `@novaflow/workflow-engine` (`WorkflowRunner`), `@novaflow/audit`
(`AuditService`), `@novaflow/graph-core` (`GraphService`, Pg repositories), `@novaflow/shared-kernel`
(`envelope`, typed errors, clock).

**Storage**: PostgreSQL via raw SQL. New durable tables added through `packages/database/src/migrations.ts`
(inline TS string constants, applied in order in a tx by `migrate.ts`): `shares`, `intake_forms`,
`share_resolve_attempts` (enumeration rate-limit counter). Reuse existing `nodes`/`edges` for Comment
nodes and intake-originated nodes, `crdt_ops` for comment bodies, `audit_log` for the audit trail,
`idempotency_keys` for exactly-once intake. No in-memory state for shares, revocation, or rate limits.

**Testing**: Vitest with the three project split — `unit` (token entropy/encoding, share-scope edge
filtering, intake field-mapping/validation, web components), `integration` (DB-backed: shares CRUD,
public resolve, guest read+comment, intake → node + workflow, embed resolve; skip cleanly when
`TEST_DATABASE_URL` is unset), `invariants` (the three named safety invariants below).

**Target Platform**: Linux/Node sync-server; modern browsers (web SPA, plus public unauthenticated
share/intake/embed pages); iOS/Android via bare RN (share-link open + guest read/comment reuse the
shared `@novaflow/api-client` path).

**Project Type**: Web application + mobile + API over a shared package core (monorepo,
pnpm workspaces + Turborepo).

**Performance Goals**: Public share resolve and a guest node read p95 < 200 ms (single token-row
lookup + scoped graph fetch); a valid intake submission round-trips to confirmation in < 30 s
(SC-001/SC-005). Embed NovaQL resolution bounded by the existing executor limits plus scope filtering.

**Constraints**: Never a 500 for bad input — token, validation, and parse errors map to machine-readable
codes (`SHARE_NOT_FOUND`/`SHARE_REVOKED`/`SHARE_EXPIRED`/`OUT_OF_SCOPE`/`INTAKE_CLOSED`/`RATE_LIMITED`/
`PLAN_REQUIRED`/`PARSE_ERROR`) via the `{ data, meta }` / `{ error: { code } }` envelope (Art. IX).
Anonymous intake is the ONLY anonymous write path and must be rate-limited with a durable counter.
Workflows fire only inside the existing quota-bound sandbox. The resolved token row is the sole scope
authority; client-supplied scope is ignored. Cross-workspace and cross-scope leakage is forbidden.

**Scale/Scope**: 4 public route groups + 1 authenticated CRUD group; 3 new tables; 1 new package
(`@novaflow/sharing`); ~5 web routes (3 public, plus authenticated Share/Invite/Form/Embed surfaces);
4 user stories (P1 read share, P2 guest portal, P2 intake, P3 embed) each independently shippable.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Justification |
|-----------|--------|---------------|
| **I. Graph integrity & invariants** | PASS | Shares/intake-forms are records, not graph nodes; guest comments are real `comment` nodes joined by a `comment_on` edge, no duplication. Named invariant `INV-SHARE-LEAKPROOF` guards the new public read/traverse path in the `invariants` project. |
| **II. Multi-tenancy isolation** | PASS | `shares`/`intake_forms`/`share_resolve_attempts` each carry `workspace_id`; the resolver carries the share's `workspace_id` into every downstream read/query/traverse so a token from workspace A can never reach workspace B (FR-010, edge case "cross-workspace leakage"). Tested by extending `api-tenant-scope.invariant.test.ts` semantics for the public path. |
| **III. Authorization / node-edge RBAC** | PASS | Scope is built only via `ShareScope.forShare(sharer, policy, nodes)` so a share can never contain a node the sharer cannot read (FR-003). Read-scope enforcement is added to the public/guest read, query, and edge result paths (which enforce none today). Guest is a principal-distinct kind limited to read + comment; a token can never escalate to a member principal (FR-030). The server is the sole scope authority (FR-007). `authz.invariant.test.ts` extended. |
| **V. Temporal & append-only** | PASS | Every share create/revoke, guest invite/comment, intake-created node, and embed create appends one row to `audit_log` via `AuditService.append` (append-only triggers untouched); revocation sets `revoked_at` on the `shares` row (not a destructive delete of history) — FR-029, SC-009. |
| **VI. Idempotency & exactly-once** | PASS | Anonymous intake reuses the existing claim-first `idempotency_keys` hook (`idempotency.ts`) keyed by `Idempotency-Key`, so a retried submission yields exactly one node and at most one workflow firing (FR-022). Named invariant `INV-INTAKE-EXACTLY-ONCE`. |
| **VII. Sandbox & egress safety** | PASS | Intake-triggered workflows run only through the existing `WorkflowRunner` under its CPU/wall-clock/external-call quotas (FR-020); no new in-process untrusted execution is added. A runaway is killed/quarantined by the runner and never starves the request path (SC-007). |
| **IX. API & error discipline** | PASS | All new routes return the `{ data, meta }` envelope and machine-readable error codes; token/validation/parse failures never 500 (FR-004/018/027/031, SC-010). The public web viewer renders a mapped message via the existing `error-boundary`, never blank-screens. |
| **X. Clean / hexagonal architecture** | PASS | Share record, token, resolver, and scope-enforcement live in the framework-agnostic `@novaflow/sharing` package (domain has no Fastify dependency); routes are thin adapters. Web/mobile call through `@novaflow/api-client`; React/RN components are thin presentation. Boundary validation via Fastify JSON-schema on every new route. |
| **Security/Privacy (boundary auth + public-surface gating)** | PASS (dependency-gated) | Guest/intake/embed identities resolve through the same principal-resolution seam that the dev `x-account-id/-workspace-id/-role` headers occupy (app.ts `onRequest`), per epic 041 — never from a client header. Anonymous surfaces ship only on top of the token mechanism + HTTP rate-limiting + abuse controls of epics 041/043 and the per-node read-scope enforcement of epic 056 (this epic provisions its own durable stores for shares/revocation/rate state); until those land the anonymous routes are not exposed (spec Assumptions, Dependencies). |
| **IV. CRDT correctness** | PASS (reuse) | Guest comment body content rides the existing `@novaflow/crdt` op endpoints; the guest never invents ops by hand — only the `comment` node + `comment_on` edge are graph additions. |
| **VIII. Privacy & E2EE** | N/A | This epic adds no E2EE-project behavior; public sharing of an E2EE-disabled subgraph follows the existing §6.4 matrix unchanged. |

No violations requiring Complexity Tracking. The one new package and three new tables are the minimum
durable footprint the constitution mandates (durable shares/revocation/rate state; hexagonal isolation
of the resolver from Fastify).

## Project Structure

### Documentation (this feature)

```text
specs/055-sharing-guest-intake/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (shares / intake_forms / share_resolve_attempts; comment graph)
├── quickstart.md        # Phase 1 output (create share → resolve → guest comment → intake → embed)
├── contracts/           # Phase 1 output (OpenAPI-style request/response + error codes per route)
└── tasks.md             # Phase 2 output (/speckit-tasks command — NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
packages/
├── sharing/                                   # NEW — framework-agnostic share domain (Art. X)
│   └── src/
│       ├── index.ts                           # barrel: Share, ShareKind, token utils, resolver, enforcers
│       ├── share.ts                           # Share record type + ShareKind ('public_read'|'guest'|'intake'|'embed')
│       ├── token.ts                           # high-entropy unguessable token gen + constant-time compare
│       ├── token.unit.test.ts                 # entropy/length + non-leaky compare
│       ├── share-repository.ts                # PgShareRepository (raw pg): create/get/list/revoke + resolveByToken
│       ├── resolver.ts                        # token → { workspaceId, kind, scope } ; SHARE_NOT_FOUND/REVOKED/EXPIRED
│       ├── enforce.ts                          # applyScope(nodes), filterEdges(edges) — both endpoints in-scope
│       ├── enforce.unit.test.ts               # edge partial-in-scope omission; out-of-scope id never revealed
│       ├── intake-form.ts                     # IntakeForm definition + field→property mapping + boundary validation
│       ├── intake-form.unit.test.ts           # required/type/size validation; mapped-fields-only (no injection)
│       ├── leakproof.invariant.test.ts        # INV-SHARE-LEAKPROOF (project: invariants)
│       └── anon-write-bounded.invariant.test.ts # INV-ANON-WRITE-BOUNDED (project: invariants)
├── permissions/src/share-scope.ts             # REUSED AS-IS — sole scope source (ShareScope.forShare)
├── database/src/migrations.ts                 # EXTEND — append 0004_shares (shares, intake_forms,
│                                              #          share_resolve_attempts) after 0003_idempotency
├── novaql/src/executor.ts                     # REUSED — NovaqlExecutor.run for embed resolution
├── workflow-engine/src/runner.ts             # REUSED — WorkflowRunner sandbox for intake triggers
├── audit/src/audit-service.ts                 # REUSED — AuditService.append for all audit entries
└── api-client/src/
    ├── shares.ts                              # NEW — typed createShare/listShares/revokeShare/resolveShare/
    │                                          #        submitIntake/resolveEmbed (unwrap .data, map error codes)
    └── shares.unit.test.ts                    # NEW — error-code → typed-error mapping

apps/sync-server/src/
├── share-routes.ts                            # NEW — authed POST/GET /v1/shares, /v1/shares/:id, revoke;
│                                              #        public GET /v1/shares/resolve/:token; guest read+comment;
│                                              #        public POST /v1/intake/:token; public embed resolve
├── share-routes.integration.test.ts          # NEW — DB-backed per-story acceptance scenarios
├── intake-exactly-once.invariant.test.ts      # NEW — INV-INTAKE-EXACTLY-ONCE (project: invariants)
├── token-principal.ts                         # NEW — resolve token → principal-distinct guest/intake/embed identity
├── routes.ts                                  # EXTEND — register share-routes; thin adapters only
├── app.ts                                     # EXTEND — mount public route group BEFORE the header-principal
│                                              #          hook short-circuits; wire 041/043 rate-limiter on /intake
├── guards.ts                                  # EXTEND — requireShareToken/requireGuest helpers (no member 401)
└── idempotency.ts                             # REUSED — claim-first Idempotency-Key for intake

apps/web/src/
├── app.tsx                                    # EXTEND — add public unauthenticated routes outside the auth gate
├── components/
│   ├── share-dialog.tsx                       # NEW — authed "Share" button → create public/guest/embed share
│   ├── share-dialog.unit.test.tsx            # NEW
│   ├── public-share-view.tsx                  # NEW — /share/:token unauthenticated read viewer
│   ├── public-share-view.unit.test.tsx       # NEW — renders error message on revoked/expired (no blank screen)
│   ├── intake-form-view.tsx                   # NEW — /intake/:token public submission form + confirmation
│   ├── intake-form-builder.tsx                # NEW — authed admin form definition/publish
│   └── embed-view.tsx                         # NEW — /embed/:token NovaQL-backed scoped embed
├── hooks/
│   └── use-share.ts                           # NEW — TanStack Query hooks over api-client shares.ts
└── lib/runtime.ts                             # EXTEND — public (token) transport path distinct from member auth

apps/mobile/src/                               # EXTEND — guest read+comment + open-share-link reuse api-client
```

**Structure Decision**: Web-application + mobile over a shared package core (monorepo). The share
domain (record, token, resolver, scope enforcement, intake mapping) is isolated in a NEW
framework-agnostic package `@novaflow/sharing` so the leak-proof logic and its invariants are tested
without Fastify and reused by any caller (Art. X). Persistence is a NEW migration appended to the
existing `packages/database/src/migrations.ts` runner (no ORM, raw SQL, per the deliberate stack
deviation). The sync-server gets ONE new route module (`share-routes.ts`) plus a token-principal
resolver and small guard helpers; `app.ts` mounts the public group so it is reachable without the
member-header principal. The web app adds public routes OUTSIDE its existing auth gate in `app.tsx`,
with all transport in `@novaflow/api-client/shares.ts` and components kept thin. Existing
`permissions`, `novaql`, `workflow-engine`, `audit`, `graph-core`, and `api-client` packages are
extended/reused, not forked.

## Complexity Tracking

> No constitutional violations require justification. The single new package (`@novaflow/sharing`) and
> three new tables are the minimum needed to satisfy the durability (Art. VI/VII + Security
> requirements) and hexagonal-isolation (Art. X) mandates; a simpler "inline in routes.ts" approach was
> rejected because it would couple the leak-proof resolver to Fastify and prevent isolated invariant
> testing of `INV-SHARE-LEAKPROOF`.
