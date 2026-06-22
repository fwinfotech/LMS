# Implementation Plan: Identity, Organizations & Access Control

**Branch**: `001-identity-orgs-access` | **Date**: 2026-06-11 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-identity-orgs-access/spec.md`

**Note**: Generated in autonomous (overnight) mode — all open questions were resolved from
the clarify focus list, the constitution, and the project's standing decisions, and are
recorded in [research.md](./research.md) (decisions R1–R15 + assumptions 1–8). Extension
hooks and the CLAUDE.md agent-context update were intentionally skipped: the orchestrator
owns them for tonight's run.

## Summary

Build the identity foundation every other feature keys off: accounts (verified email +
argon2id passwords + TOTP MFA), organizations as the tenant boundary, first-class
Memberships with six fixed roles enforced by a default-deny permission matrix, audit-ready
email invitations with domain restrictions, account-less guest identities for low-friction
meeting joins, and the audit-event recording interface that feature 009 will harden into the
tamper-evident backbone. Backend is new NestJS modules in `apps/api` over additive Prisma
models in `packages/database` (tenant scoping enforced by a Prisma client extension at the
data-access layer); the OpenAPI 3.1 contract drives the regenerated `@repo/api-client`,
self-service screens in `apps/web`, and org-administration screens in `apps/admin`.

## Technical Context

**Language/Version**: TypeScript 5.9 (strict + `noUncheckedIndexedAccess`,
`exactOptionalPropertyTypes`, `noImplicitOverride`, `useUnknownInCatchVariables`,
`verbatimModuleSyntax`; `any` prohibited) on Node.js 24 LTS; ESM everywhere (`"type": "module"`, NodeNext).

**Primary Dependencies**: NestJS 11 (`@nestjs/common/core/platform-express/swagger/schedule`),
Prisma 7.8 + `@prisma/adapter-pg`, `nestjs-pino`/pino, class-validator/class-transformer,
Zod 4; **new for this feature**: `jose` (JWT — access/challenge/guest tokens),
`otpauth` (TOTP RFC 6238), `@noble/hashes` (argon2id, SHA-256 — pure JS, no native builds),
`openapi-msw` (dev-only, typed MSW handlers in web/admin). Frontends: React 19 + Vite 7,
React Router v7 (library mode), TanStack Query v5, RHF + `@hookform/resolvers`,
react-i18next (en + hi).

**Storage**: PostgreSQL 17 (dev: `postgresql://videomeet:videomeet@localhost:5434/videomeet`;
prod: AWS Mumbai — DPDP residency). Additive migration onto
`packages/database/prisma/schema.prisma` (12 new models, 6 enums — see
[data-model.md](./data-model.md)); two partial unique indexes as raw SQL mirrored in
`prisma/migrations-extra/identity_constraints.sql` (Article XVI).

**Testing**: Vitest 4 across all workspaces; API integration tests boot Nest test modules
against the dev Postgres with in-process port adapters (email, breach list); web/admin via
@testing-library/react + MSW handlers typed from the generated OpenAPI schema. Mandatory
suites: exhaustive FR-017 matrix test (SC-003), two-org isolation suite (SC-004), invitation
lifecycle 409 paths, MFA gate + lockout, auditor write-attempt suite (SC-010).

**Target Platform**: Linux server (API), evergreen browsers (web/admin SPAs); Windows dev parity.

**Project Type**: pnpm monorepo web application — `apps/api` + `apps/web` + `apps/admin` +
`packages/{database,api-client,shared}` (existing scaffold; no new workspaces).

**Performance Goals**: SC-001/002/005 journey times (org setup < 5 min, onboarding < 3 min,
guest join < 60 s); auth middleware overhead (JWT verify + session/membership lookup) p95
< 30 ms on dev hardware; argon2id verify in the low hundreds of ms by design (R5).

**Constraints**: immediate revocation/role-change effect (FR-011/FR-016) ⇒ per-request DB
authority, no role claims in JWTs (R7); default-deny enforced mechanically (R8); tenant
scoping at the data-access layer (R9); no secrets recoverable at rest except the AES-GCM TOTP
secret (R15); no live external calls in dev/tests (ports + dev adapters); additive-only
schema changes.

