# Implementation Plan: Admin Console — Org Settings, Retention & Diagnostics

**Branch**: `014-admin-console` | **Date**: 2026-06-13 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/014-admin-console/spec.md`

## Summary

The admin console is the single org-administration surface. It has **two jobs**:
(1) it **COMPOSES** the per-feature admin surfaces earlier features already built —
users/roles (001), meetings (002/003), audit explorer + timeline + evidence pack
(009), recordings (008), files (010), templates (011), consent (012), attendance
(013) — under one dashboard, and **seams** billing (015) + branding (017); and
(2) it **OWNS** the genuinely new capabilities no earlier feature owns:
**organization-wide meeting defaults** (the bottom of the precedence chain
`per-meeting > template > org default`), the **per-data-class retention VALUE +
legal-hold STATE** (filling the five `RetentionPolicyPort`-style seams 006/008/010/
013/009 left with safe defaults — **without changing those interfaces**), **support
diagnostics** (operational health + session timelines with strict content redaction,
reusing the 009 SUPPORT profile), and a server-computed **organization health score
+ compliance-readiness checklist**. **Every** owned config change is audited through
the 009 hash-chained log.

**Technical approach** (from [research.md](./research.md)): a new NestJS
**`AdminModule`** adds the owned read/config endpoints + three additive Prisma models
(`OrgMeetingDefaults`, `RetentionPolicy`, `LegalHold`). The five retention port
**bindings** are repointed to org-backed adapters via the established
`useExisting`/cross-module-import pattern (the recording/templates/consent
precedent), so each feature's existing, unchanged sweep now consumes the org value.
Legal-hold placement flips the **already-existing** per-row `legalHold` columns
(chat/recording/file) the sweepers read, and is honored by attendance's never-due
default. Diagnostics reuse the 009 `redactEventForViewer` SUPPORT profile. The
health score/checklist are pure server-side computations over existing signals
(settings, 012 consent, 001 MFA, the **009 chain-verification result**). The admin
SPA (`apps/admin`) — which already contains every composed section — gains the new
owned sections (meeting defaults, retention, legal holds, diagnostics, enriched
dashboard) and billing/branding **seam stubs**, all over `@repo/api-client` with MSW
mocks, react-i18next (en+hi), and WCAG 2.2 AA.

## Technical Context

**Language/Version**: TypeScript 5.9 (strict; `noUncheckedIndexedAccess`,
`exactOptionalPropertyTypes`, `noImplicitOverride`, `useUnknownInCatchVariables`,
`verbatimModuleSyntax`; **no `any`**). Node.js 24 LTS. ESM (`type: module`, NodeNext).

**Primary Dependencies**: NestJS 11 (`@nestjs/swagger` 11.4 → OpenAPI 3.1) ·
Prisma 7.8 + `@prisma/adapter-pg` · `class-validator`/`class-transformer` · Zod ·
React 19 + Vite 7 · React Router v7 · TanStack Query v5 · React Hook Form + Zod ·
react-i18next · `nestjs-pino`. Reuses the existing `AuditRecorder` (009),
`AuditChainService` (009), `redactEventForViewer`/`resolveRedactionProfile` (009),
`PermissionsGuard`/`TenantPrismaService`/`@OrgScoped`/`@RequirePermission` (001/RBAC),
and the five retention ports.

**Storage**: PostgreSQL 17 (dev `localhost:5434`). Three additive models + four
enums; **no existing model altered** (the `legalHold` columns already exist on
chat/recording/file). One versioned migration (`admin_console`); no
`migrations-extra` SQL (no new append-only/trigger constraint — the audit store that
records these changes is already append-only).

**Testing**: Vitest 4 (api: unplugin-swc + `.swcrc` decoratorMetadata for Nest DI;
admin: `@testing-library/react` + jsdom). MSW from the OpenAPI contract.

**Target Platform**: Linux server API (AWS Mumbai, in-region) + React SPA
(`apps/admin`, internal console).

**Project Type**: Web (NestJS API + React admin SPA) in a pnpm monorepo.

**Performance Goals**: Console reads are composed views over existing tables/signals
(bounded paging on activity/holds; no new heavy aggregation). Health/checklist are
O(small fixed checks) per request. No real-time path; no new SFU/storage load.

**Constraints**: Tenant isolation at the data-access layer (Article VII);
default-deny (Article VI); every config write audited in-tx (Article XIV); the five
retention seam **interfaces are frozen** (build-order obligation); additive migration
only (Article XVI); contract-first + generated client only (Articles XI/XIX); WCAG
2.2 AA + i18n (en+hi).

**Scale/Scope**: MVP+V1 slices of §15 — dashboard, user/meeting/log composition, org
defaults, retention + legal hold (owned), diagnostics, health/checklist; billing
(015) + branding (017) **seamed**; usage-heatmap/trend analytics **deferred** (018).

## Constitution Check

*GATE: evaluated before Phase 0 and re-checked after Phase 1 design. Result:
**PASS** — no violations; the one standing exception (the audit-emit recorded
exception inherited from 001/009) is reused unchanged. No new exception is
introduced.*

| Article | Gate | How this plan complies |
|---|---|---|
| **I — Security by Default** | Safe defaults; insecure = deliberate + logged | `OrgMeetingDefaults` ships safe baselines (waiting room ON, recording OFF, share HOST_ONLY); retention defaults to the **shortest defensible** per class (audit log RETAIN). A less-safe change is **allowed but audited** (FR-004, `admin.org_defaults.updated`), never silent. |
| **II — Niche-Aware UX** | Vertical-aware | The org-defaults + settings surfaces present **vertical-appropriate** panels/labels/recommended values over a shared model (FR-005, SC-014). |
| **III — Low-Friction Joining** | Participant join unblocked | N/A — admin-only surface; no participant join path touched. |
| **IV — Compliance Posture First** | Consent/retention/audit first-class; DPDP in-region | This feature **is** the retention + legal-hold + compliance-readiness administration; all data in-region; the checklist makes posture first-class. |
| **V — Workflow Over Bloat** | Helps deliver/manage/prove | Composes existing surfaces (no duplicate stores) and adds the org-administration that lets a practice **prove compliance** — squarely (c). |
| **VI — Least Privilege & SoD; default-deny** | Roles minimal; Auditor read-only; ambiguity denies | Config gated to Owner/Admin via existing + **new** mutating permissions (`retention:manage`, `legalhold:manage`) added to `MUTATING_PERMISSIONS`+`PRIVILEGED_PERMISSIONS`; **Auditor holds none** (matrix test). Diagnostics = the 009 SUPPORT **profile**, not a 7th role. Default-deny denials recorded. |
| **VII — Multi-Tenant Isolation** | No cross-tenant; enforced at data layer | Every route `@OrgScoped()` + `TenantPrismaService`; legal-hold `scopeId` resolved through the tenant client; foreign → 404. Verified on **every** surface (SC-013). |
| **VIII — Privacy & Consent first-class** | Lawful basis; versioned consent append-only | Consumes 012's consent state for the checklist (`consent.policy.current`); authors no consent. |
| **IX — Data Minimization & Retention by Policy** | Every class org-configurable retention + deletion path; shortest defensible; legal hold overrides + audited | **Core of this feature**: `RetentionPolicy` provides the org-configurable value per class (defaults shortest defensible; audit log RETAIN); `LegalHold` overrides deletion and is **audited**; the deletion path stays each feature's sweep (Article X). |
| **X — Server-Authoritative Scheduling** | Time-based firing server-side, idempotent, bucketed | This feature supplies the **value/hold**, not the sweeper — the existing idempotent, due-time-bucketed sweeps (006/008/010/013) remain the **single deletion authority**; shortening a value never deletes in-band (FR-011). |
| **XI — Contract-First API** | Single OpenAPI 3.1; generated consumers; frozen contracts | New endpoints via `@nestjs/swagger` → `openapi.json`; client regenerated into `@repo/api-client`. The **five retention port interfaces are unchanged** (the binding swaps); the `AuditPort` contract is unchanged. |
| **XII — Idempotency & Safe Retries** | Retry-safe; invalid transitions = 409 | Defaults/retention PUT are idempotent upserts (last validated write wins); legal-hold place is idempotent (one ACTIVE per scope); **lifting an already-lifted hold → 409 LEGAL_HOLD_CONFLICT** (never coerced). |
| **XIII — Observability** | Correlation IDs; structured logs; no `console.log` | Pino with correlation ids; diagnostics payloads scrub secrets/tokens/session ids (FR-018); no `console.log` (lint-enforced). |
| **XIV — Tamper-Evident Audit Log** | Append-only hash-chained; actor/action/target/before-after/correlation | Every owned config write emits through the **009 `AuditRecorder`** (the one store) **in the same transaction** — new actions (`admin.org_defaults.updated`/`admin.retention.updated`/`admin.legal_hold.placed`/`admin.legal_hold.lifted`) registered in the recorder's allow-list; no parallel store; no unaudited path (FR-028). |
| **XV — Tests Are Mandatory** | Acceptance-covered; critical paths incl. negatives | Per-class retention-seam tests, legal-hold sweep (place→skip, lift→delete), defaults-precedence, diagnostics redaction (negative/bypass/read-only), checklist (well/degraded/incomplete), and the authorization + tenant-isolation matrices (SC-001…SC-015). |
| **XVI — Reproducible Migrations & Builds** | Versioned migrations; reproducible | One additive migration `admin_console`; no manual schema edits; no existing model rewritten. |
| **XVII — Type Safety & Boundary Validation** | Strict TS; runtime-validate every boundary | `class-validator` DTOs under the global `ValidationPipe` (whitelist+forbidNonWhitelisted); retention bounds validated (`RETENTION_OUT_OF_BOUNDS`); enum DTOs; Zod on the SPA forms. No `any`. |
| **XVIII — Quality Gates** | Lint/type/test/contract gate merge | `pnpm -r typecheck && lint && build` + sequential test gate; contract regen after API change. |
| **XIX — Generated Clients Only** | App code consumes generated client only | `apps/admin` consumes `@repo/api-client`; no hand-written request/response types, no bespoke fetch. |
| **XX — Frontend Testing & Contract-Driven Mocks** | UI tests; MSW from OpenAPI | New pages/hooks have component tests; MSW handlers per section from the contract (console builds ahead of endpoints). |

**Recorded exception reused (not new)**: trust-relevant events are emitted through
the shared `AuditPort`/`AuditRecorder` (the in-process emit pattern features 001–013
use, hash-chained by 009). This is the existing recorded approach to Article XIV, not
a deviation introduced here. **No new Complexity-Tracking exception is required.**

## Project Structure

### Documentation (this feature)

```text
specs/014-admin-console/
├── plan.md              # This file
├── research.md          # Phase 0 — clarify-focus + technical decisions
├── data-model.md        # Phase 1 — 3 additive models + 4 enums + relations
├── quickstart.md        # Phase 1 — run/validate guide
├── contracts/           # Phase 1 — endpoint contracts
│   ├── README.md        #   conventions, permissions, endpoint index
│   ├── org-defaults.md  #   GET/PUT meeting-defaults
│   ├── retention.md     #   GET retention, PUT retention/:dataClass
│   ├── legal-holds.md   #   GET/POST legal-holds, POST :id/lift
│   ├── diagnostics.md   #   GET diagnostics/health, GET sessions/:ref/timeline
│   ├── dashboard.md     #   GET dashboard, GET compliance
│   └── errors.md        #   error codes incl. 403/404/409 semantics
└── tasks.md             # Phase 2 — created by /speckit.tasks (NOT here)
```

### Source Code (repository root) — additive, matching the existing scaffold

```text
packages/database/prisma/
└── schema.prisma                       # + OrgMeetingDefaults, RetentionPolicy, LegalHold
                                        #   + enums RetentionDataClass/RetentionMode/
                                        #     LegalHoldScopeType/LegalHoldStatus
                                        #   + Organization back-relations (additive)
   prisma/migrations/<ts>_admin_console/ # the single additive migration

