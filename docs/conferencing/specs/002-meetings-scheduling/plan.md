# Implementation Plan: Meeting Creation & Scheduling

**Branch**: `002-meetings-scheduling` | **Date**: 2026-06-11 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/002-meetings-scheduling/spec.md`

**Note**: Generated in autonomous (overnight) mode — every open question was resolved from the
clarify focus list, the constitution, and the project's standing decisions, and is recorded in
[research.md](./research.md) (decisions R1–R14 + assumptions 1–10) and the spec's Clarifications
(C1–C9). Extension hooks and the CLAUDE.md agent-context update are intentionally skipped: the
orchestrator owns them for tonight's run.

## Summary

Build server-authoritative meeting creation and scheduling on top of feature 001: instant,
scheduled, and recurring meetings (RFC 5545 recurrence via the `rrule` library, expanded against a
stored IANA timezone into per-occurrence UTC instants with DST-correct wall-clock preservation);
single-occurrence vs whole-series edit/cancel semantics with override/skip exceptions; distinct
host vs participant join links (signed scoped expiring tokens reusing the 001 token pattern, with
participant identity captured through the 001 guest model — no account); a rolling occurrence
materialization horizon and an idempotent reminder schedule, both fired server-side via
`@nestjs/schedule` + Postgres `FOR UPDATE SKIP LOCKED` (the 001 sweeper idiom); `.ics` calendar
export; and audit events for every trust-relevant change through the existing `AuditRecorder` port.
Backend is a new `MeetingsModule` family in `apps/api` over additive Prisma models in
`packages/database` (tenant scoping via the existing `createTenantClient` extension); the OpenAPI
3.1 contract drives the regenerated `@repo/api-client`, the practitioner scheduler + participant
join surface in `apps/web`, and org-wide meeting/delegation/audit views in `apps/admin`. Capabilities
owned by higher-numbered features (audit hardening 009, consent 012, attendance 013, templates 011,
plan limits 015, reminder delivery 016, calendar sync V2) are consumed through ports with safe
default adapters and recorded under **Deferred dependencies**.

## Technical Context

**Language/Version**: TypeScript 5.9 (strict + `noUncheckedIndexedAccess`,
`exactOptionalPropertyTypes`, `noImplicitOverride`, `useUnknownInCatchVariables`,
`verbatimModuleSyntax`; `any` prohibited) on Node.js 24 LTS; ESM everywhere (`"type": "module"`,
module NodeNext).

**Primary Dependencies**: NestJS 11 (`@nestjs/common/core/platform-express/swagger/schedule`),
Prisma 7.8 + `@prisma/adapter-pg`, `nestjs-pino`/pino, class-validator/class-transformer, Zod 4;
reused from 001: `jose` (signed join tokens — new `meeting_host`/`meeting_participant` purposes);
**new for this feature**: `rrule` (^2.8, pure JS — RFC 5545 expansion, R1), `luxon` (^3, pure JS —
zone-aware instant math + DST gap/overlap resolution, R2), `ics` (^3, pure JS — `.ics` generation,
R8). Frontends: React 19 + Vite 7, React Router v7, TanStack Query v5, RHF + `@hookform/resolvers`,
react-i18next (en + hi), `openapi-msw` (dev-only typed MSW handlers). All three new libs are pure
JavaScript (no native build → no `pnpm-workspace.yaml allowBuilds` change needed).

**Storage**: PostgreSQL 17 (dev: `postgresql://videomeet:videomeet@localhost:5434/videomeet`;
prod: AWS Mumbai — DPDP residency). One additive migration onto
`packages/database/prisma/schema.prisma`: 7 new enums, 6 new models (`Meeting`, `RecurrenceRule`,
`MeetingOccurrence`, `JoinLink`, `ReminderScheduleEntry`, `MeetingDelegation`), one additive column
on the existing `Organization` (`defaultTimezone`), and back-relations — see [data-model.md](./data-model.md).
No non-declarative SQL required (the `append_only.sql` triggers stay feature 009's deliverable).

**Testing**: Vitest 4 across all workspaces; API integration tests boot Nest test modules against the
dev Postgres with in-process port adapters (notification, plan-limits, template). Mandatory suites
keyed to acceptance criteria: timezone/DST occurrence suite (SC-003), single-vs-series edit suite
(SC-004), join-link privilege-separation + scope suite (SC-005), cancellation-invalidates-links suite
(SC-006), meeting-audit-completeness suite (SC-007), two-org meeting isolation suite (SC-008),
reminder exactly-once/idempotency suite (SC-009), `.ics` export suite (SC-010), role/delegation matrix
+ auditor-write-attempt suite (SC-011), plan-limit seam suite (SC-012). Web/admin via
@testing-library/react + MSW typed from the generated OpenAPI schema.

**Target Platform**: Linux server (API), evergreen browsers (web/admin SPAs); Windows dev parity.

**Project Type**: pnpm monorepo web application — `apps/api` + `apps/web` + `apps/admin` +
`packages/{database,api-client,shared}` (existing scaffold; no new workspaces).

**Performance Goals**: SC-001/002 journey times (instant meeting + shareable link < 30 s; scheduled
< 90 s; recurring weekly series < 2 min); recurrence expansion + materialization for a typical series
(≤ horizon) completes in well under the create request budget; reminder/materialization sweepers
process a tick's due rows within the minute bucket on dev hardware.

**Constraints**: server-authoritative scheduling (Article X) — occurrence materialization, reminder
firing, and link validity are computed server-side, idempotently, with `FOR UPDATE SKIP LOCKED` +
per-run heartbeat (R6/R9); immediate revocation on cancel (DB row authoritative on every join, not
the JWT — R3); tenant scoping at the data-access layer for all 6 new models (Article VII); UTC + IANA
tz storage, never local-only (R2); additive-only schema changes (build-order rule); no live external
calls in dev/tests (SFU/email/SMS/calendar-sync/billing behind ports/stubs).

**Scale/Scope**: MVP + V1 slices of the spec in full — 8 user stories, 39 FRs, ~30 endpoints across
6 contract files, ~12 web/admin screens. Build order within the feature (tasks note): instant +
scheduled (US2) first, then recurrence (US1), then links/cancel/templates/calendar/reminders/
delegation. V2 items (two-way calendar sync) stay unimplemented, documented (FR-034, C7).

## Constitution Check

*GATE: evaluated before Phase 0 research; re-evaluated after Phase 1 design — both passes recorded
below. One exception is recorded in Complexity Tracking (inherited from feature 001).*

| Article | Assessment | Result |
|---|---|---|
| I Security by Default | Bounded join windows (R7), per-occurrence link scoping, immediate link revocation on cancel, default-deny meeting permissions, and an audit event for every trust-relevant change are defaults; no insecure-config path. Admission *policy* default is carried for feature 003 (waiting-room default), not weakened here. | PASS |
| II Niche-Aware UX | Meeting model is vertical-neutral (spec Assumptions); niche defaults arrive via templates (011, consumed through a port) and i18n labels (tele-therapy MVP default). Scheduler/join strings are i18n keys (en + hi). | PASS |
| III Low-Friction Joining | Participant join = display name only via the 001 guest model; no account/password/email (FR-022, contracts/join-links.md `POST /join/participant`). | PASS |
| IV Compliance Posture First | In-region storage (DPDP residency); UTC + IANA tz correctness for regulated scheduling; every create/edit/cancel/link/reminder audited; data-minimization via the materialization horizon (no infinite occurrence rows). | PASS |
| V Workflow Over Bloat | Every endpoint traces to an FR enabling a practitioner to run/manage sessions or prove compliance; no speculative surface (two-way sync deferred to V2). | PASS |
| VI Least Privilege | Meeting permissions added to the typed 001 matrix; HOST own-scope as a data-access filter; Assistant gated behind explicit delegation; Auditor read-only with audited write attempts; default-deny inherited from the 001 guard chain. | PASS |
| VII Multi-Tenant Isolation | All 6 new models carry `organizationId` and are registered in `TENANT_OWNED_MODELS`; access via `createTenantClient`; cross-tenant ids ⇒ 404; isolation suite (SC-008) across every list/lookup/export/join surface. | PASS |
| VIII Privacy & Consent | No new consent surface here; template-declared required steps (incl. consent) are **recorded, never skipped** (FR-031) for feature 012 to enforce — this feature does not bypass a declared consent step. | PASS |
| IX Data Minimization & Retention | Occurrences materialized only within a rolling horizon (R6), not infinitely; join links/reminders carry only ids/scopes/timestamps; participant join captures name only. Org-configurable retention for meeting data attaches with the admin console (014) — noted, no retention knob removed. | PASS |
| X Server-Authoritative Scheduling | Occurrence materialization extension AND reminder firing are server-side, idempotent (guarded `updateMany` on a `PENDING` state under `FOR UPDATE SKIP LOCKED`), bucketed by due-time, with per-run heartbeat logs; missed tick handled per policy and treated as P0 (R6/R9, contracts/reminders.md). Clients never hold scheduling truth. | PASS |
| XI Contract-First API | OpenAPI 3.1 from `@nestjs/swagger` is the single contract; contracts/ documents what it must contain; `@repo/api-client` regenerated, never hand-written; `.ics` consumed via the generated client (`parseAs`). | PASS |
| XII Idempotency & Safe Retries | Invalid transitions → explicit 409 (`INVALID_MEETING_STATE`, `MEETING_NOT_STARTED`, `MEETING_ENDED`, `MEETING_CANCELLED`); sweepers idempotent; reminder firing exactly-once; occurrence materialization idempotent via `@@unique(meetingId, originalStartsAt)`. | PASS |
| XIII Observability | Existing correlation-id middleware reused; correlation id flows into every meeting audit event and every sweeper run; pino redaction extended for join-token/url fields; no `console.log` (lint-enforced). | PASS |
| XIV Tamper-Evident Audit Log | **Exception (recorded below, inherited from 001)**: hash chain + DB-level append-only triggers are feature 009's deliverable. 002 emits every required meeting event through the single `AuditRecorder` port into the 009-shaped `AuditEvent` table (append-only by convention), exactly as FR-025 prescribes ("backbone owned by feature 009; until it lands, events are captured through the same recording interface so none is lost"). | EXCEPTION |
| XV Tests Are Mandatory | Test plan keyed to acceptance criteria incl. negative paths (invalid transitions, scope mismatch, privilege separation, denied delegation, auditor writes, plan-limit refusal) — quickstart.md "Automated validation". Scheduling/admission-adjacent paths are critical-path ⇒ highest coverage. | PASS |
| XVI Reproducible Migrations | One additive Prisma migration; no schema rewrite of other features (only an additive `Organization.defaultTimezone` column). No migrations-extra change. | PASS |
| XVII Type Safety & Boundary Validation | Strict config inherited from `tsconfig.base.json`; class-validator DTOs + global ValidationPipe at the HTTP boundary; IANA-tz and RRULE strings validated; Zod for any external calendar payloads (none ingested at MVP — export only); no `any`. | PASS |
| XVIII Quality Gates | `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build` must be green before the stage reports success; contract regen (`@repo/api-client generate`) after API changes. | PASS |
| XIX Generated Clients Only | web/admin consume `@repo/api-client` exclusively (the 001 `use-*.ts` hook pattern followed), including the `.ics` text response. | PASS |
| XX Frontend Testing & Contract Mocks | Component tests per screen; single MSW layer typed from the generated schema via `openapi-msw` — mocks cannot drift from the contract. | PASS |
| Cross-cutting | WCAG 2.2 AA acceptance criterion for participant-facing surfaces (join screens, scheduler); all strings via i18n keys (en + hi); timezone display localized to the viewer; default-deny = denial + audit event. | PASS |

**Post-design re-check (after Phase 1)**: the design artifacts introduced no new violations. The
Article XIV exception is unchanged and remains scheduled for closure by feature 009. Gate result:
**PASS with 1 recorded exception**.

## Deferred dependencies (build-order seams)

Capabilities owned by higher-numbered features are consumed via ports with safe default adapters,
per the orchestrator's build-order rule. Each is replaced (not rebuilt) when its owning feature lands.

| Capability | Owner | Seam in this feature | Default tonight |
|---|---|---|---|
| Tamper-evident hash-chained audit store + append-only triggers | 009 | Existing `AuditRecorder` port (shared `AuditPort`); new meeting actions registered in the action catalog | Append-only-by-convention `AuditEvent` table (recorded Article XIV exception, inherited from 001). Meeting events flow through the same port so 009 only hardens storage. **When 009 lands**: verify meeting events flow through the hardened store (add a test). |
| Lobby / waiting room / admission decisions | 003 | `Meeting.admissionPolicy` default value stored + carried; `POST /join/participant` hands off to admission at the next step | Value stored only; no holding/admitting here. |
| In-call media (SFU) | 004 | `POST /join/host` issues a short-lived host-scoped token; layout/recording defaults stored | No LiveKit calls; token mint only. |
| Recording default | 008 | `Meeting.recordingDefault` stored | Value stored; recording behavior not built. |
| Niche template catalog + required-step enforcement | 011 | `MeetingTemplatePort` (resolve template config) | `NoTemplateAdapter` → plain org defaults; required steps **recorded** on the meeting, never skipped (FR-031). |
| Consent enforcement | 012 | Required-steps declaration recorded on the meeting | Recorded for 012 to enforce; not bypassed. |
| Attendance | 013 | Required-steps declaration recorded | Recorded for 013. |
| Plan-tier limit values | 015 | `PlanLimitsPort` | `UnlimitedPlanLimitsAdapter` → no limit (creation proceeds); enforcement point exists (FR-039). |
| Reminder delivery (email/SMS) | 016 | `NotificationPort` | `LoggingNotificationAdapter` → logs delivery intent, no send (the `reminder.fired` audit is emitted by the `ReminderSweeper`, not the adapter, so it is exactly-once regardless of binding). **Scheduling truth lives here.** |
| Two-way calendar sync | 019 (V2) | `CalendarSyncPort` (declared, no adapter) | No Google/MS/Apple calls; `.ics` export only (C7/FR-034). |
| Org-mediated host reassignment on membership revoke | 014 | Meetings are **not** orphaned silently (edge case) — future occurrences flagged for reassignment/cancel per policy | Reassignment surface is 014; this feature ensures no silent deletion + audits the path. |

## Project Structure

### Documentation (this feature)

```text
specs/002-meetings-scheduling/
├── plan.md              # This file
├── spec.md              # Feature specification (input)
├── research.md          # Phase 0 — decisions R1–R14 + assumptions 1–10
├── data-model.md        # Phase 1 — Prisma additions, enums, indexes, audit catalog, migration plan
├── quickstart.md        # Phase 1 — local validation guide
├── contracts/           # Phase 1 — endpoint contracts
│   ├── README.md        #   conventions, NEW error codes, 403/409 semantics, permission additions
│   ├── meetings.md      #   create (instant/scheduled/recurring), read, list, update, reschedule, cancel, start/end
│   ├── occurrences.md   #   occurrence list/read; single edit/skip/cancel; series edit/cancel
│   ├── join-links.md    #   issue/list/revoke; public resolve/participant/host join (reuses 001 guest)
│   ├── delegations.md   #   Assistant→Host scheduling delegation
│   ├── calendar.md      #   .ics export (meeting + occurrence)
│   └── reminders.md     #   reminder schedule read + firing seam (NotificationPort)
└── tasks.md             # Phase 2 output (/speckit.tasks — NOT created by this command)
```

### Source Code (repository root)

```text
apps/api/src/
├── app.module.ts                  # extended: MeetingsModule registered (guards/pipe/filter unchanged)
├── config/env.ts                  # extended: MEETINGS_MATERIALIZE_HORIZON_DAYS, JOIN_WINDOW_OPEN_MIN,
│                                  #   JOIN_GRACE_MIN, REMINDER_OFFSETS_MIN (Zod-validated, defaults)
├── auth/token.service.ts          # extended: meeting_host / meeting_participant token purposes (R3)
├── audit/meeting-events.ts        # NEW: typed meeting audit-event constructors (mirrors identity-access-events.ts)
├── audit/audit-recorder.service.ts # extended: widen runtime KNOWN_ACTIONS to include MEETING_ACTIONS (tasks T016b)
├── common/error-codes.ts          # extended: meeting/join/state error codes (contracts/README.md)
└── meetings/                      # NEW module family
    ├── meetings.module.ts
    ├── meetings.controller.ts     # create/read/list/update/reschedule/cancel/start/end
    ├── meetings.service.ts        # lifecycle, plan-limit + template + delegation orchestration, audit
    ├── occurrences.controller.ts  # occurrence list/read; single edit/skip/cancel; series edit/cancel
    ├── occurrences.service.ts
    ├── recurrence.service.ts      # rrule expansion + luxon DST-correct UTC instants (R1/R2)
    ├── materialization.sweeper.ts # rolling-horizon extension (FOR UPDATE SKIP LOCKED + heartbeat, R6)
    ├── join-links.controller.ts   # member issue/list/revoke
    ├── join.controller.ts         # @Public() resolve / participant / host (reuses 001 guest flow, R3)
    ├── join-links.service.ts      # token mint/verify (DB-authoritative), window + scope checks (R3/R7)
    ├── delegations.controller.ts  # grant/list/revoke
    ├── delegations.service.ts
    ├── reminders.controller.ts    # reminder schedule read
    ├── reminders.service.ts       # compute/recompute/cancel reminder rows (R9)
    ├── reminder.sweeper.ts        # idempotent firing → NotificationPort + audit (R9, Article X)
    ├── calendar.controller.ts     # .ics export (meeting + occurrence)
    ├── calendar.service.ts        # ics generation from stored RRULE + overrides (R8)
    ├── plan-limits.port.ts        # + UnlimitedPlanLimitsAdapter default (R4/C4 — feature 015 seam)
    ├── notification.port.ts       # + LoggingNotificationAdapter default (R9/C9 — feature 016 seam)
    ├── meeting-template.port.ts   # + NoTemplateAdapter default (R10/C8 — feature 011 seam)
    ├── calendar-sync.port.ts      # declared only, no adapter (V2 — C7/FR-034)
    └── dto/meetings.dto.ts        # class-validator DTOs + @ApiProperty (explicit types — repo gotcha)

apps/api/test/                     # integration suites (Vitest):
                                   # us2-instant-scheduled, us1-recurrence-dst, single-vs-series-edit,
                                   # join-link-scope-privilege, cancel-invalidates-links,
                                   # meeting-tenant-isolation, reminder-idempotency, ics-export,
                                   # role-delegation-matrix, plan-limit-seam, meeting-audit-completeness

packages/database/
├── prisma/schema.prisma           # additive: 7 enums, 6 models, Organization.defaultTimezone + back-relations
├── prisma/migrations/<ts>_meetings_scheduling/   # one additive migration
└── src/
    ├── index.ts                   # re-export new models/enums
    └── tenant.ts                  # add 6 new models to TENANT_OWNED_MODELS

packages/shared/src/
├── rbac.ts                        # extended: meeting permissions + role grants (R5)
├── audit.ts                       # extended: meeting action catalog (R13)
├── recurrence.ts                  # NEW (optional): shared recurrence DTO/zod shape if reused web-side
└── brand.ts                       # extended: OccurrenceId / JoinLinkId brands (MeetingId already exists)

packages/api-client/src/schema.ts  # regenerated from emitted OpenAPI (committed)

apps/web/src/                      # practitioner scheduler + participant join (R14)
├── pages/meetings/                # list, create (instant/scheduled/recurring), detail, recurrence editor,
│                                  #   reschedule, cancel, shareable-link panel, .ics download
├── pages/join/                    # extended: token resolve → not-yet-started/cancelled/ended/local-time;
│                                  #   participant join (display name only, reuses 001 guest flow)
├── hooks/                         # TanStack Query over @repo/api-client only
└── locales/{en,hi}.ts             # extended

apps/admin/src/                    # org-wide meeting administration (R14)
├── pages/meetings/                # org-wide meeting metadata list/detail
├── pages/delegations/             # grant/list/revoke scheduling delegation
├── pages/audit/                   # extended: meeting events in the audit explorer
├── hooks/
└── locales/{en,hi}.ts             # extended
```

**Structure Decision**: Existing pnpm-workspace scaffold, extended in place — no new workspaces.
Backend follows the established `apps/api/src/<feature-module>/` NestJS layout (the 001 modules are
the model): controllers thin, request-scoped services holding business logic + audit, ports with
default adapters for cross-feature seams, sweepers for server-authoritative firing. Data layer stays
in `packages/database` with the single `createPrismaClient` entry plus the tenant extension; both SPAs
keep the `pages/ + hooks/ + locales/` convention. Screen split per the feature's plan prompt and the
001 precedent: `apps/web` = self-service scheduling + guest join; `apps/admin` = org-wide
administration (delegation, audit).

## Phase 0 — Research (complete)

All clarify-focus items and technical unknowns resolved in [research.md](./research.md): R1 RRULE via
`rrule` · R2 UTC + IANA tz storage, per-attendee display, DST rules via `luxon` · R3 reuse-001-token
join links (host/participant purposes) + 001 guest model for participant identity · R4 `PlanLimitsPort`
permissive default · R5 meeting permissions + per-host delegation + HOST own-scope filter · R6 rolling
materialization horizon + sweeper · R7 join-window defaults (15m/15m) · R8 `.ics` export via `ics`,
`CalendarSyncPort` declared for V2 · R9 reminder schedule ownership + idempotent firing +
`NotificationPort` stub + missed-tick policy · R10 `MeetingTemplatePort` + snapshot resolved config ·
R11 meeting/occurrence state machines + 409 semantics · R12 additive `Organization.defaultTimezone` ·
R13 meeting audit catalog extension via the 001 `AuditRecorder` · R14 web/admin split + `openapi-msw`.

## Phase 1 — Design & Contracts (complete)

- [data-model.md](./data-model.md): 7 enums, 6 new models, the additive `Organization.defaultTimezone`
  column, indexes/unique constraints (incl. the idempotency uniques), the meeting audit-action catalog,
  and the additive-only migration plan.
- [contracts/](./contracts/README.md): ~30 endpoints across 6 files with request/response DTO shapes,
  permission requirements per FR-026, and binding 403/409 semantics (403 = not permitted / bad-or-
  revoked token / plan limit / missing delegation; 409 = invalid state / join outside window;
  404 = cross-tenant invisibility).
- [quickstart.md](./quickstart.md): runnable per-user-story validation + the automated gate commands.
- Agent context update: **skipped intentionally** (orchestrator-owned; recorded in research assumptions).

## Phase 2 preview (for /speckit.tasks — not executed here)

Sequence (matches the feature's tasks note — instant + scheduled before recurrence; reminder
*scheduling* here, *delivery* in 016, seam kept clean): schema + migration → packages/shared
rbac/audit/brand extensions → token-purpose + audit-event-constructor + error-code extensions →
ports + default adapters (plan-limits, notification, template, calendar-sync) → **US2** meetings
service/controller (instant + scheduled, single occurrence, join links, join window) → join-link +
public join surface (reusing 001 guest flow) → cancel/reschedule + link invalidation →
**US1** recurrence service (`rrule` + `luxon` DST) + occurrence materialization + single-vs-series
edit + materialization sweeper → reminders service + idempotent reminder sweeper (US7) →
delegation (US8) → templates application/recording (US5) → `.ics` export (US6) → web/admin screens
(MSW-first) → exhaustive matrix/isolation/DST/idempotency suites. Critical-path with required tests:
timezone/DST, single-vs-series edit, join-link scope/privilege, cancellation-invalidates-links,
reminder exactly-once, tenant isolation, role/delegation matrix.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|--------------------------------------|
| **Article XIV (partial)** — meeting audit events written to the append-only-**by-convention** `AuditEvent` table without hash chaining or DB-level `BEFORE UPDATE/DELETE` triggers in this feature | The tamper-evident backbone (hash chain, append-only triggers, evidence export) is feature 009's deliverable per the blueprint build order; spec FR-025 explicitly directs this feature to emit through the same recording interface "until it lands … so none is lost". This feature ships the new action catalog, typed constructors, and write-once discipline through the existing `AuditRecorder`, so 009 only hardens storage — no meeting event emitted tonight is lost or reshaped. The exception is inherited verbatim from feature 001's recorded exception. | Building the hash chain inside 002 was considered and rejected: it duplicates 009's core scope, risks a second divergent chain implementation needing a re-chain migration, and couples scheduling to audit-storage internals. Recording the deferral as an exception is the constitution-sanctioned path (Compliance & Exceptions §2); closure is scheduled with feature 009, with a verification test added there proving meeting events flow through the hardened store. |

No other deviations: all remaining articles pass as designed.