**Scale/Scope**: MVP+V1 slices of the spec in full — 7 user stories, 43 FRs, ~49 endpoints
across 6 contract files, ~21 web/admin screens. V2 items (SSO/SCIM, extra MFA factors,
multi-org concurrency) stay unimplemented and documented.

## Constitution Check

*GATE: evaluated before Phase 0 research; re-evaluated after Phase 1 design — both passes
recorded below. One exception is recorded in Complexity Tracking.*

| Article | Assessment | Result |
|---|---|---|
| I Security by Default | RBAC, MFA gating, lockout, audit events are defaults; nothing opt-in. No insecure-config path exists in this feature. | PASS |
| II Niche-Aware UX | Role labels ("Host/Practitioner" → "Practitioner" for tele-therapy default) come from i18n keys per vertical; the six underlying roles are invariant (spec Assumptions). Identity surfaces are mostly vertical-neutral by nature. | PASS |
| III Low-Friction Joining | Guest path = display name only; no account/password/email (FR-039, contracts/guests.md). | PASS |
| IV Compliance Posture First | DPDP basis recorded at capture (TermsAcceptance; guest basis structural), residency via in-region Postgres, rights endpoints (export/correct/erase) in contracts/account.md. | PASS |
| V Workflow Over Bloat | Foundation for delivering sessions + proving compliance; every endpoint traces to an FR. | PASS |
| VI Least Privilege | Six fixed roles, typed matrix (R1), Auditor structurally read-only, default-deny as mechanism not convention (R8). | PASS |
| VII Multi-Tenant Isolation | `organizationId` on all org data + tenant-scoped Prisma client extension at the data-access layer (R9); partial unique indexes enforce membership invariants in the DB; cross-tenant ⇒ 404. | PASS |
| VIII Privacy & Consent | Terms acceptance versioned, timestamped, append-only, re-collected on version change. | PASS |
| IX Data Minimization | Guests: name+scope+timestamps only; no session IPs (assumption 6); shortest-defensible token TTLs (R15). Org-configurable retention for identity events arrives with 009's backbone — noted, not violated (no retention knob is *removed*). | PASS |
| X Server-Authoritative Scheduling | Invitation/session/enrollment expiry decided server-side; use-time checks authoritative + idempotent `@nestjs/schedule` sweeper with `FOR UPDATE SKIP LOCKED` (R12); each sweeper logs a structured per-run heartbeat so a missed tick is detectable (health-monitored). | PASS |
| XI Contract-First API | OpenAPI 3.1 emitted from `@nestjs/swagger` is the single contract; contracts/ documents what it must contain; clients regenerated, never hand-written. | PASS |
| XII Idempotency & Safe Retries | All invalid transitions → explicit 409 codes (contracts/README.md table); refresh rotation + reuse detection; sweeper idempotent; no machine-invoked webhooks in this feature. | PASS |
| XIII Observability | Existing correlation-id middleware reused; correlation id flows into every audit event; pino redaction extended for token/secret fields; no `console.log` (lint-enforced). | PASS |
| XIV Tamper-Evident Audit Log | **Exception (recorded below)**: hash chain + DB-level append-only triggers are feature 009's deliverable. 001 emits every required event through the single `AuditRecorder` port into the 009-shaped `AuditEvent` table, append-only by convention (create+read repository only), exactly as spec FR-040 prescribes. | EXCEPTION |
| XV Tests Are Mandatory | Test plan keyed to acceptance criteria incl. negative paths (denials, invalid transitions, write attempts) — see quickstart.md "Automated validation". Auth is a critical path ⇒ highest coverage. | PASS |
| XVI Reproducible Migrations | One additive Prisma migration; raw-SQL partial indexes inside the migration and mirrored append-only in `prisma/migrations-extra/identity_constraints.sql` (data-model.md "Migration plan"). | PASS |
| XVII Type Safety & Boundary Validation | Strict config inherited from `tsconfig.base.json`; class-validator DTOs + global ValidationPipe at HTTP boundary; Zod for shared schemas (password policy); no `any`. | PASS |
| XVIII Quality Gates | `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build` must be green before the stage reports success. | PASS |
| XIX Generated Clients Only | web/admin consume `@repo/api-client` exclusively (existing `use-health.ts` pattern followed). | PASS |
| XX Frontend Testing & Contract Mocks | Component tests per screen; single MSW layer typed from the generated schema via `openapi-msw` (R14) — mocks cannot drift from the contract. | PASS |
| Cross-cutting | WCAG 2.2 AA acceptance criterion for participant-facing surfaces (guest join, sign-up/sign-in, invitation acceptance); all strings via i18n keys (en + hi); default-deny = denial + audit event. | PASS |

