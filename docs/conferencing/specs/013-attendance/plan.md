# Implementation Plan: Attendance & Participation Tracking

**Branch**: `013-attendance` | **Date**: 2026-06-13 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/013-attendance/spec.md`

## Summary

Attendance is **derived, never re-entered**: for every participant in a session this
feature computes one attendance record from the records that already exist — lobby
arrival/admission (003 `LobbyArrival`), media presence (004 `ParticipantMediaState` +
the new presence-segment ledger this feature owns), and breakout time (007
`BreakoutMembership` / `BreakoutEvent`). The credited duration is the **SUM of present
segments** across reconnects **and** breakout time (the offline gap excluded; never
wall-clock first-join→last-leave). A server-side **completion rule** (minimum minutes
and/or minimum percentage of the session's effective length, inclusive boundary, safe
default when unset) marks **present**; a **host-verified override** can change a
participant's verdict (attributed, audited, preserved across re-derivation). Qualifying
subjects (by the **effective** verdict, including overrides) receive an **idempotent**
completion **certificate** carrying a verifiable opaque token surfaced as a QR / verify
link; a **public** verify endpoint returns only non-sensitive details; a permitted actor
can **revoke**. The attendance report (per-session and **date-range**) exports to **CSV**
and a **server-rendered PDF** as **audited artifacts**. All trust-relevant events
(finalization, override, issuance, revocation, export) flow through the **009**
hash-chained recorder and appear on the **009** per-session timeline. This feature
**fills the 011 `ATTENDANCE` / `CERTIFICATE` required-step seam** with the real verdict,
replacing the safe default, **without reshaping 011**.

The central technical decision (Phase 0): the durable **per-reconnect segment ledger does
not exist upstream** — 004's `ParticipantMediaState` keeps only latest-cycle markers
(`joinedAt` is preserved as first-join, but `droppedAt`/`leftAt` are reset to null on each
reconnect by `upsertConnecting`, and the reconcile sweeper overwrites `droppedAt` each
cycle), so intermediate present segments and offline gaps are unrecoverable from it alone;
004 media audit events record only control actions, not connect/drop/leave. The segment-sum
invariant therefore requires a durable, append-only **`AttendanceSegment`** ledger that
this feature **owns** and fills via a **`PRESENCE_SEGMENT_PORT`** reserved seam in 004 (a
no-op default, bound to this feature's recorder by `forwardRef` — the exact precedent 004
set with `RECORDING_RESOLVE_PORT` for 008). Breakout segments are derived from 007's
append-only `BreakoutEvent` log (ASSIGNED / MOVED / RETURNED / OBSERVER_* with timestamps).
Re-derivation reads the append-only ledger(s) deterministically, so it reconciles and is
idempotent.

## Technical Context

**Language/Version**: TypeScript 5.9 (strict; `noUncheckedIndexedAccess`,
`exactOptionalPropertyTypes`, `noImplicitOverride`, `useUnknownInCatchVariables`,
`verbatimModuleSyntax`; **no `any`**). Node.js 24 LTS. ESM (`"type": "module"`, module
NodeNext) for `apps/api`.

**Primary Dependencies**: NestJS 11 (`@nestjs/swagger` → OpenAPI 3.1; `@nestjs/schedule`),
Prisma 7.8 + `@prisma/adapter-pg`, class-validator/class-transformer DTOs + Zod for any
external payload, `nestjs-pino`. React 19 + Vite (`apps/admin` owner of the report/cert UI,
`apps/web` for participant self-view), react-router v7, TanStack Query v5 over
`@repo/api-client`, react-i18next (en + hi), RHF + Zod for the override/issue forms.
**No new runtime dependency** for PDF or QR (decision R6): the server-rendered PDF is a
small, dependency-free, deterministic text/table PDF writer in this module (the precedent
is the repo's hand-rolled SHA-256 in `packages/shared`); the verify-link QR is emitted as
the verify URL + a dependency-free QR **SVG** payload (no raster lib, no live browser).

**Storage**: PostgreSQL 17 (dev: `postgresql://videomeet:videomeet@localhost:5434/videomeet`).
Prisma migrations are the source of truth; non-declarative constraints (the
`AttendanceSegment` / `Certificate` append-only / verdict guards described in data-model.md)
go in `prisma/migrations-extra/append_only.sql`. The CSV/PDF **export artifacts** are
returned inline as the response body (CSV is a string like `acceptancesToCsv`; PDF is bytes
with `application/pdf`) — they are evidence the caller downloads; no object-store row is
required at MVP/V1 (an artifact-persistence seam is noted for 014/018, R8).