packages/shared/src/
├── rbac.ts                             # + retention:read/manage, legalhold:manage,
│                                       #   diagnostics:read, compliance:read; add the
│                                       #   mutating ones to MUTATING_/PRIVILEGED_PERMISSIONS
└── audit.ts                            # + ADMIN_ACTIONS (admin.org_defaults.updated,
                                        #   admin.retention.updated, admin.legal_hold.placed,
                                        #   admin.legal_hold.lifted) in the action union

apps/api/src/
├── admin/                              # NEW — the owned org-administration module
│   ├── admin.module.ts                 #   composes the owned services + exports adapters
│   ├── admin-defaults.module.ts        #   exports OrgDefaultsPort adapter (imported by Templates)
│   ├── admin-retention.module.ts       #   exports the 5 retention adapters (imported by consumers)
│   ├── org-defaults.controller.ts      #   GET/PUT meeting-defaults
│   ├── org-defaults.service.ts
│   ├── org-defaults.port.ts            #   OrgDefaultsPort (seam 011's resolver consumes)
│   ├── retention.controller.ts         #   GET retention, PUT retention/:dataClass
│   ├── retention.service.ts            #   upsert + bounds validation + audit
│   ├── retention/                      #   real adapters for the 5 frozen ports
│   │   ├── chat-retention.adapter.ts            (implements RetentionPolicyPort)
│   │   ├── recording-retention.adapter.ts       (implements RecordingRetentionPolicyPort)
│   │   ├── file-retention.adapter.ts            (implements FileRetentionPolicyPort)
│   │   ├── attendance-retention.adapter.ts      (implements AttendanceRetentionPort)
│   │   └── audit-retention.adapter.ts           (implements AuditRetentionPort)
│   ├── legal-holds.controller.ts       #   GET/POST holds, POST :id/lift
│   ├── legal-holds.service.ts          #   place/lift + column flip + audit
│   ├── diagnostics.controller.ts       #   health + session timeline (SUPPORT redaction)
│   ├── diagnostics.service.ts
│   ├── service-health.reader.ts        #   operational-health source (composes existing signals; US3)
│   ├── dashboard.controller.ts         #   GET dashboard
│   ├── dashboard.service.ts            #   counts + recent-activity (composes 009)
│   ├── compliance.controller.ts        #   GET compliance (health score + checklist)
│   ├── compliance.service.ts           #   gathers signals → runs the pure compute
│   ├── compliance-compute.ts           #   pure computeHealthScore() + checklist verdict (unit-tested)
│   ├── admin-events.ts                 #   typed admin audit-event constructors
│   ├── dto/                            #   class-validator DTOs (+ @ApiProperty types)
│   └── *.spec.ts                       #   seam, sweep, redaction, checklist, matrix tests
├── audit/audit-recorder.service.ts     # + ADMIN_ACTIONS in KNOWN_ACTIONS allow-list
├── config/env.ts                       # + per-class retention bounds (CHAT_RETENTION_MIN/MAX_DAYS …)
├── chat/chat.module.ts                 # repoint RETENTION_POLICY_PORT → chat-retention.adapter
├── recording/recording.module.ts       # repoint RECORDING_RETENTION_POLICY_PORT → recording adapter
├── files/files.module.ts               # repoint FILE_RETENTION_POLICY_PORT → file adapter
├── attendance/attendance.module.ts      # repoint ATTENDANCE_RETENTION_PORT → attendance adapter
├── audit/audit.module.ts               # repoint AUDIT_RETENTION_PORT → audit-retention adapter
└── templates/templates.module.ts        # import AdminDefaultsModule; resolver reads OrgDefaultsPort