**Post-design re-check (after Phase 1)**: the design artifacts introduced no new violations.
The Article XIV exception is unchanged and remains scheduled for closure by feature 009.
Gate result: **PASS with 1 recorded exception**.

## Project Structure

### Documentation (this feature)

```text
specs/001-identity-orgs-access/
├── plan.md              # This file
├── spec.md              # Feature specification (input)
├── research.md          # Phase 0 — decisions R1–R15 + recorded assumptions
├── data-model.md        # Phase 1 — Prisma additions, indexes, constraints, event catalog
├── quickstart.md        # Phase 1 — local validation guide
├── contracts/           # Phase 1 — endpoint contracts
│   ├── README.md        #   conventions, error envelope, 403/409 semantics, code catalog
│   ├── auth.md          #   signup/verify/signin/MFA challenge/refresh/reset
│   ├── account.md       #   /me: profile, sessions, MFA, terms, export, erasure
│   ├── organizations.md #   org CRUD, domains, members, role change, revocation
│   ├── invitations.md   #   create/list/revoke/preview/accept
│   ├── guests.md        #   join authorizations, identify/resume
│   └── audit-events.md  #   identity/access event history
├── checklists/          # (pre-existing) requirements checklist
└── tasks.md             # Phase 2 output (/speckit.tasks — NOT created by this command)
```

### Source Code (repository root)

```text
apps/api/src/
├── app.module.ts                  # extended: new feature modules registered; global guards
├── correlation-id.middleware.ts   # existing — reused for audit correlation ids
├── common/                        # NEW: error envelope filter, @Public()/@CurrentActor() decorators
├── auth/                          # NEW: AuthModule — signup/verify/signin/refresh/signout,
│   ├── auth.controller.ts         #      password forgot/reset, MFA challenge
│   ├── auth.service.ts
│   ├── token.service.ts           #      jose JWTs: access/mfa_challenge/guest purposes (R7)
│   ├── password.service.ts        #      argon2id via @noble/hashes + policy + breach port (R5)
│   ├── lockout.service.ts         #      FR-003 counters
│   ├── guards/                    #      AuthGuard (global), Public decorator
│   └── dto/
├── accounts/                      # NEW: /me — profile, sessions, email change, terms, export, erasure
├── mfa/                           # NEW: enrollment, confirm, recovery codes, TOTP via otpauth (R4)
├── organizations/                 # NEW: org create/read/update, domain restrictions
├── memberships/                   # NEW: directory, role change, revocation, leave, member MFA/password reset
├── invitations/                   # NEW: lifecycle + acceptance transaction + expiry sweeper (R12)
├── guests/                        # NEW: join authorizations, identify/resume (R3)
├── rbac/                          # NEW: PermissionsGuard, @RequirePermission/@OrgScoped (R8)
├── audit/                         # NEW: AuditRecorder port + events read API (R10)
└── email/                         # NEW: EmailPort + DevMailboxAdapter + SMTP stub (R11)

apps/api/test/                     # integration suites: rbac-matrix, tenant-isolation,
                                   # invitation-lifecycle, mfa-lockout, auditor-write-attempts

packages/database/
├── prisma/schema.prisma           # additive models/enums (data-model.md)
├── prisma/migrations/<ts>_identity_orgs_access/   # incl. raw partial unique indexes
├── prisma/migrations-extra/identity_constraints.sql  # NEW append-only mirror (Article XVI)
└── src/
    ├── index.ts                   # re-export new types + createTenantClient
    └── tenant.ts                  # NEW: tenant-scoping Prisma client extension (R9)

packages/shared/src/
├── rbac.ts                        # NEW: Permission union + ROLE_PERMISSIONS matrix (R1)
├── password-policy.ts             # NEW: shared Zod schema (R5)
└── brand.ts                       # extended: InvitationId/MembershipId/GuestIdentityId brands

packages/api-client/src/schema.ts  # regenerated from emitted OpenAPI (committed)

apps/web/src/                      # self-service (R14)
├── pages/auth/                    # signup, verify-email, signin, mfa-challenge, forgot, reset
├── pages/invite/accept.tsx
├── pages/join/                    # guest join — WCAG 2.2 AA, en+hi
├── pages/org/create.tsx
├── pages/account/                 # profile, password, sessions, mfa, privacy (export/erase)
├── hooks/                         # TanStack Query over @repo/api-client only
└── locales/{en,hi}.ts             # extended

apps/admin/src/                    # org administration (R14)
├── pages/members/                 # directory, role editor, access history
├── pages/invitations/
├── pages/settings/                # org profile + domain restrictions
├── pages/audit/                   # identity/access events
├── hooks/
└── locales/{en,hi}.ts
```