**Testing**: Vitest 4 (api: unplugin-swc + `.swcrc` `decoratorMetadata:true` for Nest DI;
admin/web: Vitest + @testing-library/react, MSW handlers generated from OpenAPI). DB-hitting
api suites set `DATABASE_URL`. Sweepers are disabled under `NODE_ENV=test` and invoked
directly in specs (Article X).

**Target Platform**: Linux server (AWS Mumbai, in-region per DPDP). SPA admin/web.

**Project Type**: Web (NestJS API + React admin/web in a pnpm monorepo).

**Performance Goals**: Attendance derivation is O(events) per participant per session; a
report/export over a date range is a bounded paged query. No real-time hot path (derivation
runs at finalize / on read). Segment capture adds one append-only insert per presence
transition (negligible vs. the existing media write).

**Constraints**: Strict tenant scoping at the data-access layer (no cross-tenant read/write);
default-deny authorization; every trust-relevant state change audited through 009;
server-authoritative + idempotent finalize / issue / export; WCAG 2.2 AA + i18n (en + hi) on
all surfaces; no `any`, no `console.log` (lint-enforced). Additive schema only — no other
feature's model is rewritten.

**Scale/Scope**: One feature module `apps/api/src/attendance` (+ a reserved no-op seam in
`apps/api/src/media`), ~5 new Prisma models + 2 enums, ~8 REST endpoints, an admin report /
certificate UI + a participant self-view + a public verify page.

## Constitution Check

*GATE: evaluated before Phase 0 and re-checked after Phase 1 design. Result: **PASS** — no
exceptions required (Complexity Tracking empty).*