apps/admin/src/
├── components/admin-shell.tsx          # + nav: meeting-defaults, retention, legal-holds,
│                                       #   diagnostics, (seam) billing, (seam) branding
├── hooks/                              # + use-org-defaults, use-retention, use-legal-holds,
│                                       #   use-diagnostics, use-dashboard, use-compliance
├── pages/
│   ├── dashboard.tsx                   # enriched: counts + activity + health + checklist
│   ├── settings/meeting-defaults.tsx   # NEW (vertical-aware panels)
│   ├── settings/retention.tsx          # NEW (bounds-validated forms)
│   ├── settings/legal-holds.tsx        # NEW (place/lift)
│   ├── diagnostics/index.tsx           # NEW (health + redacted timeline)
│   ├── compliance/index.tsx            # NEW (checklist + score detail)
│   ├── billing/index.tsx               # NEW seam stub (populated by 015)
│   └── branding/index.tsx              # NEW seam stub (populated by 017)
├── locales/{en,hi}.ts                  # + admin-console strings
└── test/ + *.test.tsx                  # component tests; MSW handlers per section
```

**Structure Decision**: **Web app in the existing pnpm monorepo.** All work is
**additive** and matches the established conventions exactly: a new `apps/api/src/
admin/` module (mirroring how 008/009 are sibling modules), thin exporter sub-modules
that let the five consuming modules **repoint** their retention-port bindings via the
proven `useExisting`/cross-module pattern, additive Prisma models + a single
migration, shared RBAC/audit additions in `packages/shared`, and new
pages/hooks/locales in the already-structured `apps/admin`. No existing module,
model, or port interface is rewritten.

## Phase 0 — Outline & Research

Complete → [research.md](./research.md). Every `/speckit.clarify` focus item (C1–C8)
is resolved to a concrete implementation seam, plus the technical unknowns (module
wiring/repointing, DTO/OpenAPI/client, migration strategy, frontend
hooks/MSW/i18n/a11y). All "NEEDS CLARIFICATION" are resolved; no open unknowns remain.

## Phase 1 — Design & Contracts

Complete → [data-model.md](./data-model.md), [contracts/](./contracts/),
[quickstart.md](./quickstart.md). Agent context (`CLAUDE.md`) plan reference updated
to point at this plan. Post-design Constitution re-check: **PASS** (the design adds
no new boundary that violates an Article; the audit-emit exception is the existing
recorded one).

### Deferred dependencies (carried from the spec's recorded Assumptions)

- **Billing-settings section** (feature **015**) — seamed now (nav + placeholder
  page), populated when 015 lands; no billing logic here.
- **Branding-settings section** (feature **017**) — seamed now, populated when 017
  lands.
- **Audit-log retention deletion automation** — the sweep enforcing an audit-log
  `{ until }` horizon is a **later slice**; 014 administers the value (default
  `RETAIN`) now, so nothing auto-deletes the audit trail.
- **Usage heatmap / trend analytics** — feature **018**; a derived current-activity
  heatmap is a V1/V2 surface, not built now (spec C8).
- **Async heavy-export jobs** — dashboard/diagnostics compose synchronously with
  bounded paging; BullMQ escalation deferred (matches 009).

### Owned seams FILLED now (build-order obligation — with proof tests)

- The **five retention ports** (006/008/010/013/009) — replaced with org-backed
  adapters; the interfaces are **unchanged**; a per-class test proves each owning
  feature's deletion-due computation reflects the org value (SC-004).
- **Legal-hold administration** — place/lift flips the existing per-row `legalHold`
  columns (chat/recording/file), honored by attendance's never-due default; a test
  proves a sweep skips held data past retention and deletes after a lift (SC-006).
- **Org-default precedence bottom layer** — `OrgDefaultsPort` feeds 011's resolver; a
  test proves org-default inheritance and the template/per-meeting override
  precedence (SC-001).

## Phase 2 — Task Planning Approach (described, NOT executed here)

`/speckit.tasks` will derive a dependency-ordered `tasks.md` from these artifacts.
Expected shape:

1. **Schema & shared first** — add the three models + four enums + relations
   (migration); add the new permissions to `packages/shared/rbac.ts` (incl.
   `MUTATING_`/`PRIVILEGED_PERMISSIONS`) and the `ADMIN_ACTIONS` to
   `packages/shared/audit.ts`; register them in the recorder allow-list; add the
   retention-bounds env vars. Update the `packages/shared` matrix test (Auditor holds
   none of the new mutating permissions).
2. **Owned API, contract-first** — `OrgMeetingDefaults` service/controller/DTOs +
   `OrgDefaultsPort`; `RetentionPolicy` service/controller/DTOs (+ bounds
   validation); `LegalHold` service/controller/DTOs (+ column flip); diagnostics
   (reusing the 009 redaction); dashboard + compliance (pure `computeHealthScore` +
   checklist). Emit OpenAPI; regenerate `@repo/api-client`.
3. **Fill the seams** — the five retention adapters + the thin exporter sub-modules;
   repoint each consuming module's binding; add the per-class seam proof tests, the
   legal-hold sweep tests, and the defaults-precedence test.
4. **Frontend (can start against MSW)** — hooks + pages (meeting-defaults, retention,
   legal-holds, diagnostics, compliance, enriched dashboard) + billing/branding seam
   stubs; en+hi strings; component tests; MSW handlers per section.
5. **Cross-cutting tests** — authorization matrix (Auditor read-only everywhere),
   tenant-isolation suite across **every** surface, audit-completeness (no unaudited
   path), diagnostics redaction negative/bypass/read-only, checklist
   well/degraded/incomplete (default-deny).

Ordering honors: schema/shared → API+contract → seam-fill+proofs → frontend → cross-
cutting; tests accompany each acceptance criterion (Article XV). [P]-parallelizable
where files don't collide (e.g. the five adapters, the independent pages).

## Complexity Tracking

> No Constitution violations — this section is intentionally empty. The audit-emit
> approach reuses the **existing** recorded exception (the shared `AuditPort` emit
> pattern hash-chained by 009); no new exception is introduced, and no Article is
> deviated from.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| _(none)_  | —          | —                                    |