**Structure Decision**: Existing pnpm-workspace scaffold, extended in place — no new
workspaces. Backend follows the established `apps/api/src/<feature-module>/` NestJS layout
(health/ is the model); data layer stays in `packages/database` with the single
`createPrismaClient` entry plus the new tenant extension; both SPAs keep the
`pages/ + hooks/ + locales/` convention already in the repo. Screen split per the feature's
plan prompt: `apps/admin` is the org-administration surface, `apps/web` the self-service and
guest surface.

## Phase 0 — Research (complete)

All clarify-focus items and technical unknowns resolved in [research.md](./research.md):
R1 matrix-as-code · R2 membership + partial unique index · R3 two-token guest model ·
R4 TOTP (`otpauth`) + AES-GCM secret + hashed recovery codes · R5 **argon2id via
`@noble/hashes` (recorded KDF choice; scrypt fallback documented)** · R6 DPDP basis & rights ·
R7 jose access JWT + rotating refresh, DB-authoritative per request · R8 default-deny guard
chain with audited denials · R9 tenant-scoped Prisma extension · R10 AuditRecorder port
pre-009 · R11 EmailPort/DevMailbox · R12 idempotent expiry sweeper · R13 raw-SQL constraints ·
R14 frontend split + `openapi-msw` · R15 token at-rest matrix.

## Phase 1 — Design & Contracts (complete)

- [data-model.md](./data-model.md): 12 models, 6 enums, indexes, state machines, the
  FR-040 event-action catalog, and the migration plan (additive only).
- [contracts/](./contracts/README.md): ~49 endpoints with request/response DTO shapes,
  permission requirements per FR-017, and binding 403/409 semantics (403 = authenticated but
  not permitted, incl. MFA gate; 409 = invalid state transition per Article XII; 404 for
  cross-tenant invisibility).
- [quickstart.md](./quickstart.md): runnable per-user-story validation + the automated gate
  commands.
- Agent context update: **skipped intentionally** (orchestrator-owned; recorded in research
  assumptions).

## Phase 2 preview (for /speckit.tasks — not executed here)

Sequence: schema + migration → packages/shared rbac/policy → audit + email ports → auth core
(signup/verify/signin/sessions) → RBAC guards (blocks everything downstream — critical path)
→ orgs/memberships → invitations + domain restrictions → MFA → guests → audit read API →
web/admin screens (MSW-first) → exhaustive matrix/isolation suites. MFA, domain-restriction,
and tenant-isolation tasks are critical-path with required tests (feature's tasks note).

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|--------------------------------------|
| **Article XIV (partial)** — audit events written to an append-only-by-convention `AuditEvent` table without hash chaining or DB-level `BEFORE UPDATE/DELETE` triggers in this feature; `TermsAcceptance` consent rows share the same append-only-by-convention status until 009's triggers land | The tamper-evident backbone (hash chain, append-only triggers, evidence export) is feature 009's deliverable per the blueprint build order; spec FR-040 explicitly directs 001 to emit through the same recording interface "until it lands … so no event is lost". 001 ships the port, the 009-shaped schema, and write-once repository discipline, so 009 only hardens storage — no event emitted tonight is lost or reshaped. | Building the hash chain inside 001 was considered and rejected: it duplicates 009's core scope, risks two divergent chain implementations needing a re-chain migration, and delays the P0 identity foundation every other feature blocks on. Recording the deferral as an exception is the constitution-sanctioned path (Compliance & Exceptions §2); closure is scheduled with feature 009. |

No other deviations: all remaining articles pass as designed.