| Article | How this plan complies |
|---|---|
| **I — Security by Default** | Attendance/override/issue/revoke are role-gated and audited by default; certificate verify is intentionally public but returns only non-sensitive, data-minimized details. No insecure silent default — the only "default" is the documented safe completion-rule verdict, which is recorded on the record. |
| **II — Niche-Aware UX** | Verticals do not change the attendance mechanism (recorded assumption); niche differences are i18n labels (educator/organizer/instructor) and *which* sessions request `ATTENDANCE`/`CERTIFICATE` steps via the 011 template — the engine is identical (therapy no-show = the absent verdict; education/fitness certificate = the same issuance gated on the same verdict). |
| **III — Low-Friction Joining** | No new join friction. Guest (link-joiner) attendees are tracked and certified under the existing `guest:<id>` identity; the public certificate verify link needs no account. |
| **IV — Compliance Posture First** | Attendance + certificates are first-class evidence; in-region (DPDP). Retention is policy-governed + legal-hold-aware via a safe-default seam (014 owns the value). Verification is data-minimizing. |
| **V — Workflow Over Bloat** | Every surface proves compliance / manages attendees (export who attended; certify completion; no-show logging). The self-serve certificate-template designer and crypto-notarization are explicitly deferred (V2) to avoid bloat. |
| **VI — Least Privilege & SoD** | `attendance:read` (Owner/Admin/Auditor + Host own-scope) vs. `attendance:manage` (Owner/Admin + Host own-scope; mutating). Auditor is strictly read-only (holds `attendance:read`, never `attendance:manage`; never in `MUTATING_PERMISSIONS`). Participant self-view sees only their own. Default-deny + recorded denial on every write. |
| **VII — Multi-Tenant Isolation** | Every model carries `organizationId`; every read/write goes through `TenantPrismaService` (`@OrgScoped`) or a token-resolved org claim. A foreign id → 404 (indistinguishable from nonexistent). The public verify endpoint returns only that certificate's non-sensitive details, never the org's other data. |
| **VIII — Privacy & Consent First-Class** | Attendance does **not** gate on consent (that is 012's separate required step). Attendance adds no new sensitive content (it derives from presence facts). Certificates carry only the subject name as joined + non-content criteria. |
| **IX — Data Minimization & Retention** | No new sensitive data class; derived from existing facts. Retention seam (safe non-premature default; legal-hold-aware) for records / certificates / artifacts; retention actions recorded. Participation score is non-content by construction. |
| **X — Server-Authoritative Scheduling** | The "present" verdict, certificate issuance, and exports are decided + executed server-side, idempotently (idempotency via the unique keys + guarded updates). Finalization is re-runnable and converges. Any sweeper is direct-invocable + bucketed (none required at MVP — finalize is event/endpoint-driven). |
| **XI — Contract-First API** | OpenAPI 3.1 emitted from `@nestjs/swagger`; `@repo/api-client` regenerated; frontends consume the generated client only. The 011 seam is filled by adding a verdict **port** — 011's `RequiredStepsService` / `MeetingRequiredStep` contract is **unchanged** (the `TEMPLATE_CONSENT_GATE_PORT` precedent). 004's `PRESENCE_SEGMENT_PORT` is additive; `media.service.ts` behavior is otherwise unchanged. |
| **XII — Idempotency & Safe Retries** | Certificate issuance is idempotent per `(organizationId, mediaSessionId, subjectKey)` (a unique constraint + upsert-guard; re-run mints no duplicate, reuses the token). Finalize / export converge under concurrency. Invalid transitions (e.g. satisfy a BLOCKED required step) → 409/403 explicitly, never coerced. |
| **XIII — Observability** | Every operation carries a correlation id flowing to logs + the audit event. Structured pino JSON; `console.log` prohibited. |
| **XIV — Tamper-Evident Audit** | `attendance.finalized`, `attendance.overridden`, `attendance.certificate_issued`, `attendance.certificate_revoked`, `attendance.exported` (+ `attendance.action_denied`) emit through the **single** 009 `AuditRecorder` (hash-chained, append-only, immutable in-band). Session-scoped events target `MediaSession` so they land on the 009 timeline. Payloads carry facts only (no tokens, no content) — the recorder's scrub is defense-in-depth. |
| **XV — Tests Are Mandatory** | Acceptance criteria mapped to tests (see SC-001…SC-016). Highest coverage on the segment-sum invariant, the threshold boundary, override negative-authorization, idempotent issuance, verify/forge/revoke, the 011-seam-fulfilment integration, and emit-through-009. Negative/tamper cases included. |
| **XVI — Reproducible Migrations & Builds** | One additive migration (`013_attendance`) + the `append_only.sql` additions; environments reproduce from code. No edits to prior migrations. |
| **XVII — Type Safety & Boundary Validation** | Strict TS, no `any`. Class-validator DTOs at every HTTP boundary (global ValidationPipe whitelist + forbidNonWhitelisted); Zod for the completion-rule config parsed off the 011 template snapshot. |
| **XVIII — Quality Gates** | `pnpm -r typecheck && lint && build` + sequential `pnpm -r --workspace-concurrency=1 test` green before done; contract regen committed. |
| **XIX — Generated Clients Only** | admin/web call `@repo/api-client` only; no bespoke fetch, no hand-written request/response types. |
| **XX — Frontend Testing & Contract-Driven Mocks** | admin/web component tests with MSW handlers generated from the OpenAPI contract; UI may start against mocks before the endpoint exists. |

**Cross-cutting**: Accessibility (present/absent + certificate validity never by color alone;
tables navigable) and i18n (en + hi) are acceptance criteria, not afterthoughts. Default-deny
resolves every ambiguous permission to a recorded denial.

## Project Structure

### Documentation (this feature)

```text
specs/013-attendance/
├── plan.md              # This file
├── research.md          # Phase 0 — decisions + rationale + alternatives (clarify focus)
├── data-model.md        # Phase 1 — Prisma additions: models, fields, relations, indexes, tenant scoping
├── quickstart.md        # Phase 1 — how to exercise the feature locally
├── contracts/           # Phase 1 — endpoint contracts (method/path/DTO/error codes incl. 403/409)
│   ├── README.md
│   ├── attendance-report.md
│   ├── attendance-override.md
│   ├── attendance-finalize.md
│   ├── certificates.md
│   ├── certificate-verify.md
│   ├── exports.md
│   └── errors.md
└── tasks.md             # Phase 2 — created by /speckit.tasks (NOT here)
```

### Source Code (repository root)

```text
apps/api/src/
├── attendance/                              # NEW — feature 013 module (sibling to recording/templates/consent)
│   ├── attendance.module.ts                 # registers controllers, services, the segment-recorder, the seam bindings
│   ├── attendance-derivation.service.ts     # the segment-sum engine: read segments (004 ledger) + breakout (007) → record
│   ├── attendance-segment-recorder.service.ts # owns AttendanceSegment writes; bound to media's PRESENCE_SEGMENT_PORT
│   ├── presence-segment.adapter.ts          # implements media/presence-segment.port → recorder (forwardRef into MediaModule)
│   ├── completion-rule.evaluator.ts         # server-side present/partial/absent against segment-sum + effective length
│   ├── completion-rule.reader.ts            # reads the rule from the 011 template snapshot (Zod) with the safe default
│   ├── attendance-finalize.service.ts       # idempotent finalize: derive → evaluate → satisfy 011 step → audit
│   ├── attendance.service.ts                # the record read / list / per-session derive-on-read
│   ├── attendance.controller.ts             # session-scoped + self-view endpoints (token-in-handler)
│   ├── attendance-admin.controller.ts       # @OrgScoped report + override + finalize (RBAC)
│   ├── attendance-override.service.ts       # host-verified override (attributed, audited, preserved on re-derive)
│   ├── attendance-report.service.ts         # per-session + date-range composed read (filters)
│   ├── attendance-export.service.ts         # CSV + PDF artifact production (audited)
│   ├── attendance-csv.ts                     # pure CSV serializer (mirrors consent-export.ts)
│   ├── attendance-pdf.ts                     # dependency-free server-rendered PDF writer (text/table)
│   ├── participation-score.ts               # pure, bounded, non-content score from presence signals
│   ├── certificate.service.ts               # idempotent issuance; revoke; the verify-token lifecycle
│   ├── certificate-verify.service.ts        # public verify (valid / not-valid-unknown / not-valid-revoked)
│   ├── certificate-verify.controller.ts     # @Public() verify-by-token endpoint
│   ├── certificate-qr.ts                     # dependency-free QR SVG for the verify link
│   ├── attendance-retention.port.ts          # retention seam (safe non-premature default; 014 owns the value)
│   ├── attendance.mappers.ts                # row → DTO mappers
│   └── dto/                                  # class-validator DTOs (report, override, certificate, verify, export query)
├── media/
│   └── presence-segment.port.ts             # NEW reserved seam (no-op default) — 004 emits each presence transition;
│                                            #   013 binds the real adapter (the RECORDING_RESOLVE_PORT precedent)
├── templates/
│   └── attendance-verdict.port.ts           # NEW verdict seam (+ safe default 'RECORDED'); 013 supplies the real
│                                            #   ATTENDANCE/CERTIFICATE verdict (binding repointed; required-steps.service unchanged)
└── audit/
    └── attendance-events.ts                 # NEW typed audit-event constructors (attendance.* incl. certificate.*)

packages/shared/src/
├── audit.ts                                 # ADD ATTENDANCE_ACTIONS + extend AuditEventInput.action union
└── rbac.ts                                  # ADD attendance:read / attendance:manage to PERMISSIONS + ROLE_PERMISSIONS

packages/database/prisma/
├── schema.prisma                            # ADD AttendanceRecord, AttendanceSegment, Certificate, AttendanceExport
│                                            #   + enums (AttendanceVerdict, CertificateStatus); Org/MediaSession back-relations
└── migrations-extra/append_only.sql         # ADD append-only guards for AttendanceSegment + the Certificate issuance row

apps/admin/src/
├── pages/attendance/                        # NEW — report (date-range filter), export buttons, override toggle,
│                                            #   certificate issuance/preview/revoke (mirrors pages/consent + recordings)
├── hooks/use-attendance.ts                  # TanStack Query hooks over @repo/api-client
└── locales/{en,hi}.ts                       # NEW attendance.* i18n keys (the repo uses .ts locale modules)

apps/web/src/
├── pages/attendance/                        # NEW — participant self-view (own attendance/certificate) + public verify page
├── hooks/use-attendance.ts
└── locales/{en,hi}.ts                       # NEW attendance.* i18n keys (the repo uses .ts locale modules)

packages/api-client/src/schema.ts            # regenerated (committed) after the OpenAPI change
```

**Structure Decision**: Web app (NestJS API + React admin/web). The attendance engine is a
new **sibling module** `apps/api/src/attendance` — modeled on `recording` / `templates` /
`consent` (thin controllers; services own logic + audit; ports with safe-default adapters for
every cross-feature seam; the token-in-handler pattern for session/self surfaces and
`@OrgScoped` + `TenantPrismaService` + `@RequirePermission` for the admin report/override).
It reuses — does not redefine — the 009 `AuditRecorder` (`AuditModule`), `AuthModule`/
`TokenService`, and `RbacModule`. The admin report/certificate UI lives in
`apps/admin/src/pages/attendance` (closest analog: `pages/consent/acceptances`); the
participant self-view + public certificate verify live in `apps/web`.

## Deferred dependencies (forward seams — safe defaults now, real binding by the owner later)

These follow the build-order rule (depend on a port with a safe default; record the seam).
This feature OWNS attendance, so where a lower feature stubbed an attendance seam this plan
**replaces the stub with the real implementation and proves earlier features flow through it**.

- **011 `ATTENDANCE` / `CERTIFICATE` required-step seam — FILLED HERE (replace the stub).**
  `templates/required-steps.service.ts#evaluateVerdict` currently returns the safe default
  `{ outcome: 'ALLOWED', source: 'RECORDED' }` for `ATTENDANCE`/`CERTIFICATE`. This feature
  introduces an **`ATTENDANCE_VERDICT_PORT`** in `templates/` — the same port *shape* as
  `TEMPLATE_CONSENT_GATE_PORT` (`evaluateForRequiredStep → { outcome, source }`) with a no-op
  safe-default adapter that returns **`source: 'RECORDED'`** (the exact value the inline
  `evaluateVerdict` branch returns today, so behavior is unchanged until 013 binds — note the
  consent adapter's own default source is `'ALLOWED'`; this port preserves the `'RECORDED'`
  attendance/certificate default, not the consent value), repoints
  the binding to a 013-owned `AttendanceVerdictAdapter` (reads via the raw global
  PrismaClient — no `TemplatesModule → AttendanceModule` cycle), and `TemplatesModule` imports
  `AttendanceModule` to repoint the binding. `RequiredStepsService` and `MeetingRequiredStep`
  are **unchanged** (Article XI; the gate, the row, the satisfy idempotency stay 011's). A
  test proves 011's attendance/cert step now flows through this feature's real engine (SC-011).
  *Owner: this feature.*

- **004 presence-segment capture — NEW reserved seam, FILLED HERE.** `ParticipantMediaState`
  collapses reconnect cycles, so a durable append-only segment ledger is required for the
  segment-sum. This feature adds **`PRESENCE_SEGMENT_PORT`** to `media/` (a no-op default,
  the exact `RECORDING_RESOLVE_PORT` precedent), invoked at 004's three presence-transition
  points (CONNECTED open, clean leave close, sweeper drop close); `AttendanceModule` binds the
  real `PresenceSegmentAdapter` (→ `AttendanceSegmentRecorder`) by `forwardRef` so MediaModule
  has no hard dependency on AttendanceModule. 004's behavior is otherwise unchanged.
  *Owner: this feature (the segment ledger); the seam lives in 004.*

- **009 audit emission + per-session timeline — CONSUMED.** All trust-relevant events emit
  through the established single `AuditRecorder` (live, hash-chained); 009 owns the chain +
  the timeline. `shared/audit.ts` adds `ATTENDANCE_ACTIONS`; the recorder's `KNOWN_ACTIONS`
  allowlist is widened (the additive one-liner every feature 010/011/012 added). Session-scoped
  events target `MediaSession` so `sessionEventPredicate` places them on the timeline.
  *Owner: feature 009.*

- **014 retention value + legal-hold administration — SEAMED (safe default now).**
  `attendance-retention.port.ts` (mirrors `recording-retention-policy.port.ts`): the safe
  default does **not** auto-delete attendance/certificates prematurely (they are evidence);
  retention actions are recorded; the value/hold admin UI is 014's. *Owner: feature 014.*

- **017 certificate branding layout — SEAMED (standard brandable layout now).** The PDF uses a
  standard layout with org name/logo via the existing branding seam; a self-serve visual
  certificate-template designer is V2 (designed-for, not built). *Owner: feature 017.*

- **016 notification delivery of certificates/notices — NOT BUILT HERE.** This feature
  produces + exposes the certificate/report artifact; emailing it is 016's delivery seam.
  *Owner: feature 016.*

- **018 analytics consumption — FEEDS, not built.** This feature is the accurate
  attendance/participation source + per-session/date-range reports (evidence retrieval); 018
  owns trend charts / aggregate KPIs and consumes this. *Owner: feature 018.*

- **Deferred to V2 (designed-for, not built):** the self-serve certificate-template designer
  and cryptographic notarization / external anchoring of certificates (authenticity at V1 is
  server-side token-vs-issued-record verification + the 009 issuance event in the hash chain).

## Phase 0 — Outline & Research

See [research.md](./research.md). Resolves every clarify-focus item (C1 duration accounting,
C2 completion-rule configurability, C3 certificate template/branding + verification mechanism,
C4 PDF/CSV export format + auditability) plus the discovered architectural unknowns: the
segment-source decision (R1), effective-session-length basis (R2), completion-rule combination
semantics + safe default (R3), override-vs-re-derivation precedence (R4), certificate token +
public-verify shape (R5), the dependency-free PDF/QR decision (R6), the 011-seam-fill wiring
(R7), and the retention/artifact-persistence seams (R8).

**Output**: research.md with all unknowns resolved (no NEEDS CLARIFICATION remains).

## Phase 1 — Design & Contracts

- **Data model** → [data-model.md](./data-model.md): `AttendanceRecord` (derived verdict +
  effective verdict + override fields + score + boundary times + credited duration),
  `AttendanceSegment` (append-only present interval; the segment-sum source),
  `Certificate` (idempotent per subject+session; opaque verify-token hash; validity),
  `AttendanceExport` (the audit-of-export trail), + 2 enums; relations + indexes + tenant
  scoping; the `append_only.sql` additions; the additive migration plan.
- **Contracts** → [contracts/](./contracts/): the session-scoped finalize, the admin report +
  date-range export (CSV/PDF), the host override, certificate issuance + revoke, the **public**
  verify-by-token, and the participant self-view — each with method/path/request+response DTO
  shape and error codes (403 default-deny / cross-tenant-as-404 / 409 invalid-transition).
- **Quickstart** → [quickstart.md](./quickstart.md): seed an org + meeting (optionally from an
  EDUCATION template declaring `ATTENDANCE`/`CERTIFICATE`), drive a presence pattern
  (join→drop→reconnect→breakout→leave), finalize, inspect the segment-sum record, override,
  issue + verify + revoke a certificate, export CSV/PDF, and confirm the events on the 009
  timeline.
- **Agent context**: the managed plan reference in `CLAUDE.md` is updated to point at this plan.

**Output**: data-model.md, contracts/*, quickstart.md, updated agent context.

## Phase 2 — Task planning approach (described, NOT executed here)

`/speckit.tasks` will derive a dependency-ordered `tasks.md` from these artifacts. Expected
ordering: (1) shared `audit.ts` + `rbac.ts` additions and the Prisma migration; (2) the
`PRESENCE_SEGMENT_PORT` seam + the segment recorder/adapter (the segment-sum foundation, US1,
highest coverage); (3) the completion-rule reader/evaluator (US2); (4) finalize + the
011-verdict-port fill (US8) + emit-through-009 (US7); (5) the override service (US3); (6) the
report + CSV/PDF export (US4); (7) certificate issuance/verify/revoke + QR (US5/US6); (8) the
admin + self-view + public-verify UIs with MSW-mocked tests (all surfaces accessible + i18n).
Each task pairs implementation with the acceptance test(s) that prove its SC.

## Complexity Tracking

> No Constitution Check violations — this section is intentionally empty (no exceptions).

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| — | — | — |
