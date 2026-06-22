# Implementation Plan: Enterprise Identity & Compliance — SSO/SCIM, GDPR/DSAR, Retention & Legal Hold, Admin Console

**Branch**: `057-enterprise-compliance` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/057-enterprise-compliance/spec.md`

## Summary

Turn NovaFlow into an enterprise-buyable system across seven independently shippable slices, all built on
the seams delivered by epics 041 (real auth + the single `resolvePrincipal` seam in
`apps/sync-server/src/context.ts`), 042 (hash-chained append-only `audit_log` + `verify`), and 056
(effective-permission engine `@novaflow/authz` + group grants over team nodes & membership edges):

1. **SSO (SAML 2.0 + OIDC) (P1).** A new framework-agnostic `@novaflow/sso` package owns assertion
   validation (SAML response signature/issuer/audience/expiry/assertion-id replay; OIDC authorization-code
   + PKCE with ID-token issuer/audience/signature/nonce/expiry). It exposes a *credential-resolution port*
   that plugs into the **existing** `resolvePrincipal` seam — SSO adds a path that mints the same
   `Principal { accountId, workspaceId, role }`, with **role always read from `workspace_members`**, never
   from IdP claims. No route changes (Art. X). New `/v1/auth/sso/*` callback/metadata routes, an
   `sso_connections` table, and a `federated_identities` table bind an `accounts` row to an `(issuer,
   subject)` pair. SSO-enforced workspaces refuse password sign-in for members but always preserve a
   break-glass owner.

2. **SCIM 2.0 provisioning (P1).** A new `@novaflow/scim` package implements SCIM Users/Groups resource
   mapping + the SCIM error schema. New `/v1/scim/v2/*` routes authenticate with a **per-connection bearer
   token** (a distinct principal, not a user session), scope every operation to that token's single
   workspace (Art. II), and are idempotent on the IdP external id (Art. VI). Joiners → `workspace_members`
   rows + membership edges; SCIM Groups → **group/team nodes** (reusing 056's grant target); membership →
   edges; leavers (`active:false`) → **membership-edge tombstone** + session revocation. Re-provisioning
   reuses the same account.

3. **DSAR subject-access export (P2).** A new `@novaflow/compliance` package defines the **subject
   subgraph** (a *computed*, bounded set: the subject's person node + attributes, nodes they created, edges
   incident to them, content they authored, audit entries naming them, and identity linkage) and assembles
   a machine-readable JSON export + manifest with data-minimisation. `POST /v1/workspaces/:id/dsar/exports`
   gated on data-protection authority; the export action is audited without leaking PII.

4. **Right-to-erasure via crypto-shred + pseudonymise (P2).** The same `@novaflow/compliance` package owns
   a **per-subject key envelope** (`subject_keys` table; personal content encrypted under a per-subject
   data key, itself wrapped by a workspace KEK). Erasure destroys the per-subject key (crypto-shred) and
   pseudonymises plaintext PII references to a stable opaque token via 042's sanctioned hash-preserving
   path — **never deleting `crdt_ops`/`audit_log` history** (Art. V + Art. VIII). The append-only triggers
   stay in force; `audit verify()` still returns `ok: true`. Erasure is refused/queued under legal hold,
   idempotent, and double-confirmed.

5. **Retention sweeper (P3).** A new `@novaflow/retention` package + a durable background job define
   retention rules (a **NovaQL scope query** validated at definition time with line/col errors via the
   existing `@novaflow/novaql` parser, + an age threshold + `action=tombstone`). The sweeper tombstones
   exactly the in-scope, over-threshold, non-held data, is idempotent, audits each run, and checks the
   legal-hold veto at sweep time.

6. **Legal hold = veto edge (P3).** A `legal_holds` record + a new **`legal_hold` veto edge** type linking
   the hold to each covered node. The sweeper and the eraser both refuse to cross a live veto edge.
   Query-scoped holds re-evaluate scope so later-matching data is covered. Place/release are
   authority-gated and audited; release tombstones the veto edges.

7. **Admin Console (P2).** A web-first surface (`apps/web/src/components/admin/*`) composed over existing
   routes — member/role mgmt (041), session list+revoke (041), SSO/SCIM connection status + token rotation
   (this epic), audit-chain verify (042), and the **effective-permission preview** (056). Logic lives in
   shared packages (`@novaflow/api-client`, `@novaflow/view-blocks`) per Art. X; every privileged action is
   enforced server-side and the UI never blank-screens.

The approach is **additive and seam-respecting**: routes are untouched for principal resolution (SSO/SCIM
plug into `resolvePrincipal` / a distinct SCIM-token resolver, never a parallel auth path in handlers);
group nodes + membership edges + grant traversal (056) and the audit ledger + verify (042) are reused, not
re-implemented. New durable state lands via the hand-written SQL migration runner; new compliance/identity
logic lives in framework-agnostic packages so Fastify handlers stay thin.

## Technical Context

**Language/Version**: TypeScript (strict) on Node.js (monorepo LTS); ESM throughout pnpm workspaces +
Turborepo.

**Primary Dependencies**: Fastify + `ws` sync-server (`apps/sync-server`); raw `pg` + the hand-written SQL
migration runner (`packages/database/src/migrations.ts` + `migrate.ts`). Existing domain packages reused:
`@novaflow/auth` (sessions, principal assembly, the `resolvePrincipal` core — epic 041), `@novaflow/authz`
(effective-permission engine + group grants — epic 056), `@novaflow/permissions` (role lattice +
`PolicyService` + `MembershipRepository` port), `@novaflow/audit` (`AuditService.append`/`verify`/
`computeHash` — epic 042), `@novaflow/graph-core` (`GraphService`, node/edge ports, `EdgeTypeRegistry`),
`@novaflow/novaql` (`parse`, parser line/col errors, `plan`, `executor` — for retention/hold scope
queries), `@novaflow/shared-kernel` (typed `DomainError` taxonomy, `{ data, meta }` envelope, `uuidv7`,
clock), `@novaflow/api-client` + `@novaflow/view-blocks` (shared client logic for the Admin Console).
New crypto/identity deps (all behind ports — "ports before runtimes"): a SAML response validator + an
OIDC/JWT verifier (e.g. `@node-saml/node-saml` / `openid-client` + `jose`) and Node `crypto`
(`randomBytes`, `timingSafeEqual`, AES-GCM envelope encryption) for SCIM-token digests and the per-subject
key envelope. React 19 + Vite + TanStack Query + Zustand (`apps/web`). Boundary validation via Fastify
JSON-schema (server) + the typed client; SCIM bodies validated against the SCIM 2.0 schema.

**Storage**: PostgreSQL via raw `pg`. New tables (one additive migration `0007_enterprise_compliance`, or
the next free sequence number after the 041/042/056 migrations land), each carrying `workspace_id`
(Art. II): `sso_connections` (SAML/OIDC config; OIDC client secret + SAML signing material
encrypted-at-rest), `federated_identities` (`account_id` ↔ `(issuer, subject)`), `sso_assertion_replay`
(seen assertion/token ids for replay defence, TTL-pruned), `scim_connections` (bearer-token digest +
role/default mapping + `last_sync`), `subject_keys` (per-subject wrapped data key + `shredded` state),
`dsar_jobs` (export job records: requester, subject, scope, status), `erasure_jobs` (erasure records for
idempotency + audit), `retention_rules` (NovaQL scope + age threshold + action + status), `legal_holds`
(scope, reason, placed-by, status). Reused as-is: `accounts`, `workspaces`, `workspace_members`,
`sessions` (041), `nodes`, `edges`, `crdt_ops`, `crdt_snapshots`, `audit_log`, `idempotency_keys`. SCIM
Groups are `nodes` (type `Team`/`Group`); membership and **legal_hold veto edges** are `edges` rows (new
edge types added to `SYSTEM_EDGE_TYPES`) — no new table for them. Append-only triggers (`0002`) remain in
force and are *relied upon* by the erasure invariant.

**Testing**: Vitest projects **unit** / **integration** / **invariants** (`*.unit.test.ts`,
`*.integration.test.ts`, `*.invariant.test.ts`). DB-backed integration/invariant tests skip cleanly when
`TEST_DATABASE_URL` is unset (via `packages/database/src/testing/harness.ts`). SSO is exercised against a
mock/test IdP (a static SAML keypair + a local OIDC token issuer fixture). SCIM is driven with the standard
SCIM compliance vectors. Adversarial red-team pass is mandatory on the risky slices (SSO assertion
validation, SCIM tenant scoping/idempotency, erasure-vs-append-only, legal-hold-vs-erasure collision).

**Target Platform**: Linux/Node server (sync-server); modern browsers (web SPA — Admin Console is
web-first this epic); iOS/Android (mobile, no admin parity this epic).

**Performance Goals**: SSO assertion validation (signature verify + replay lookup) completes on the auth
path in the low tens of ms (off the hot read path). SCIM provisioning writes are single-transaction,
indexed upserts on the external id. The DSAR/erasure/retention sweeps run as **durable background jobs**
(not per-request side effects); the retention sweeper is incremental and idempotent, scoped per workspace,
bounded by the NovaQL plan's index usage. Effective-permission preview reuses 056's <200 ms p95 budget.

**Constraints**: Never a `500` for well-formed-but-rejected input (Art. IX) — invalid/expired/replayed
assertions, malformed SCIM bodies, bad retention scope queries (line/col), and unauthorized requests all
return typed machine-readable errors (SCIM endpoints follow the SCIM error schema). Role is **never** taken
from an IdP claim (Art. III). Erasure **must not** UPDATE/DELETE any append-only history row — and the
existing triggers must (and do) reject any such attempt (Art. V; SC-008). Every workspace-scoped artifact
is isolated (Art. II). Unsafe writes carry an `Idempotency-Key` / natural key (Art. VI). Secrets (SCIM
tokens, IdP client secrets, per-subject keys) are stored encrypted/non-reversibly and never returned in
plaintext after creation (FR-046).

**Scale/Scope**: 7 user stories, 46 functional requirements, 13 success criteria. ~5 new packages
(`@novaflow/sso`, `@novaflow/scim`, `@novaflow/compliance`, `@novaflow/retention`; the legal-hold veto
lives in `@novaflow/compliance` + `graph-core` edge types). ~12–16 new `/v1` routes (SSO callbacks +
metadata, SCIM Users/Groups, DSAR export, erasure, retention rules, legal hold place/release, admin
session/connection management) plus the Admin Console web surface. 1 DB migration adding ~9 tables. SSO v1
= SAML SP-initiated + OIDC auth-code/PKCE; SCIM v1 = Users/Groups create/replace/patch/deactivate.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| # | Principle | Verdict | How this epic honors it |
|---|-----------|---------|--------------------------|
| I | Graph integrity & invariants (NON-NEGOTIABLE) | **PASS** | SCIM Groups are `nodes`; membership and **`legal_hold` veto edges** are `edges` (no duplication, workspace-scoped). The subject subgraph is a *computed* bounded traversal, not a stored copy. Named invariants (below) are each proven by a dedicated suite: erasure-unreadable-yet-chain-verifies, legal-hold-vetoes-all-deletion, SSO-cannot-elevate-or-cross-workspace. Query-scoped holds re-evaluate scope (no frozen list). |
| II | Multi-tenancy / workspace isolation (NON-NEGOTIABLE) | **PASS** | Every new table carries `workspace_id`. An SSO connection, SCIM token, DSAR export, erasure, retention rule, and legal hold are each bound to one workspace; a SCIM token for A can never read/mutate B (FR-009, SC-005). DSAR/erasure scope is strictly per-workspace (FR-019, FR-026). Retention scope queries evaluate only within the rule's workspace (FR-029). The cross-workspace invariant test (`api-tenant-scope.invariant.test.ts`) is extended to cover SCIM-token and SSO principals. |
| III | Authorization / RBAC (NON-NEGOTIABLE) | **PASS** | The SSO-resolved role is read from `workspace_members`, **never** from IdP claims (FR-004, SC-002 invariant: an IdP role claim cannot elevate the resolved role). SSO refuses identities with no membership unless JIT is explicitly enabled (FR-005). DSAR export, erasure, retention, and legal-hold place/release each gate on a dedicated authority and deny others with a typed error (FR-019, FR-026, FR-036). Admin Console privileged actions are enforced server-side; client affordances are advisory only (FR-041). |
| IV | CRDT correctness | **PASS (bounded)** | No new collaborative op types. Erasure of authored collaborative content is achieved by crypto-shredding the per-subject key (the `crdt_ops` bytea stays append-only and undeleted) — convergence and the op endpoints are untouched; clients never invent ops. |
| V | Temporal & append-only (NON-NEGOTIABLE) | **PASS** | Erasure **never** deletes/destructively-updates `crdt_ops` or `audit_log`; it crypto-shreds keys and pseudonymises via 042's hash-preserving sanitisation path so `verify()` still returns `ok: true` (FR-021, FR-022, SC-007). The append-only triggers (`0002`) remain in force and are asserted to reject any erasure-time UPDATE/DELETE of history (SC-008). Deprovision = membership-edge **tombstone** (soft-delete), not hard-delete (FR-012). Retention sweep tombstones + key-shred, never destructive history delete (FR-028). Every security/compliance event appends to `audit_log` via the existing `AuditService` (FR-015, FR-020, FR-025, FR-031). |
| VI | Idempotency & exactly-once | **PASS** | SCIM provisioning is idempotent on the IdP external id — a retried create yields exactly one account/membership/group node/edge (FR-013, SC-004). SSO replay defence keys on assertion/token id (`sso_assertion_replay`) so a replayed assertion mints no second session (FR-002). Erasure of an already-erased subject is an idempotent no-op (FR-025). The retention sweep is idempotent (already-tombstoned items skipped — FR-029). Hold place/release, erasure trigger, and retention-rule creation honor `Idempotency-Key` (FR-044). |
| VII | Sandbox & egress safety | **PASS (bounded)** | This epic runs no untrusted/third-party code. Egress is the controlled outbound to the configured IdP (OIDC token/JWKS endpoints) — a known, admin-configured host per connection, validated by issuer/audience, not arbitrary user-supplied URLs; SAML is assertion-in, no callout. No new workflow/connector sandbox surface is introduced. |
| VIII | Privacy & E2EE | **PASS (this is a core driver)** | The subject subgraph is the bounded personal-data unit for both export and erasure (FR-016). Erasure coexists with the append-only audit via crypto-shred + pseudonymise, exactly as Art. VIII mandates — never by deleting history (FR-021, FR-022). Data-minimisation: a DSAR export discloses only the subject's own contributions + minimal connecting references, not other subjects' PII (FR-018). E2EE projects' feature-matrix tradeoffs are unchanged; the per-subject key envelope is server-side authz/erasure state, not the E2EE content path. |
| IX | API & error discipline | **PASS** | All new `/v1` routes use the `{ data, meta }` envelope, machine-readable `ErrorCode`s, and never `500` on well-formed-but-rejected input — invalid assertion, malformed SCIM body, bad retention query (line/col), unauthorized request (FR-043, SC-013). SCIM endpoints emit the SCIM error schema. Admin Console panels render an error banner/boundary (never blank-screen) and a `401` triggers exactly one refresh+retry, never a loop (FR-042). |
| X | Clean / hexagonal architecture | **PASS** | SSO, SCIM, compliance, and retention logic live in **framework-agnostic packages** (`@novaflow/sso`/`scim`/`compliance`/`retention`) depending only on domain ports — no Fastify, no `pg` in domain. SSO is a **credential-resolution port** behind the single `resolvePrincipal` seam (`apps/sync-server/src/context.ts`); routes are untouched (FR-003, Art. X). The IdP/SCIM/crypto runtimes sit behind ports with simple adapters ("ports before runtimes"). Admin Console logic lives in `api-client` + `view-blocks`, reused by thin React presentation. |

No deviations require Complexity Tracking (see below).

## Project Structure

### Documentation (this feature)

```text
specs/057-enterprise-compliance/
├── spec.md              # Feature specification (already written)
├── plan.md              # This file (/speckit-plan output)
├── research.md          # Phase 0 — SAML/OIDC lib choice, SCIM mapping, crypto-shred key envelope, KEK source
├── data-model.md        # Phase 1 — sso/scim/subject-key/dsar/erasure/retention/legal-hold schema + veto edge
├── quickstart.md        # Phase 1 — configure SSO → SCIM provision → DSAR export → erase → retain → hold walkthrough
├── contracts/           # Phase 1 — JSON-schemas: SSO callback/metadata, SCIM Users/Groups, DSAR, erasure, retention, hold, admin
└── tasks.md             # Phase 2 — /speckit-tasks output (NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
packages/sso/                                # NEW package: @novaflow/sso (framework-agnostic credential resolution)
├── package.json                             # deps: @novaflow/shared-kernel, jose/openid-client, @node-saml/node-saml (behind ports)
├── src/
│   ├── index.ts                             # barrel: SsoService, SamlValidator, OidcValidator, SsoCredentialResolver
│   ├── ports.ts                             # IdpValidator port (validate(assertion) -> { issuer, subject, claims }); ReplayStore port
│   ├── saml.ts                              # SAML response: signature/issuer/audience/expiry verify; assertion-id extraction
│   ├── oidc.ts                              # OIDC auth-code+PKCE; ID-token issuer/aud/sig/nonce/expiry verify (JWKS)
│   ├── resolve.ts                           # SsoCredentialResolver: (validated identity) -> account+membership lookup -> Principal seed
│   ├── enforcement.ts                       # SSO-enforced vs password vs break-glass decision
│   ├── saml.unit.test.ts                    # signed/forged/expired/wrong-audience vectors (UNIT)
│   ├── oidc.unit.test.ts                    # ID-token validation + nonce/replay (UNIT)
│   └── sso-resolve.invariant.test.ts        # INVARIANT: role never above workspace_members; no cross-workspace; replay rejected (SC-002)

packages/scim/                               # NEW package: @novaflow/scim (SCIM 2.0 mapping, framework-agnostic)
├── package.json                             # deps: @novaflow/shared-kernel, @novaflow/graph-core (ports), @novaflow/permissions
├── src/
│   ├── index.ts                             # barrel: ScimService, scim schema mappers, ScimError
│   ├── schema.ts                            # SCIM User/Group resource <-> NovaFlow account/membership/group-node mapping
│   ├── errors.ts                            # SCIM error schema (status + scimType + detail) distinct from DomainError envelope
│   ├── users.ts                             # create/replace/patch/deactivate User; external-id idempotency; tombstone on active:false
│   ├── groups.ts                            # create/patch Group -> group-node; add/remove member -> membership edge (056 target)
│   ├── token.ts                             # per-connection bearer token mint/digest/verify (constant-time), distinct principal
│   ├── users.invariant.test.ts             # INVARIANT: deprovision tombstones edge + revokes sessions, audit intact (SC-003)
│   ├── idempotency.invariant.test.ts       # INVARIANT: replayed create on same external id -> exactly one effect (SC-004)
│   └── tenant-scope.invariant.test.ts      # INVARIANT: a token for A cannot touch B (SC-005)

packages/compliance/                         # NEW package: @novaflow/compliance (DSAR, erasure, legal-hold veto, subject subgraph)
├── package.json                             # deps: @novaflow/graph-core, @novaflow/audit, @novaflow/shared-kernel, @novaflow/novaql
├── src/
│   ├── index.ts                             # barrel: SubjectSubgraph, DsarExporter, Eraser, LegalHoldService
│   ├── subject-subgraph.ts                  # compute bounded subject subgraph (person node, authored, incident edges, audit, identity)
│   ├── dsar-export.ts                       # assemble machine-readable package + manifest; data-minimisation filter
│   ├── subject-key.ts                       # per-subject key envelope: derive/wrap/unwrap/shred (KEK port)
│   ├── eraser.ts                            # crypto-shred key + pseudonymise plaintext PII via audit hash-preserving path; idempotent
│   ├── pseudonym.ts                         # stable opaque token for a subject (deterministic, non-reversible)
│   ├── legal-hold.ts                        # place/release hold; veto-edge mapping; query-scoped re-evaluation; isUnderHold(node)
│   ├── ports.ts                             # KekProvider port (wrap/unwrap workspace KEK); HoldVetoChecker port
│   ├── subject-subgraph.unit.test.ts       # bounded set incl. authored + audit-as-actor/target, excl. other subjects (UNIT)
│   ├── dsar-minimisation.unit.test.ts      # other subjects' PII excluded; manifest categories present (UNIT, SC-006)
│   ├── eraser.invariant.test.ts            # INVARIANT: subject unreadable everywhere AND audit verify ok:true, 0 history rows touched (SC-007/008)
│   └── legal-hold.invariant.test.ts        # INVARIANT: a live hold vetoes every erasure + sweep over its scope (SC-010)

packages/retention/                          # NEW package: @novaflow/retention (rule validation + sweeper, framework-agnostic)
├── package.json                             # deps: @novaflow/novaql (scope parse/plan), @novaflow/graph-core, @novaflow/audit, @novaflow/compliance
├── src/
│   ├── index.ts                             # barrel: RetentionRule, RetentionSweeper, validateRule
│   ├── rule.ts                              # rule = NovaQL scope + age threshold + action; validate at definition (line/col errors)
│   ├── sweeper.ts                           # find in-scope+over-threshold+non-held -> tombstone+key-shred; idempotent; per-workspace
│   ├── rule.unit.test.ts                    # bad scope query -> precise line/col error, never throws raw (UNIT, FR-027)
│   ├── sweeper.integration.test.ts         # mixed dataset: exact matches tombstoned, others untouched, re-run no-op (INTEGRATION, SC-009)
│   └── sweeper.invariant.test.ts           # INVARIANT: held data is never swept; cross-workspace never matched (SC-005/SC-010)

packages/graph-core/src/
├── domain/edge-types.ts                     # EXTEND: add 'legal_hold' (veto) + reuse membership edge type to SYSTEM_EDGE_TYPES
└── domain/edge-types.unit.test.ts          # EXTEND: new system edge types registered

packages/permissions/src/
├── roles.ts                                 # EXTEND: Actions: sso:manage, scim:manage, dsar:export, data:erase, retention:manage, hold:manage
└── authz.invariant.test.ts                 # EXTEND: each new compliance Action requires the min role (no lower-role escalation)

packages/audit/src/
├── audit-service.ts                         # USED AS-IS: AuditService.append/verify; add the sanctioned pseudonymise-payload path (hash-preserving)
└── audit-chain.invariant.test.ts           # EXTEND: chain still verifies ok:true after a pseudonymise-on-erasure sanitisation

packages/novaql/src/                         # USED AS-IS: parse() line/col errors + plan() for retention/hold scope queries (no change)

packages/database/src/
├── migrations.ts                            # NEW migration 0007_enterprise_compliance (next free seq after 041/042/056):
│                                            #   sso_connections, federated_identities, sso_assertion_replay,
│                                            #   scim_connections, subject_keys, dsar_jobs, erasure_jobs,
│                                            #   retention_rules, legal_holds — all with workspace_id + indexes
├── schema.ts                                # CHANGED: add new tables to TABLES + TRUNCATE_ORDER (harness reset)
└── schema.integration.test.ts             # EXTEND: new tables + indexes present; workspace_id NOT NULL on each

apps/sync-server/src/
├── context.ts                               # CHANGED (doc-only seam contract): Principal additionally resolvable via SSO; ScimPrincipal type
├── resolve-principal.ts                     # CHANGED: register the @novaflow/sso credential resolver behind resolvePrincipal (no route change)
├── resolve-scim.ts                          # NEW: SCIM-token -> ScimPrincipal resolver (distinct from user/session principal)
├── routes-sso.ts                            # NEW: GET /v1/auth/sso/:conn/metadata; POST/GET /v1/auth/sso/:conn/callback (SAML+OIDC)
├── routes-scim.ts                           # NEW: /v1/scim/v2/Users + /Groups (POST/GET/PUT/PATCH/DELETE), SCIM error schema
├── routes-dsar.ts                           # NEW: POST/GET /v1/workspaces/:id/dsar/exports; GET export package
├── routes-erasure.ts                        # NEW: POST /v1/workspaces/:id/erasures (confirm step); GET status
├── routes-retention.ts                      # NEW: POST/GET/DELETE /v1/workspaces/:id/retention-rules; POST .../sweep (manual trigger)
├── routes-legal-hold.ts                     # NEW: POST/GET /v1/workspaces/:id/legal-holds; DELETE (release)
├── routes-admin.ts                          # NEW: GET sessions + DELETE session (revoke); GET/PATCH sso & scim connections; rotate scim token
├── routes.ts                                # CHANGED: register the new route modules; wire services into registerRoutes
├── retention-job.ts                         # NEW: durable background sweeper runner (scheduled), reuses RetentionSweeper
├── sso-routes.integration.test.ts          # NEW: SAML+OIDC happy path + forged/expired/replayed/no-membership rejections
├── scim-routes.integration.test.ts         # NEW: User/Group lifecycle, deprovision-then-no-principal, idempotent retry, SCIM errors
├── dsar-erasure-routes.integration.test.ts # NEW: export contents + erasure unreadable + chain verifies + double-erase no-op
├── retention-hold-routes.integration.test.ts # NEW: sweep tombstones in-scope, hold vetoes, release re-enables
├── sso-enforcement.invariant.test.ts       # NEW INVARIANT: SSO role <= membership role; break-glass owner keeps password (SC-002)
├── erasure-append-only.invariant.test.ts   # NEW INVARIANT: erasure never UPDATE/DELETEs history; triggers reject; verify ok:true (SC-007/008)
├── legal-hold-veto.invariant.test.ts       # NEW INVARIANT: held data survives sweep + erasure; eligible after release (SC-010)
└── api-tenant-scope.invariant.test.ts      # EXTEND: SCIM-token + SSO principal cannot cross workspaces (SC-005)

packages/api-client/src/
├── types.ts                                 # EXTEND: SsoConnection, ScimConnection, DsarExport, ErasureJob, RetentionRule, LegalHold, Session DTOs
└── client.ts                                # EXTEND: admin methods — listSessions/revokeSession, sso/scim connection CRUD + rotate token,
│                                            #         dsarExport, erase, retention rule CRUD + sweep, legal-hold place/release,
│                                            #         verifyAudit (042) + effectivePermission (056) re-exposed for the console

packages/view-blocks/src/                    # EXTEND: shared admin view-models (members/sessions/identity/trust/preview panels)

apps/web/src/
├── components/admin/admin-console.tsx       # NEW: shell with role-gated panels (Art. III affordances)
├── components/admin/members-panel.tsx       # NEW: list/role-change/remove/invite (reuses 041 routes)
├── components/admin/sessions-panel.tsx      # NEW: list + revoke session (revoked -> 401 next request)
├── components/admin/identity-panel.tsx      # NEW: SSO/SCIM connection status, enable/disable, rotate SCIM token
├── components/admin/trust-panel.tsx         # NEW: audit-chain verify (ok / brokenAt) — reuses 042
├── components/admin/permission-preview-panel.tsx # NEW: effective-permission preview + explanation — reuses 056
├── components/admin/compliance-panel.tsx    # NEW: DSAR export, erasure (double-confirm), retention rules, legal holds
├── components/admin/admin-console.unit.test.tsx  # NEW: non-admin sees no privileged affordances; error banner on failure (no blank screen)
└── lib/runtime.ts                           # USED AS-IS: AuthProvider.refresh single-flight 401 path reused by admin panels

apps/mobile/src/                             # UNCHANGED this epic (Admin Console is web-first; mobile parity out of scope for v1)
```

**Structure Decision**: Web-service + web-app + mobile monorepo (already established). The HOW is split
across **four new framework-agnostic domain packages** — `@novaflow/sso` (credential resolution behind the
`resolvePrincipal` seam), `@novaflow/scim` (SCIM mapping + token), `@novaflow/compliance` (subject
subgraph, DSAR, crypto-shred eraser, legal-hold veto), and `@novaflow/retention` (rule validation +
sweeper) — keeping Fastify handlers thin and every credential/IdP/crypto runtime swappable behind a port
(Art. X, "ports before runtimes"). SCIM Groups reuse the `nodes` table and 056's group-grant target;
membership and legal-hold veto edges reuse `edges` (new system edge types) rather than bespoke tables. Only
genuinely new durable config/job/key state needs DDL — one additive migration
(`0007_enterprise_compliance`). All Admin Console logic lives in shared client packages
(`@novaflow/api-client`, `@novaflow/view-blocks`) and is reused by thin React presentation; the SSO path
plugs into the existing seam with **zero route-handler changes** for principal resolution.

**Named safety invariants (Art. I trust spine):**
1. *Right-to-erasure renders all subject PII unreadable while the append-only audit chain still verifies
   `ok: true` with zero history rows deleted/updated* —
   `packages/compliance/src/eraser.invariant.test.ts` +
   `apps/sync-server/src/erasure-append-only.invariant.test.ts` (SC-007, SC-008).
2. *An active legal hold vetoes every retention sweep and erasure over the data it covers, and that data
   becomes eligible again only after release* — `packages/compliance/src/legal-hold.invariant.test.ts` +
   `apps/sync-server/src/legal-hold-veto.invariant.test.ts` (SC-010).
3. *An SSO assertion can never resolve a role higher than the one stored in `workspace_members`, nor resolve
   a principal across a workspace boundary, nor mint a second session from a replayed assertion* —
   `packages/sso/src/sso-resolve.invariant.test.ts` +
   `apps/sync-server/src/sso-enforcement.invariant.test.ts` (SC-002, SC-005).

**Adversarial review (risky slices):** SSO assertion validation, SCIM tenant-scoping + idempotency,
erasure-vs-append-only, and the legal-hold-vs-erasure collision each receive a focused red-team pass beyond
the invariant suites (forged/replayed assertions, cross-workspace SCIM tokens, erasure that tries to mutate
history, an erasure racing a hold placement), with structured logging + request ids on all new services.

*Re-check after Phase 1:* no new violations anticipated; no Complexity Tracking entries needed.

## Complexity Tracking

> No constitutional deviations. The design is additive and reuses existing seams: the single
> `resolvePrincipal` point (041), the `AuditService.append`/`verify` ledger + append-only triggers (042),
> the effective-permission engine + group-grant target (056), the `@novaflow/novaql` parser for scope-query
> line/col validation, and the `nodes`/`edges`/`audit_log`/`idempotency_keys` tables. The four new packages
> are mandated by Art. X (domain free of infrastructure; IdP/SCIM/crypto runtimes behind ports), not a
> deviation from it. Only genuinely new durable state (SSO/SCIM config, subject keys, DSAR/erasure job
> records, retention rules, legal holds) requires DDL — one additive migration. No table is dropped or
> reshaped; the append-only triggers are relied upon, never weakened. Section intentionally empty.
