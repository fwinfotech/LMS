# VideoMeet — Spec-Kit Prompt Pack

Ready-to-paste **GitHub [spec-kit](https://github.com/github/spec-kit)** prompts for a secure, niche-aware video conferencing platform (tele-law, tele-therapy, education/seminars, fitness/coaching).

This file contains, for every feature in the product blueprint:

- a `/speckit.specify` prompt (the **what & why** — no tech),
- a `/speckit.clarify` focus list (ambiguities to resolve before planning),
- a `/speckit.plan` prompt (the **how** — wired to the agreed stack),
- a `/speckit.tasks` note.

Plus one top-level `/speckit.constitution` prompt and a shared product-context block to keep all specs consistent.

---

## 0. How to use this pack

Spec-kit runs **one feature at a time**, each on its own branch/spec folder. Recommended command order:

```
/speckit.constitution  →  /speckit.specify  →  /speckit.clarify  →  /speckit.plan  →  /speckit.analyze  →  /speckit.tasks  →  /speckit.implement
```

Conventions used below:

- Commands are shown in the **namespaced form** (`/speckit.specify`). If your install uses short forms, drop the `speckit.` prefix (`/specify`).
- **Golden rule:** `specify` describes user-visible behavior and outcomes only. **No** frameworks, schemas, or libraries there — all technology lives in `plan`. The constitution holds principles, not tech.
- Run `/speckit.constitution` **once** for the repo. Run the rest **per feature**, in the sequence in §2.
- Each `/speckit.specify` below assumes the **Shared Product Context** (§3) is in scope. Either paste the relevant lines of §3 into the spec, or keep §3 in the constitution/`memory` so every spec inherits it.
- `[NEEDS CLARIFICATION]` markers are intentional — spec-kit/`/clarify` will surface and resolve them.

> **Working name:** *VideoMeet*. **Positioning:** a secure, niche-specific video meeting platform for regulated and professional workflows, with built-in compliance, attendance, recording, and collaboration tools.
> **Compliance regime:** India **DPDP Act** first (data residency: AWS Mumbai); design so a future HIPAA/GDPR overlay is additive, not a rewrite.

---

## 1. Stack reference (used by every `/speckit.plan`)

**Backend** — Node.js 24 LTS · TypeScript 5.9 (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `useUnknownInCatchVariables`, `verbatimModuleSyntax`; **no `any`**) · NestJS 11 · PostgreSQL (AWS Mumbai) · Prisma 7 with `@prisma/adapter-pg` (schema at `packages/database/prisma/schema.prisma`; non-declarative constraints — safety-delay `CHECK`, append-only triggers on `audit_log`/`consent_record` — in `prisma/migrations-extra/append_only.sql`) · API contract via `@nestjs/swagger` → **OpenAPI 3.1** as single source of truth · typed clients generated into `packages/api-client` (openapi-typescript 7 + openapi-fetch 0.17, or Orval 7/8 for TanStack Query hooks + MSW mocks) · scheduling via `@nestjs/schedule` + Postgres `SELECT … FOR UPDATE SKIP LOCKED`, escalating to **BullMQ + Redis** for durable delayed jobs (all firing idempotent, bucketed by due-time, missed-tick = P0 alarm) · validation: global `ValidationPipe` (`whitelist` + `forbidNonWhitelisted`) with `class-validator`/`class-transformer` DTOs + **Zod** for external payloads (DigiLocker/CRS, webhooks) · logging: Pino (`nestjs-pino`) structured JSON, correlation IDs, mandatory PII/secret redaction; operational logs separate from the tamper-evident hash-chained audit log · observability: OpenTelemetry + Sentry · tests: **Vitest 4**.

**Frontend** — React 19 + Vite SPA (`apps/web` owner, `apps/admin` internal) · TypeScript 5.9 same strict config, **no `any`** · React Router v7 · TanStack Query v5 over the generated `@repo/api-client` (no bespoke fetch layer; 403 = no DPDP consent, 409 = invalid state transition surfaced as typed errors) · minimal client state (Zustand/context only where needed) · React Hook Form + Zod (schemas shared across web/mobile) · i18n via react-i18next (vernacular-first: Hindi + regional) · tests: Vitest + @testing-library/react (web/admin); Jest + @testing-library/react-native (mobile) · API mocking: **MSW**, handlers generated from the OpenAPI spec.

**Mobile** — `apps/mobile`, bare React Native CLI (New Architecture, not Expo) · React Navigation v7 · TanStack Query v5 · build/ship via Fastlane.

> **Open architecture decision (affects 004, 005, 007, 008):** real-time media transport is **not** covered by the stack above. A media SFU (e.g. LiveKit / mediasoup / Janus, self-hosted in-region for DPDP, vs. a managed provider) must be chosen in the relevant `/speckit.plan` and is flagged as a `clarify` item there.

---

## 2. Recommended spec sequence

Ordered by the blueprint's build order; numbering is the spec-kit feature index. "P" = priority tier, "Phase" = release.

| #   | Feature (blueprint §)                          | Phase | P   | Depends on |
| --- | ---------------------------------------------- | ----- | --- | ---------- |
| 001 | Identity, organizations & access control (§1)  | MVP   | P0  | —          |
| 002 | Meeting creation & scheduling (§2)             | MVP   | P0  | 001        |
| 003 | Lobby, waiting room & admission control (§3)   | MVP   | P0  | 001, 002   |
| 004 | Audio/video session experience (§4)            | MVP   | P0  | 002, 003   |
| 005 | Screen sharing & visual collaboration (§5)     | MVP   | P0  | 004        |
| 006 | Chat & message history (§6)                     | MVP   | P0  | 004        |
| 007 | Breakout rooms & session segmentation (§7)     | MVP   | P0  | 004        |
| 008 | Recording & playback (§8)                       | MVP   | P0  | 004, 009   |
| 009 | Audit logs & compliance evidence (§13)         | MVP   | P0  | 001        |
| 010 | Files & document workflow (§9)                  | MVP   | P0  | 001, 002   |
| 011 | Niche workflow templates (§10)                 | MVP   | P0  | 001–010    |
| 012 | Consent, notices & acknowledgments (§12)       | V1    | P1  | 001, 003   |
| 013 | Attendance & participation tracking (§11)      | V1    | P1  | 004, 009   |
| 014 | Admin console (§15)                            | MVP→V1| P0/P1| 001, 009   |
| 015 | Billing & subscriptions (§17)                  | MVP→V1| P0/P1| 001        |
| 016 | Notifications & reminders (§14)                | V1    | P1  | 002        |
| 017 | Branding & white-labeling (§16)                | V1    | P1  | 001, 014   |
| 018 | Analytics & reporting (§18)                    | V1→V2 | P1/P2| 009, 013   |
| 019 | Integrations (calendar/webhooks/API) (§19)     | V1→V2 | P1/P2| 002, 009   |

> **MVP cut line:** 001–011 + the P0 slices of 014 and 015. Everything else is V1/V2.

---

## 3. Shared product context (paste into specs or constitution)

```text
PRODUCT: VideoMeet — a secure, niche-aware video conferencing platform for
specialist-led organizations (law firms, therapy practices, tutoring/coaching,
small clinics, professional training providers).

PERSONAS:
- Owner — creates the organization, owns billing, ultimate authority.
- Admin — configures org defaults, manages users/roles, views logs & reports.
- Host/Practitioner — runs sessions (therapist, lawyer, instructor, coach);
  sees only their own meetings and client interactions.
- Assistant — supports a host (pre-screening, moderation, note-taking) with
  limited privileges; may observe but not control unless granted.
- Participant/Client — joins by link with minimal friction; may be a patient,
  client, student, or attendee.
- Read-only Auditor / Compliance officer — inspects logs and evidence; can
  never edit data or view restricted private content.

VERTICALS (UI labels, defaults, and workflow prompts change per vertical):
legal · therapy · education/seminar · fitness/coaching.

GLOBAL NON-FUNCTIONAL REQUIREMENTS (apply to every feature):
- Security by default: waiting rooms, room locks/passwords, RBAC, least
  privilege, and audit logging are standard, not opt-in.
- Privacy/DPDP by design: India data residency; data minimization; versioned
  consent; configurable retention; PII/secret redaction in all operational
  logs; lawful basis recorded for processing.
- Separation of duties: a host, a receptionist, and an accountant must not
  share privileges.
- Every state-changing action that matters for trust (admit, lock, record,
  share file, change permission, change retention) is written to a
  tamper-evident audit trail.
- Low-friction joining: a participant can join from a link with no heavy setup
  and no mandatory account.
- Accessibility (WCAG 2.2 AA target) and vernacular-first i18n (Hindi +
  regional) across participant-facing surfaces.
- Multi-tenant isolation: one organization can never read another's data.
```

---

## 4. `/speckit.constitution`

Run once. Principles only — no tech stack, no libraries.

```text
/speckit.constitution
Create the governing constitution for VideoMeet, a secure, niche-aware video
conferencing platform for regulated and professional workflows (law, therapy,
education, fitness/coaching). Encode these as numbered, testable articles with
explicit MUST/SHOULD language and a short rationale each. Every downstream spec,
plan, and task must comply; deviations require an explicit, recorded exception.

PRODUCT PRINCIPLES
I.  Security by default — waiting rooms, room locks, role-based permissions, and
    audit logging are standard on every meeting; insecure configurations require
    deliberate, logged opt-out, never silent defaults.
II. Niche-aware UX — the interface, labels, defaults, and prompts adapt to the
    active vertical (legal/therapy/education/fitness); no generic-only screens
    for core workflows.
III.Low-friction joining — participants/clients can join from a link with no
    mandatory account and no heavy setup; friction is justified only by safety
    or compliance.
IV. Compliance posture first — design for regulated workflows from day one:
    consent, retention, audit, and data controls are first-class, not add-ons.
    India DPDP is the baseline regime (data residency, data minimization,
    purpose limitation, data-principal rights); additional regimes overlay
    additively.
V.  Workflow over feature bloat — every feature must measurably help a
    specialist deliver a session, manage attendees, or prove compliance; if it
    does none of those, it does not ship.

GOVERNANCE & ACCESS
VI. Least privilege & separation of duties — access is role-based and minimal;
    distinct duties (run sessions vs. manage users vs. manage money vs. audit)
    map to distinct roles. Auditors are strictly read-only.
VII.Multi-tenant isolation — organization data is isolated by construction; no
    feature may allow cross-tenant read or write.

DATA, PRIVACY & EVIDENCE
VIII.Privacy & consent are first-class — processing records a lawful basis;
    consent is explicit, versioned, timestamped, and re-collected when the
    governing policy version changes.
IX. Data minimization & retention by policy — collect only what a workflow
    needs; every data class has an organization-configurable retention and a
    defined deletion path; defaults favor the shortest defensible retention.
X.  Server-authoritative scheduling — all time-based firing (reminders,
    retention, expirations, follow-ups) is decided and executed server-side,
    idempotently (idempotency keys), bucketed by due-time, and health-monitored;
    a missed tick is a P0 incident. Clients never own scheduling truth.
XI. Contract-first API — the API has a single, machine-readable contract that is
    the source of truth; consumers are generated from it and never hand-write
    request/response types. The contract is versioned and backward-compatible
    within a major version.
XII.Idempotency & safe retries — every state-changing operation is safe to retry
    and protected by idempotency keys; invalid state transitions are rejected
    explicitly (not silently coerced).
XIII.Observability — every request/operation carries a correlation ID that flows
    across logs, traces, and error reports; operational logs are structured.
XIV.Tamper-evident audit log — security/compliance-relevant events are written
    to an append-only, hash-chained audit log that is independent from
    operational logs, cannot be edited or deleted in-band, and is exportable as
    evidence. Consent records are likewise append-only.

ENGINEERING QUALITY
XV. Tests are mandatory — no feature is "done" without automated tests covering
    its acceptance criteria; critical paths (auth, admission, recording,
    consent, audit, billing) require the highest coverage.
XVI.Migrations & builds are reproducible — schema changes flow through versioned
    migrations as the source of truth; environments are reproducible from code.
XVII.Type safety & boundary validation — strict static typing with no escape
    hatches ("no any"); every external boundary (API, webhooks, third-party
    payloads, user input) is runtime-validated before reaching business logic.
XVIII.Quality gates — lint, type-check, tests, and contract checks gate merges;
    a red gate blocks release.
XIX.Generated clients only — application code consumes the generated API client;
    bespoke fetch layers and hand-written API types are prohibited.
XX. Frontend testing & contract-driven mocks — UI has unit/component tests; HTTP
    is mocked from the API contract so mocks cannot drift, enabling frontend
    work to start before an endpoint exists.

CROSS-CUTTING
- Accessibility (WCAG 2.2 AA) and vernacular-first internationalization are
  acceptance criteria for participant-facing surfaces, not afterthoughts.
- Default-deny: when a permission or policy is ambiguous, deny and log.

Output the constitution with article numbers I–XX exactly as above, each with a
rule and a one-line rationale, plus a "Compliance & Exceptions" section
describing how exceptions are requested, recorded, and reviewed.
```

---

# Feature specs (001–019)

---

## 001 — Identity, organizations & access control

**Blueprint §1 · Phase: MVP (SSO/SCIM → V2) · Priority: P0 · Depends on: —**

### `/speckit.specify`

```text
/speckit.specify
Build identity, organization, and access-control foundations for VideoMeet so
specialist organizations can onboard their teams with proper separation of
duties.

WHO & WHY: Specialist businesses (clinics, firms, training providers) must keep
roles distinct — a practitioner, a receptionist, and an accountant should not
have the same privileges. Clients/participants must be able to join without the
overhead of full accounts.

SCOPE:
- Account sign-up and invitation-based onboarding (invite by email; invitee sets
  up their account and lands in the inviting organization).
- Organization creation; an account may belong to multiple organizations later.
- Role-based access control with these roles: Owner, Admin, Host/Practitioner,
  Assistant, Participant/Client, Read-only Auditor. Each role has a clearly
  enumerated set of allowed actions; Auditor is strictly read-only.
- Practitioners see only their own meetings and client interactions; Admins see
  org-wide configuration and logs; Owners additionally control billing.
- Domain-based invite restrictions (e.g., only @firm.com addresses may be
  invited/auto-join) for firms and institutions.
- MFA required for Owner/Admin; password policy and self-service account
  recovery for all account-holders.
- Audit-ready invite tracking: who invited whom, when, role granted,
  accepted/expired/revoked.
- Participants/Clients can join meetings by link without creating an account
  (guest identity), while still being attributable in logs.

USER STORIES:
- As an Owner, I can create an organization and invite team members with a role.
- As an Admin, I can assign and change roles based on job function.
- As a Practitioner, I can see only my own meetings and client interactions.
- As an Auditor, I can view logs and configuration but cannot change anything.
- As a Client, I can join a meeting from a link without signing up.

ACCEPTANCE CRITERIA:
- An invited user can only act within the role granted; attempting an
  out-of-role action is denied and the denial is logged.
- An Auditor performing any write is blocked everywhere with no exceptions.
- MFA enrollment is enforced before an Owner/Admin can perform privileged
  actions.
- A domain-restricted org rejects invites/joins from outside the allowed
  domain(s).
- Every invite, acceptance, role change, and revocation appears in the audit
  trail with actor, target, timestamp, and old/new value.
- Two organizations can never see each other's users, roles, or invites.

OUT OF SCOPE (note for later phases): SSO (SAML/OIDC) and SCIM provisioning are
V2; specify only the role/permission model now in a way that won't block them.
```

### `/speckit.clarify` — focus

- Exact permission matrix per role (which actions each of the 6 roles may perform on each entity).
- Multi-org membership semantics now vs. later — single active org at MVP?
- Guest/participant identity: how are anonymous joiners attributed and de-duplicated in logs?
- MFA factors supported (TOTP, email/SMS OTP) and recovery-code policy.
- Password policy specifics (length, rotation, breach-check) and lockout thresholds.
- DPDP: lawful basis + data-principal rights (access/erase) for account holders vs. guests.

### `/speckit.plan`

```text
/speckit.plan
Implement feature 001 on the agreed stack.

BACKEND (NestJS 11, TypeScript 5.9 strict, no any):
- Modules: AuthModule, UsersModule, OrgsModule, MembershipsModule, RbacModule.
- Prisma 7 models (schema.prisma): User, Organization, Membership
  (user↔org with role + status), Role/Permission (or an enum-backed permission
  matrix), Invitation (token, email, role, domain, status, expiry, inviter),
  MfaCredential, plus relations. Use the @prisma/adapter-pg driver adapter.
- RBAC as a guard + decorator (e.g., @RequirePermission('meeting:read:any')),
  evaluated against the authenticated principal's membership; default-deny.
  Enforce tenant scoping in a query-layer guard so no handler can leak
  cross-org rows.
- AuthN: session/JWT with short-lived access + refresh; MFA (TOTP) enrollment &
  step-up for Owner/Admin privileged actions. Password hashing with a modern
  KDF; recovery codes hashed at rest.
- Guest join: signed, scoped, expiring join tokens (no account); guests resolve
  to an attributable participant identity for logs.
- DTOs via class-validator/class-transformer; global ValidationPipe with
  whitelist + forbidNonWhitelisted. Zod-validate any external IdP/webhook payload
  before use.
- Emit audit events (invite/accept/role-change/revoke/login/mfa) to the
  hash-chained audit log (feature 009) via a shared AuditService port.
- OpenAPI 3.1 generated by @nestjs/swagger; this is the contract for clients.
- Logging: Pino with correlation IDs; redact email/tokens/PII.

FRONTEND (apps/admin primary; apps/web for self-service):
- React 19 + Vite, React Router v7. TanStack Query v5 over @repo/api-client only.
- Screens: org creation, member list, invite flow, role editor, MFA enrollment,
  account recovery. RHF + Zod forms (share Zod schemas with backend shapes where
  identical). react-i18next throughout.
- 403 (permission denied) rendered as a typed, explained error state.
- MSW handlers generated from OpenAPI so screens build before endpoints land.

DATA RESIDENCY: PostgreSQL in AWS Mumbai. Migrations via Prisma; append-only
audit triggers live in prisma/migrations-extra/append_only.sql.

DESIGN FOR LATER: model roles/permissions so SSO (OIDC/SAML) and SCIM can attach
without reshaping the permission matrix.
```

### `/speckit.tasks` note
Generate tasks grouped by user story; mark MFA, domain-restriction, and tenant-isolation tasks as critical-path with required tests. Auth + RBAC guards block everything downstream — sequence first.

---

## 002 — Meeting creation & scheduling

**Blueprint §2 · Phase: MVP (templates/reminders/TZ → V1; calendar sync → V2) · Priority: P0 · Depends on: 001**

### `/speckit.specify`

```text
/speckit.specify
Build meeting creation and scheduling for VideoMeet so practitioners can run
instant or scheduled sessions and clients can join effortlessly.

SCOPE:
- Instant meeting creation (start now).
- Scheduled meetings with start time, duration, and timezone-aware display for
  all attendees.
- Recurring meetings (e.g., weekly with the same client), with the ability to
  edit/cancel a single occurrence or the whole series.
- Distinct join links for host vs. participants; participant links are
  low-friction (no account) and host links carry host privileges.
- Meeting templates by vertical that preconfigure session defaults (admission
  policy, recording default, layout, etc.) — see feature 011.
- Calendar export (downloadable invite) at MVP; two-way calendar sync later.
- Reminder notifications by email (SMS later) — delivery handled by feature 016;
  this feature defines the schedule and triggers.

NICHE EXAMPLES:
- Therapy: weekly recurring session with the same client.
- Law: one-off consultation with private client-room defaults.
- Fitness: repeated class sessions with attendance tracking.
- Education: scheduled cohort sessions, certificates after completion.

USER STORIES:
- As a Practitioner, I can create a recurring weekly session for a client.
- As an Admin, I can preconfigure meeting templates for my team.
- As a Participant, I can join from a simple link without account friction.

ACCEPTANCE CRITERIA:
- A scheduled meeting shows the correct local time to each attendee regardless
  of their timezone.
- Editing one occurrence of a recurring series does not alter the others;
  editing the series updates future occurrences only.
- Host and participant links resolve to the correct privileges; participant
  links never grant host controls.
- A meeting created from a vertical template inherits that template's defaults.
- Cancelling a meeting invalidates its join links and is recorded in the audit
  trail.

OUT OF SCOPE: the in-call experience (feature 004) and reminder delivery
mechanics (feature 016).
```

### `/speckit.clarify` — focus

- Recurrence rule scope (RRULE-style: daily/weekly/monthly, end-by-date/count, exceptions).
- Link model: per-participant unique links vs. one shared participant link; expiry and revocation rules.
- Timezone source of truth (org default, host, per-attendee) and DST handling.
- Max duration / concurrent-meeting limits per plan tier (ties to 015).
- Who may create/schedule meetings (role gating) and for whom (delegate scheduling by Assistant).

### `/speckit.plan`

```text
/speckit.plan
Implement feature 002 on the agreed stack.

BACKEND:
- MeetingsModule. Prisma models: Meeting (type: instant|scheduled|recurring,
  vertical/template ref, host ref, status), RecurrenceRule, MeetingOccurrence
  (materialized per-occurrence for recurring), JoinLink (role-scoped, signed,
  expiring, revocable). Tenant-scoped.
- Timezone handled by storing UTC + IANA tz; never store local-only times.
- Recurrence: expand RRULE into occurrences with override/exception support
  (single vs. series edits).
- Join links = signed expiring tokens carrying meetingId + role + occurrence;
  host vs. participant scopes; revocation on cancel.
- Scheduling truth is server-side (Article X): occurrence start, reminder
  windows, and link validity are computed server-side. Reminder firing dispatched
  via @nestjs/schedule + Postgres SELECT … FOR UPDATE SKIP LOCKED at MVP,
  BullMQ + Redis when durable; all firing idempotent and bucketed by due-time.
- Calendar export: generate iCalendar files at MVP; design a CalendarSync port
  for V2 (Google/Microsoft) without coupling to it now.
- Emit audit events for create/edit/cancel and link revocation (feature 009).
- DTOs (class-validator) + OpenAPI 3.1 contract; Zod for any external calendar
  payloads.

FRONTEND (apps/web + apps/admin):
- React 19 + React Router v7 + TanStack Query v5 over @repo/api-client.
- Scheduler UI with timezone-aware pickers, recurrence editor (single/series),
  template selector, and a shareable-link panel. RHF + Zod. react-i18next with
  localized date/time formatting.
- 409 (invalid transition, e.g., editing a cancelled meeting) handled as a typed
  error. MSW mocks from OpenAPI.

Mobile (apps/mobile) consumes the same client/hooks for create/join.
```

### `/speckit.tasks` note
Split tasks: instant + scheduled (MVP P0) before recurring; reminder *scheduling* here, reminder *delivery* in 016 — keep the seam clean.

---

## 003 — Lobby, waiting room & admission control

**Blueprint §3 · Phase: MVP (core); auto-admit/queue → V1; pre-admission summaries/pre-screening → V2 · Priority: P0 · Depends on: 001, 002**

### `/speckit.specify`

```text
/speckit.specify
Build the lobby, waiting room, and admission controls so hosts decide exactly
who enters a session and when — a safety guarantee for regulated workflows.

SCOPE:
- Waiting room before entry; arrivals are held until admitted.
- Per-participant admit/deny by the host; a denied user cannot enter without
  re-approval.
- Room lock after the host joins (no new entrants once locked).
- Role-based auto-admit rules (e.g., staff auto-admitted, clients held).
- Join approvals can consider invite status (invited vs. unknown link-holder).
- Arrival notifications to the host and a visible queue with order.
- Late-join handling and re-admission rules.

INNOVATIVE ADDITIONS:
- "Reason for visit" shown to the host before admission.
- Intake summary visible to the host before admitting (links to feature 010/011).
- Optional Assistant pre-screening mode (an assistant vets the queue first).

USER STORIES:
- As a Therapist, I can keep clients in a waiting room until I am ready.
- As a Lawyer, I can ensure the wrong person is never admitted by accident.
- As a Host, I can see who is waiting and admit them one by one.
- As an Assistant, I can pre-screen the queue before the host admits.

ACCEPTANCE CRITERIA:
- A user joining by link is shown a waiting state until acted upon.
- The host receives a visible notification when someone is waiting.
- The host can admit or deny each waiting participant individually.
- A denied user cannot enter without an explicit new approval.
- Once the room is locked, no new participant can enter.
- Every admit/deny/lock/re-admit is recorded with actor, target, and timestamp.

OUT OF SCOPE: the media session itself (004); intake form authoring (010/011).
```

### `/speckit.clarify` — focus

- Auto-admit policy granularity (by role, by invite status, by domain) and precedence when rules conflict.
- What identifying info a waiting participant may present (name, reason, intake) and what the host sees pre-admit (privacy limits).
- Re-admission after drop: automatic for previously-admitted, or re-queue?
- Queue ordering rules (FIFO vs. priority) and assistant hand-off semantics.
- Notification surface for "someone waiting" (in-app, push, email) — coordinate with 016.

### `/speckit.plan`

```text
/speckit.plan
Implement feature 003 on the agreed stack.

BACKEND:
- LobbyModule / AdmissionModule. Prisma: WaitingRoomEvent (join request, admit,
  deny, re-admit, lock, leave — append-friendly), RoomState (locked flag,
  auto-admit policy), AdmissionPolicy (role/invite-based rules).
- Real-time signaling for queue updates and admit/deny: a WebSocket/gateway
  layer (NestJS gateway) carrying lobby state; the SFU decision (feature 004)
  governs actual media entry — admission gates media join.
- Default-deny: unknown link-holders are held unless an explicit auto-admit rule
  applies. Locked room rejects new entrants with a typed 409-style state.
- Pre-screening: assistant role can act on the queue when granted; host retains
  override.
- Emit audit events for all admission actions (feature 009).
- DTOs + OpenAPI; reason-for-visit/intake summary fetched read-only with
  field-level access control (no over-exposure of client PII to assistants).

FRONTEND (apps/web host view + participant view):
- Host: live waiting list with per-person admit/deny, lock toggle, queue order,
  and pre-admission summary panel. Participant: waiting state with status and
  estimated handling. TanStack Query + WebSocket subscription; React Router v7.
- react-i18next; accessible live-region announcements for new arrivals.
- MSW mocks include lobby socket fixtures.

CLARIFY-DEPENDENT: confirm signaling transport (NestJS WS gateway vs. SFU's own
data channel) before building the live queue.
```

### `/speckit.tasks` note
MVP slice = waiting room + admit/deny + room lock + audit. Defer auto-admit rules, queue ordering, and pre-screening to V1/V2 tasks.

---

## 004 — Audio/video session experience

**Blueprint §4 · Phase: MVP (core A/V, mute, camera, reconnect, basic layout); device test/quality/adaptive modes → V1; advanced presets → V2 · Priority: P0 · Depends on: 002, 003**

### `/speckit.specify`

```text
/speckit.specify
Build the core real-time audio/video session experience so meetings are
reliable, clear, and resilient on imperfect networks.

SCOPE:
- HD audio/video; camera on/off; microphone mute/unmute.
- Device selection (camera/mic/speaker) and a pre-join speaker/mic/camera test.
- Network quality indicator; background noise suppression.
- Auto-reconnect on connection loss; bandwidth adaptation.
- Participant grid view and active-speaker view, with a quick layout switch.
- Adaptive UI modes:
  - "Consultation mode" — speaker-first, one-to-few.
  - "Class mode" — instructor spotlight.
  - "Private mode" — one-to-one.
  - "Observation mode" — assistants/trainees watch without disrupting.
  - "Low-bandwidth fallback" — audio-first prioritization.

USER STORIES:
- As a Participant, I can test my mic and camera before joining.
- As a Host, I can switch the room into a class-style layout.
- As a user on poor internet, I stay connected with degraded quality rather
  than dropping.

ACCEPTANCE CRITERIA:
- A participant can preview and select devices before entering, and the choice
  is honored in-call.
- Muting/stopping camera reflects immediately for all participants.
- On a transient network drop, the client auto-reconnects and restores media
  without a full rejoin where possible.
- Under sustained low bandwidth, the experience degrades to audio-first instead
  of disconnecting.
- The host can change the room layout/mode and it applies for the intended
  audience.

OUT OF SCOPE: screen share (005), chat (006), breakouts (007), recording (008).
```

### `/speckit.clarify` — focus (includes the media-engine decision)

- **Media transport/SFU choice** — self-hosted in-region (LiveKit / mediasoup / Janus) for DPDP residency vs. a managed provider; capacity, recording hooks, and cost. This blocks 005/007/008.
- Max participants per room per mode/plan tier.
- Target quality ladders and the exact low-bandwidth fallback policy (when audio-only kicks in).
- TURN/relay strategy for restrictive networks; in-region relay for residency.
- Who can change layout/mode (host only vs. delegated) and per-participant overrides.

### `/speckit.plan`

```text
/speckit.plan
Implement feature 004 on the agreed stack.

MEDIA (decision required — see clarify): integrate a WebRTC SFU. Strong default
for DPDP residency is a self-hosted SFU (e.g., LiveKit/mediasoup) deployed in
AWS Mumbai with in-region TURN. The SFU is the media plane; our NestJS backend
is the control plane (rooms, tokens, policy).

BACKEND (control plane):
- MediaModule. Issues short-lived, role-scoped SFU access tokens after admission
  (feature 003) succeeds. Prisma: MediaSession, ParticipantMediaState
  (mute/camera/quality) as needed for state and analytics.
- A NestJS WebSocket gateway for in-room signaling/state (layout/mode changes,
  device/mute state) with correlation IDs. Layout/mode change is an
  authorized, audited control action.
- Telemetry events (quality, reconnects) emitted for feature 018; PII-free.
- OpenAPI for control endpoints; SFU SDK used server-side only for token mint.

FRONTEND (apps/web, apps/mobile):
- WebRTC via the chosen SFU client SDK. Pre-join device test (enumerate devices,
  preview, level meter). In-call: grid/active-speaker, mode presets, quality
  indicator, reconnect handling, noise suppression toggle, low-bandwidth
  audio-first path.
- TanStack Query for control endpoints; the SFU SDK manages media streams (not
  TanStack Query). React Router v7. react-i18next. Accessible controls
  (keyboard, captions-ready).
- MSW mocks for control endpoints; SFU interactions mocked at the SDK boundary
  in tests.

NFR: graceful degradation, not disconnection, on poor networks; reconnect within
a target window; all firing/timeouts server-authoritative where applicable.
```

### `/speckit.tasks` note
First task: finalize SFU decision (spike). Then control-plane tokens + signaling, then client media, then adaptive modes (V1). Mark reconnect/low-bandwidth as critical-path with tests.

---

## 005 — Screen sharing & visual collaboration

**Blueprint §5 · Phase: MVP (share + permission); spotlight/request-to-share → V1; annotation/overlays → V2 · Priority: P0 · Depends on: 004**

### `/speckit.specify`

```text
/speckit.specify
Build screen sharing and visual collaboration so practitioners can present
documents and demos with control over who shares.

SCOPE:
- Full-screen, single-window, and single-tab sharing.
- Host permission control over who may share; participants can request to share
  and the host grants/denies.
- Presenter spotlight (focus everyone on the active presenter).
- Pinning shared content.
- Annotation and collaborative overlays are later-phase, gated on engine support.

NICHE USE: legal document review; therapy worksheet walkthrough; teaching
slides; fitness form correction; coaching plan review.

USER STORIES:
- As a Lawyer, I can share a contract and keep attention on the page.
- As a Trainer, I can allow only the instructor to present.
- As a Participant, I can request permission before sharing my screen.

ACCEPTANCE CRITERIA:
- By default only authorized roles can share; an unauthorized share attempt is
  blocked.
- A participant's request-to-share notifies the host, who can grant or deny;
  the decision is logged.
- When a presenter is spotlighted, their shared content is the focus for the
  intended audience.
- Starting/stopping a share is recorded in the session timeline (feature 009/013).

OUT OF SCOPE: file storage/exchange (010); recording of the shared content is
governed by feature 008.
```

### `/speckit.clarify` — focus

- Concurrent shares allowed (one at a time vs. multiple)?
- Default share permission per vertical (e.g., education: instructor-only).
- Whether shared content is captured by recording and how that interacts with consent (008/012).
- Annotation scope when it lands (who can annotate, persistence).

### `/speckit.plan`

```text
/speckit.plan
Implement feature 005 on the agreed stack (control plane on NestJS, media on the
chosen SFU from 004).

BACKEND:
- Extend MediaModule with share-permission state and request/grant flow on the
  WebSocket gateway. Prisma: ScreenShareEvent (start/stop/request/grant/deny,
  presenter, content type) feeding the session timeline.
- Default-deny sharing; permission checks via RBAC; host override always wins.
- Audit + timeline events for every share action (feature 009/013).

FRONTEND:
- Share picker (screen/window/tab via the SFU SDK + getDisplayMedia), spotlight
  UI, content pinning, and a request-to-share affordance with host
  grant/deny prompts. TanStack Query for control actions; SFU SDK for the media
  track. react-i18next; accessible focus handling for spotlight.
- MSW mocks for permission/request endpoints.

LATER: annotation/overlay only if the chosen SFU/engine supports a data channel
canvas; design the event model to accommodate it without rework.
```

### `/speckit.tasks` note
MVP = share + host permission control. Spotlight, request-to-share = V1. Annotation = V2 spike gated on engine.

---

## 006 — Chat & message history

**Blueprint §6 · Phase: MVP (meeting chat + host announcements); private msgs/pinned/retention → V1; moderated templates/export → V2 · Priority: P0 · Depends on: 004**

### `/speckit.specify`

```text
/speckit.specify
Build in-meeting chat with message history and compliance-aware controls.

SCOPE:
- In-meeting text chat for the room.
- Host-only announcements to everyone.
- Private messages between permitted roles (e.g., host↔assistant).
- File links shared in chat (files governed by feature 010).
- Chat retention controls and chat export for compliance.
- Moderation and message deletion controls.

INNOVATIVE ADDITIONS:
- Contextual chat panels by role.
- Pinned instructions from the host.
- One-click canned messages for staff.
- Preloaded compliance notices; structured prompts like "Please confirm consent".

USER STORIES:
- As a Host, I can message everyone in the room.
- As a Staff member, I can privately coordinate without interrupting the session.
- As an Admin, I can control how long chat logs are retained.

ACCEPTANCE CRITERIA:
- A host announcement reaches all current participants.
- Private messages are visible only to the permitted parties.
- Chat retention follows the organization's configured policy; expired chat is
  deleted on schedule.
- Chat for a session can be exported for compliance with author, timestamp, and
  recipient scope.
- Moderation/deletion actions are recorded (who deleted what, when).

OUT OF SCOPE: persistent cross-meeting messaging; file storage internals (010).
```

### `/speckit.clarify` — focus

- Which role pairs may exchange private messages (the matrix).
- Retention default and whether deletion is hard-delete vs. tombstoned (audit still proves a message existed).
- Does export include private messages, and who may export them?
- Profanity/PII moderation — manual only, or assisted?

### `/speckit.plan`

```text
/speckit.plan
Implement feature 006 on the agreed stack.

BACKEND:
- ChatModule. Prisma: ChatMessage (room, author, scope: room|announcement|
  private, recipients, body, attachments ref, createdAt, deletedAt/tombstone),
  PinnedMessage, CannedMessage (org-level), RetentionPolicy ref (feature 014).
- Delivery via the NestJS WebSocket gateway (same plane as 003/004). Permission
  checks on send (RBAC + role-pair matrix); default-deny private channels.
- Retention enforced server-side (Article X): scheduled deletion job
  (@nestjs/schedule → BullMQ) per org policy, idempotent.
- Export builds a compliance artifact (author/timestamp/scope) — ties to evidence
  pack (009). Deletion/moderation emits audit events; the audit trail retains
  proof even after message hard-delete.
- DTOs + OpenAPI; Zod for any inbound webhook-driven chat (not MVP).

FRONTEND:
- Chat panel with room/announcement/private tabs by role, pinned area, canned
  messages, and structured compliance prompts. TanStack Query for history +
  WebSocket for live. RHF/Zod for canned-message config in admin.
  react-i18next; accessible message list with live regions.
- MSW mocks for chat history + socket fixtures.
```

### `/speckit.tasks` note
MVP = room chat + host announcements. Private messages, pinning, retention config, and export are V1. Keep deletion-vs-audit invariant explicit in tests.

---

## 007 — Breakout rooms & session segmentation

**Blueprint §7 · Phase: MVP (create/assign-move/return-all); auto-assign/timed → V1; templates/conditional → V2 · Priority: P0 · Depends on: 004**

### `/speckit.specify`

```text
/speckit.specify
Build breakout rooms so hosts can split a session into private sub-rooms and
bring everyone back.

SCOPE:
- Manual breakout room creation; naming rooms.
- Assign and move participants between rooms; return all to the main room.
- Auto-assignment by group; time-limited breakouts with a timer.
- Private messaging within a breakout room.

NICHE EXAMPLES: legal attorney-client private breakout; education group work;
coaching mentor-checkpoint rooms; fitness small challenge groups; therapy
family/private segmenting.

USER STORIES:
- As a Host, I can split attendees into private rooms for small-group work.
- As a Lawyer, I can move a client into a confidential breakout instantly.
- As an Instructor, I can bring everyone back to the main room at once.

ACCEPTANCE CRITERIA:
- A host can create at least two breakout rooms.
- A host can move users between rooms; moves take effect promptly.
- Users return to the main room when the host ends breakouts (and when a timer
  expires).
- A confidential breakout is private to its members (and permitted observers).
- All breakout actions (create, assign, move, return, end) are logged.

OUT OF SCOPE: per-room recording policy beyond what feature 008 defines.
```

### `/speckit.clarify` — focus

- Do breakouts inherit main-room policies (recording, consent, sharing) or get their own?
- Can the host/assistant join/observe a breakout, and is that visible to members?
- Timer behavior: auto-return vs. warning + grace period.
- Confidentiality guarantees for legal/therapy breakouts (who can ever see content/logs).

### `/speckit.plan`

```text
/speckit.plan
Implement feature 007 on the agreed stack (SFU-backed media from 004).

BACKEND:
- BreakoutModule. Prisma: BreakoutRoom (parent meeting, name, members, timer,
  status), BreakoutAssignment, BreakoutEvent (create/assign/move/return/end).
- SFU integration: each breakout is a sub-room/track-group; moving a participant
  re-issues a scoped media token for the target room. Server-authoritative timer
  (Article X) drives auto-return idempotently.
- Confidentiality: membership-scoped access; observers only if explicitly
  granted and surfaced. Audit every action (009); honor consent/recording policy
  inheritance per the clarify decision.

FRONTEND:
- Host control panel: create/name rooms, drag-assign, move, broadcast-return,
  countdown timer. Participant: clear in-breakout state + return notice.
  TanStack Query + WebSocket. react-i18next; accessible move/return announcements.
- MSW mocks for breakout lifecycle.
```

### `/speckit.tasks` note
MVP = create + assign/move + return-all + audit. Auto-assignment and timed breakouts V1; templates/conditional rules V2.

---

## 008 — Recording & playback

**Blueprint §8 · Phase: MVP (record + indicator + access control); consent/audit/retention → V1; transcript/search/clip → V2 · Priority: P0 · Depends on: 004, 009**

### `/speckit.specify`

```text
/speckit.specify
Build session recording and playback with strong consent, access, and retention
controls — recordings are sensitive evidence in regulated settings.

SCOPE:
- Start/stop recording; host-controlled recording permissions.
- A clearly visible recording indicator for all participants.
- Cloud or local storage option.
- Recording access governed by role; export/download permissions.
- Retention and deletion rules per organization.

COMPLIANCE FEATURES:
- Recording consent prompt before/at recording start (ties to feature 012).
- Log who started/stopped each recording.
- Recording-access audit trail (who viewed/downloaded, when).
- Tamper-resistant recording metadata.
- Organization-level retention policies with scheduled deletion.

USER STORIES:
- As an Admin, I can see every recording and who accessed it.
- As a Practitioner, I can choose whether a session is recorded.
- As a Participant, I am informed before recording starts.

ACCEPTANCE CRITERIA:
- The host sees a record toggle; enabling it shows the indicator to ALL
  participants.
- Start and stop times are logged with the acting user.
- Only permitted roles can access a recording afterward; each access is logged.
- A recording's metadata cannot be silently altered.
- Recordings are deleted per the org retention policy automatically.

OUT OF SCOPE: transcript generation and searchable playback (V2).
```

### `/speckit.clarify` — focus

- Consent model: explicit per-participant acceptance vs. notice-only, and what happens if a participant declines (block? hold?). Coordinate with 012.
- Storage: in-region cloud object store (DPDP) vs. local; encryption at rest/in transit; who holds keys.
- What "tamper-resistant metadata" must prove (hash of file, chain-of-custody) and where it lives (audit log 009).
- Retention defaults per vertical and legal-hold override.

### `/speckit.plan`

```text
/speckit.plan
Implement feature 008 on the agreed stack.

BACKEND:
- RecordingModule. Recording produced by the SFU's recording/egress capability
  (from 004) into an in-region (Mumbai) object store, encrypted at rest.
- Prisma: Recording (meeting, status, storage ref, startedBy/stoppedBy,
  startedAt/stoppedAt, contentHash, retentionPolicy), RecordingAccessEvent.
  contentHash + lifecycle events written to the hash-chained audit log (009) for
  tamper-evidence/chain-of-custody.
- Consent gate (feature 012): recording cannot start until the required consent
  state is satisfied; indicator state broadcast over the gateway.
- Access: signed, expiring, role-scoped download URLs; every issue/use logged.
- Retention: server-authoritative scheduled deletion (Article X) honoring
  legal-hold; idempotent.
- OpenAPI for control + access endpoints; Pino logs redacted.

FRONTEND:
- Host record toggle with consent-prompt flow; persistent recording indicator
  for all (apps/web + apps/mobile). Recording library (apps/admin) with
  role-gated playback/download and an access log view. TanStack Query;
  react-i18next; accessible indicator (not color-only).
- MSW mocks for recording lifecycle + access.

LATER (V2): transcript pipeline, searchable playback, clipping — design metadata
to accommodate transcripts without migration churn.
```

### `/speckit.tasks` note
MVP = record/stop + indicator + role-gated access + start/stop logging. Consent capture, full access audit, retention automation = V1. Transcript/search/clip = V2. Mark consent-gate and tamper-metadata as critical-path.

---

## 009 — Audit logs & compliance evidence

**Blueprint §13 · Phase: MVP (core trail); exportable reports/filters → V1; evidence packs/retention automation → V2 · Priority: P0 · Depends on: 001**

> Build this **early** — 003/005/006/007/008/010/012/013 all write to it.

### `/speckit.specify`

```text
/speckit.specify
Build the audit log and compliance-evidence system — the backbone that lets
organizations prove what happened in any session.

SCOPE:
- An immutable activity log of security/compliance-relevant events:
  join/leave, permission changes, recording events, file access, admin actions,
  admission decisions, consent acceptance.
- Exportable compliance packets.
- Filter by user, room/session, or event type.

INNOVATIVE ADDITIONS:
- "Session evidence pack" — one-click export bundling a session's full trail.
- Timeline view for a meeting (chronological: invite → lobby → admit → consent →
  recording start → files shared → end).
- Export selected logs for disputes or audits.

USER STORIES:
- As an Admin, I can prove who changed a room setting.
- As a Compliance officer, I can export logs for a specific client or session.
- As a Support agent, I can inspect a room timeline to troubleshoot, without
  seeing private content.

ACCEPTANCE CRITERIA:
- Logged events cannot be edited or deleted through the application.
- Each event records actor, action, target, timestamp, and old/new value where
  applicable, plus a correlation ID.
- An auditor can filter and export events for a given user/session/type.
- A session timeline reconstructs events in order.
- Support can view a timeline without exposure to message bodies, file contents,
  or recordings.

OUT OF SCOPE: operational/debug logging (separate system); analytics dashboards
(feature 018).
```

### `/speckit.clarify` — focus

- Exact taxonomy of audited event types and the canonical event schema.
- Tamper-evidence mechanism guarantees (hash chain; periodic anchoring?) and verification procedure.
- Redaction rules: what support vs. auditor vs. admin may see in each event.
- Evidence-pack contents/format (PDF + machine-readable bundle?) and signing.
- Retention of the audit log itself (often longest) and legal-hold.

### `/speckit.plan`

```text
/speckit.plan
Implement feature 009 on the agreed stack — this is Article XIV infrastructure.

BACKEND:
- AuditModule exposing an AuditService port other modules call. Prisma:
  AuditLog (orgId, actor, action, targetType/targetId, before/after JSON,
  correlationId, createdAt, prevHash, hash). Hash-chain: each row's hash covers
  its content + prevHash. ConsentRecord similarly append-only (feature 012).
- Append-only enforced in the database via triggers in
  prisma/migrations-extra/append_only.sql (no UPDATE/DELETE on audit_log /
  consent_record). Independent from Pino operational logs.
- Timeline = ordered query by session + correlationId. Evidence pack = a
  composed export (timeline + consent + recording metadata + file-access + host
  actions) generated server-side; design as a job (BullMQ) for large sessions.
- Strict field-level redaction by viewer role; default-deny content exposure.
- OpenAPI read/filter/export endpoints; all writes go through AuditService only.

FRONTEND (apps/admin):
- Audit explorer with filters (user/session/type/date), a session timeline view,
  redacted support view, and evidence-pack export. TanStack Query; virtualized
  lists for volume. react-i18next; accessible timeline.
- MSW mocks for audit queries + export.

VERIFY: include a hash-chain verification routine and tests proving tamper
attempts are detectable and in-band edits are impossible.
```

### `/speckit.tasks` note
Sequence the `AuditService` port + hash-chain + append-only triggers first (other features depend on it). MVP = write + read + filter. Evidence packs + timeline polish = V1/V2.

---

## 010 — Files & document workflow

**Blueprint §9 · Phase: MVP (upload/download/role visibility); versioning/access logs/expiry → V1; annotations/structured intake → V2 · Priority: P0 · Depends on: 001, 002**

### `/speckit.specify`

```text
/speckit.specify
Build secure file and document workflow so practitioners and clients can
exchange documents tied to a meeting, with tight access control.

SCOPE:
- Secure file upload before and during a meeting; files linked to the meeting.
- File preview; role-based visibility (who can see/download which file).
- Versioned uploads; file expiration and deletion.
- Download tracking.

NICHE ADDITIONS: legal case-document exchange; therapy intake forms/worksheets;
education assignments/handouts; fitness plan PDFs/certifications; coaching
workbooks/action plans.

USER STORIES:
- As a Host, I can attach a file to a meeting before it begins.
- As a Participant, I can view approved documents securely.
- As an Admin, I can revoke file access after a session ends.

ACCEPTANCE CRITERIA:
- A file uploaded to a meeting is visible only to roles/users granted access.
- A participant can preview/download only approved files.
- Uploading a new version preserves prior versions and records the change.
- Expired files and files past their expiry/retention are no longer accessible
  and are deleted per policy.
- Every download/access is recorded (who, which file/version, when).

OUT OF SCOPE: full document collaboration/co-editing (later); chat file links
are surfaced via feature 006.
```

### `/speckit.clarify` — focus

- Allowed file types/size limits; malware scanning requirement.
- Encryption (at rest/in transit) and key custody for DPDP.
- Access-grant granularity: per-file, per-role, per-participant; revocation semantics for already-downloaded files.
- Expiry default + interaction with retention policy (014) and legal hold.
- Preview rendering (server-side render vs. client) and its privacy implications.

### `/speckit.plan`

```text
/speckit.plan
Implement feature 010 on the agreed stack.

BACKEND:
- FilesModule. In-region (Mumbai) object storage, encrypted at rest; uploads via
  signed, expiring, scoped URLs. Prisma: File (meeting ref, owner, name, type,
  size, currentVersion), FileVersion (storage ref, hash, createdBy), FileAccess
  (grant: role/user, capability), FileAccessEvent (view/download).
- Default-deny visibility; RBAC + explicit grants. Versioning preserves history.
- Server-authoritative expiry/retention deletion (Article X), idempotent;
  honor legal hold.
- Malware scan on upload (port); Zod-validate any external storage/webhook
  payloads. Every access logged to audit (009).
- OpenAPI endpoints; Pino redaction of filenames if they may carry PII.

FRONTEND (apps/web + apps/admin):
- Upload (pre/in-meeting), file list with role-gated visibility, preview,
  version history, grant/revoke UI (admin/host), and download with logging.
  TanStack Query; RHF for metadata; react-i18next; accessible file list.
- MSW mocks for upload/list/access.

LATER (V2): annotations and structured intake packets — model versions/metadata
to accommodate without rework.
```

### `/speckit.tasks` note
MVP = upload + download + role visibility + access logging. Versioning, expiring links, and revocation = V1. Annotations/intake packets = V2.

---

## 011 — Niche workflow templates

**Blueprint §10 · Phase: MVP (one template); 2–3 templates → V1; template builder → V2 · Priority: P0 · Depends on: 001–010**

> The headline differentiator. Ship **one** vertical end-to-end first.

### `/speckit.specify`

```text
/speckit.specify
Build niche workflow templates — reusable, vertical-specific room configurations
that bundle the right defaults and workflow so a practitioner sets up a compliant
session in one click. This is VideoMeet's primary differentiator.

A template preconfigures: admission/waiting-room policy, required consent, file
permissions, recording default, layout/mode, reminders, and any
vertical-specific steps (intake, identity check, certificates, attendance).

TEMPLATES:
A) Tele-law — private attorney-client room; case intake; identity confirmation
   step; confidential file sharing; consent banner; legal-notice acknowledgment;
   audit trail of access and attendance.
B) Tele-therapy — waiting room by default; intake questionnaire; consent capture;
   session notes; follow-up reminder; no-show logging; private patient archive.
C) Online education / seminar — class scheduling; attendance tracking; breakout
   groups; instructor controls; certificates after completion; material sharing.
D) Fitness / coaching — group session presets; instructor spotlight; start/end
   timer; attendance; challenge-group breakouts; plan downloads; progress
   check-ins.

USER STORIES:
- As a Clinic owner, I can turn on a therapy-specific room template.
- As a Law-firm admin, I can use a legal consultation template with audit logs.
- As a Trainer, I can launch a class template with attendance and certificates.

ACCEPTANCE CRITERIA:
- Selecting a template applies all its defaults to a new meeting in one action.
- A template's required steps (e.g., consent, identity check) are enforced for
  that meeting; they cannot be silently skipped.
- The active template changes labels, defaults, and prompts to match the vertical
  (niche-aware UX).
- Admins can clone and edit an org-level template (V1).

PHASING: ship ONE template fully (recommend Tele-therapy or Tele-law) for MVP;
add 2–3 for V1; deliver a self-serve template builder in V2.

OUT OF SCOPE: building each underlying capability (those are features 001–010);
this feature composes and enforces them per vertical.
```

### `/speckit.clarify` — focus

- Which single template ships for MVP (recommend the one matching the first design partner).
- Template scope: org-level only, or per-practitioner overrides?
- How template-required steps interact when a host tries to bypass (hard-block vs. warn-and-log).
- Vertical UX delta: which exact labels/defaults/prompts change per vertical.

### `/speckit.plan`

```text
/speckit.plan
Implement feature 011 on the agreed stack as a composition layer over 001–010.

BACKEND:
- TemplatesModule. Prisma: MeetingTemplate (org, vertical, name, config JSON:
  admission policy, consent requirement, recording default, file permission
  defaults, layout/mode, reminder flow, required steps[]), and a link from
  Meeting → template. Validate config with Zod on write.
- Enforcement: a policy resolver applies template config when a meeting is
  created (002) and gates required steps (consent 012, identity check,
  attendance 013, certificates) at the right lifecycle points; required steps are
  hard-enforced + audited (009).
- Seed the chosen MVP vertical template; design config schema to support a V2
  builder without migration churn.
- OpenAPI; DTO validation.

FRONTEND:
- Template picker on meeting creation; vertical-aware labels/prompts driven by
  template config + react-i18next namespaces per vertical. Admin clone-and-edit
  template editor (V1) with RHF + Zod mirroring the config schema. apps/web +
  apps/admin.
- MSW mocks for template list/apply.

V2: visual template/blueprint builder (see "Session blueprint builder" idea).
```

### `/speckit.tasks` note
MVP: config schema + apply-on-create + enforce required steps + seed ONE vertical. Don't build all four; prove the composition with one, then templatize.

---

## 012 — Consent, notices & acknowledgments

**Blueprint §12 · Phase: V1 (banners + timestamp at MVP if paired with recording); versioned records → V1; policy bundles → V2 · Priority: P1 (P0 slice if recording ships with consent) · Depends on: 001, 003**

### `/speckit.specify`

```text
/speckit.specify
Build consent, notices, and acknowledgment capture so organizations can require
and prove informed consent before participation — essential for regulated
verticals.

SCOPE:
- A consent/notice prompt before entering a room.
- Custom legal/policy notices with an acknowledgment checkbox.
- Timestamped acceptance log; consent versioning.
- Role-specific notices (different notices for different roles/verticals).

EXAMPLES: therapy — consent to a telehealth session; legal — confidentiality
acknowledgment; training — recording + code-of-conduct acceptance.

USER STORIES:
- As an Admin, I can require users to accept a notice before joining.
- As a Practitioner, I can choose a different consent form per template.
- As an Auditor, I can see exactly which policy version was accepted, by whom,
  and when.

ACCEPTANCE CRITERIA:
- A user must accept the required policy before joining; declining prevents entry.
- Acceptance is recorded with the user, the exact policy version, and a
  timestamp.
- When a policy version changes, prior acceptances no longer satisfy the
  requirement and a fresh acceptance is required.
- Consent records are immutable and exportable as evidence.

OUT OF SCOPE: the recording indicator itself (008) — this feature supplies the
consent state recording depends on.
```

### `/speckit.clarify` — focus

- Decline behavior: block entry, allow audio-only, or hold in lobby?
- Granularity: per-meeting, per-template, per-recording action — which consents exist.
- Guardian/third-party consent for minors (education) or family (therapy).
- Withdrawal of consent mid-session and its effect (DPDP data-principal rights).

### `/speckit.plan`

```text
/speckit.plan
Implement feature 012 on the agreed stack.

BACKEND:
- ConsentModule. Prisma: ConsentPolicy (org, vertical/role scope, version, body,
  effectiveFrom), ConsentRecord (user/guest, policy+version, acceptedAt,
  correlationId) — append-only via prisma/migrations-extra/append_only.sql
  (Article XIV), mirroring audit_log.
- Enforcement gate at join (works with lobby 003 and templates 011): the latest
  required policy version must be accepted or entry is denied (default-deny);
  version bump invalidates stale acceptances.
- Withdrawal endpoint honoring DPDP rights; recorded immutably.
- OpenAPI; DTO + Zod validation; consent events surfaced in evidence packs (009).

FRONTEND (apps/web join flow + apps/admin policy editor):
- Pre-join consent prompt with required acknowledgment; admin policy editor with
  versioning (RHF + Zod). Auditor view of acceptances by version. react-i18next
  (notices must localize). Accessible, non-dismissable-until-acknowledged dialog.
- MSW mocks for consent fetch/accept.
```

### `/speckit.tasks` note
If recording (008) is in MVP, ship the consent-gate slice in MVP too. Otherwise MVP = banner + timestamp; full versioning V1; policy bundles V2.

---

## 013 — Attendance & participation tracking

**Blueprint §11 · Phase: V1 (logs at MVP); exports/threshold logic → V1; certificates/analytics → V2 · Priority: P1 · Depends on: 004, 009**

### `/speckit.specify`

```text
/speckit.specify
Build attendance and participation tracking so organizations can prove who
attended, for how long, and (for education/fitness) issue completion
certificates.

SCOPE:
- Join/leave timestamps; session duration summaries.
- Late-join and early-leave detection.
- Attendance reports exportable as CSV/PDF.
- Certificate generation for qualifying sessions.

INNOVATIVE ADDITIONS:
- Participation score for classes.
- Completion rules based on attendance duration (auto "present" only after a
  minimum duration).
- Host-verified attendance check.

USER STORIES:
- As an Educator, I can export attendance for a whole month.
- As a Seminar organizer, I can generate certificates for attendees who stayed
  long enough.
- As an Admin, I can prove who was in a session and for how long.

ACCEPTANCE CRITERIA:
- Each participant's join/leave times and total duration are recorded accurately,
  including across reconnects.
- "Present" is marked only when the configured minimum duration is met.
- Attendance for a date range exports to CSV and PDF.
- Certificates are generated only for attendees meeting completion rules and
  carry verifiable details.

OUT OF SCOPE: vertical analytics dashboards (018) — this feeds them.
```

### `/speckit.clarify` — focus

- Duration accounting across reconnects/breakouts (sum of presence vs. wall-clock).
- Completion-rule configurability (min %, min minutes, host override).
- Certificate template/branding and verification mechanism (QR/verify link?).
- PDF/CSV export format and whether exports are auditable artifacts.

### `/speckit.plan`

```text
/speckit.plan
Implement feature 013 on the agreed stack.

BACKEND:
- AttendanceModule. Derive from MediaSession/participant presence events (004)
  and WaitingRoomEvents (003). Prisma: AttendanceRecord (meeting, participant,
  joinedAt/leftAt segments, totalDuration, present flag, participationScore),
  Certificate (recipient, meeting, criteria met, issuedAt, verifyToken).
- Presence aggregation handles reconnects and breakout time per the clarify rule.
  Completion rules evaluated server-side; certificate issuance idempotent.
- Exports: CSV + server-rendered PDF as artifacts; export action audited (009).
- OpenAPI; DTO validation.

FRONTEND (apps/admin + host view):
- Attendance report with date-range filter + CSV/PDF export; certificate
  issuance/preview; host-verified attendance toggle. TanStack Query;
  react-i18next; accessible tables. MSW mocks for reports/certificates.
```

### `/speckit.tasks` note
MVP = attendance logs (join/leave/duration). Exports + threshold "present" logic = V1. Certificates + participation analytics = V2.

---

## 014 — Admin console

**Blueprint §15 · Phase: MVP (essential dashboard); branding/policies/logs/billing → V1; compliance dashboards → V2 · Priority: P0 (core) → P1 · Depends on: 001, 009**

### `/speckit.specify`

```text
/speckit.specify
Build the admin console — the single place where owners/admins run their
organization: users, meetings, logs, recordings, templates, policies, branding,
and billing.

SCOPE:
- Organization dashboard; user management; meeting list; session logs;
  recording library; template settings; branding settings; billing settings;
  retention-policy settings; support diagnostics.

INNOVATIVE ADDITIONS:
- Organization health score; compliance-readiness checklist; usage heatmaps;
  vertical-specific settings panels; template clone-and-edit workflows.

USER STORIES:
- As an Owner, I can see all activity across my organization.
- As an Admin, I can apply a default waiting-room policy to all meetings.
- As a Support rep, I can diagnose issues without accessing private content.

ACCEPTANCE CRITERIA:
- An admin can set org-wide defaults (e.g., waiting-room, recording, retention)
  that new meetings inherit.
- The console surfaces users, meetings, logs, and recordings within the
  organization only (tenant-isolated).
- Support diagnostics expose operational health and timelines without exposing
  message bodies, files, or recordings.
- Every admin configuration change is audited.

OUT OF SCOPE: the deep mechanics of each managed feature (those are their own
specs); this is the management surface that composes them.
```

### `/speckit.clarify` — focus

- Which settings are org-wide defaults vs. per-meeting overridable, and precedence.
- Support role's exact visibility (the redaction boundary) vs. admin/auditor.
- "Health score" and "compliance readiness" definitions (what inputs, thresholds).
- Retention-policy granularity per data class (chat/files/recordings/audit).

### `/speckit.plan`

```text
/speckit.plan
Implement feature 014 on the agreed stack (apps/admin, internal SPA).

BACKEND:
- AdminModule aggregating read/config endpoints across modules; OrgSettings
  (defaults), RetentionPolicy (per data class) in Prisma. All config writes go
  through audited services (009) and respect RBAC (Owner/Admin) + tenant scope.
- Support diagnostics endpoints return health/timeline with strict redaction
  (no content). Health score / compliance checklist computed server-side from
  existing signals.
- OpenAPI; DTO validation; Pino redaction.

FRONTEND (apps/admin):
- React 19 + React Router v7 + TanStack Query v5 over @repo/api-client. Sections:
  dashboard, users/roles (reuse 001), meetings, audit explorer (reuse 009),
  recording library (reuse 008), templates (011), branding (017), billing (015),
  retention policies, diagnostics. RHF + Zod for settings. react-i18next.
- MSW mocks per section so the console builds ahead of endpoints.
```

### `/speckit.tasks` note
MVP = essential dashboard + user mgmt + meeting list + org defaults + log access. Branding/billing/policy panels and health/compliance dashboards are V1/V2 (mostly compose other specs).

---

## 015 — Billing & subscriptions

**Blueprint §17 · Phase: MVP (plans + seat billing); add-ons/limits → V1; usage metering/reseller → V2 · Priority: P0 (basic) → P1 · Depends on: 001**

### `/speckit.specify`

```text
/speckit.specify
Build billing and subscriptions so owners can self-serve plans, seats, and
invoices without contacting support.

SCOPE:
- Per-user (seat) pricing and flat monthly pricing; free trials.
- Plan limits and add-on features; seat management (add/remove).
- Invoice history.

INNOVATIVE ADDITIONS:
- Vertical-based plans; compliance add-on packages; session-based overage
  billing; organization-level licensing; temporary seat grants for seasonal
  teams.

USER STORIES:
- As an Owner, I can upgrade seats without contacting support.
- As a Finance admin, I can download invoices.
- As a Sales rep, I can quote a plan based on usage and compliance needs.

ACCEPTANCE CRITERIA:
- An owner can change the plan and seat count self-serve; entitlements update
  accordingly.
- Plan limits are enforced (e.g., max seats, features gated by tier).
- Invoices are listed and downloadable for the organization.
- A trial converts or lapses correctly at its end date.
- Billing changes are recorded (audit) without storing raw payment card data.

OUT OF SCOPE: tax/GST specifics and the payment processor choice (decide in plan);
revenue analytics (018).
```

### `/speckit.clarify` — focus

- Payment processor (India-friendly: Razorpay/Stripe India) and GST/tax handling.
- Entitlement model: how plan/add-ons map to feature gates across the app.
- Overage/usage-metering definition (per session? per minute? per recording GB?).
- Trial length/conversion and dunning policy.

### `/speckit.plan`

```text
/speckit.plan
Implement feature 015 on the agreed stack.

BACKEND:
- BillingModule integrating an India-capable processor (e.g., Razorpay/Stripe;
  confirm in clarify). Prisma: Subscription (org, plan, status, period),
  Plan/Entitlement, SeatGrant (incl. temporary/seasonal), Invoice, AddOn.
- Entitlements resolved by a guard other features query (feature gating).
  No raw card data stored — tokens only. Webhooks from the processor
  Zod-validated before use; idempotent handling (Article XII) for billing events.
- Server-authoritative trial/period transitions via the scheduler (Article X).
  All billing-relevant changes audited (009), PII/financial fields redacted in
  logs.
- OpenAPI; DTO validation.

FRONTEND (apps/admin + apps/web owner):
- Plan/seat management, invoice list/download, add-on toggles, trial status.
  TanStack Query; RHF + Zod for checkout/seat changes. react-i18next (currency/
  GST formatting). MSW mocks incl. webhook-driven state for tests.
```

### `/speckit.tasks` note
MVP = plan + seat billing + invoices + entitlement gate. Add-ons/limits = V1. Usage metering + reseller pricing = V2. Mark webhook idempotency + entitlement enforcement as critical-path.

---

## 016 — Notifications & reminders

**Blueprint §14 · Phase: MVP (email reminders + start alerts); cancellation/follow-up → V1; SMS/push/personalization → V2 · Priority: P1 · Depends on: 002**

### `/speckit.specify`

```text
/speckit.specify
Build notifications and reminders so participants show up prepared and hosts know
when someone is waiting.

SCOPE:
- Email reminders; "session starting soon" alerts.
- Host notification when a participant is waiting (ties to lobby 003).
- "Recording started" alerts.
- Follow-up reminders; cancellation and reschedule notifications.

INNOVATIVE ADDITIONS:
- Smart reminder pacing per vertical.
- "Join now" and "prepare documents" reminder states.
- No-show follow-up workflow; post-session feedback request.

USER STORIES:
- As a Participant, I get a reminder before the meeting starts.
- As a Host, I'm notified when someone is waiting.
- As an Admin, I can define reminder templates.

ACCEPTANCE CRITERIA:
- A reminder is delivered ahead of a scheduled meeting at the configured lead
  time(s), in the recipient's locale.
- Cancelling/rescheduling a meeting triggers the corresponding notification and
  invalidates stale reminders.
- A "someone is waiting" notification reaches the host promptly.
- No-show triggers the configured follow-up.
- Reminder firing is reliable and not duplicated.

OUT OF SCOPE: the schedule source of truth (defined in 002); SMS/push are V2
channels (design channel-agnostic now).
```

### `/speckit.clarify` — focus

- Channels at each phase (email MVP; SMS/push V2) and provider choice (in-region/DLT compliance for India SMS).
- Reminder lead-time configuration (org default vs. template vs. per-meeting) and quiet hours.
- Template authoring scope and localization.
- Delivery guarantees + de-duplication expectations.

### `/speckit.plan`

```text
/speckit.plan
Implement feature 016 on the agreed stack.

BACKEND:
- NotificationsModule with a channel-agnostic Notification port (email now;
  SMS/push V2). Prisma: NotificationTemplate (org, type, locale, body),
  NotificationLog (recipient, channel, status, dedupeKey).
- Firing is server-authoritative and idempotent (Article X): scheduler computes
  due reminders from meeting occurrences (002), bucketed by due-time, via
  @nestjs/schedule + SELECT … FOR UPDATE SKIP LOCKED, escalating to BullMQ +
  Redis for durable delayed sends. Missed tick = P0 alarm. Cancel/reschedule
  invalidates pending sends idempotently.
- "Someone waiting" + "recording started" are event-driven off the gateway.
  Email via a transactional provider (in-region where required); Zod-validate
  provider webhooks (bounces/delivery). Audit notable sends (009).
- OpenAPI; DTO validation; PII redaction in logs.

FRONTEND (apps/admin):
- Reminder template editor with locale variants and lead-time config; delivery
  log view. RHF + Zod; react-i18next; TanStack Query. MSW mocks for templates/log.
```

### `/speckit.tasks` note
MVP = email reminders + start alert + waiting-host alert, all idempotent. Cancellation/reschedule + follow-ups = V1. SMS/push/personalization = V2. Idempotent firing is critical-path (Article X).

---

## 017 — Branding & white-labeling

**Blueprint §16 · Phase: V1 (logo/colors at MVP-lite); custom join page/email → V1; full white-label → V2 · Priority: P1 · Depends on: 001, 014**

### `/speckit.specify`

```text
/speckit.specify
Build branding and white-labeling so an organization (or reseller) can make
VideoMeet feel like their own product.

SCOPE:
- Logo upload; theme colors; custom room names; organization domain branding;
  email-template branding; a custom join page.

INNOVATIVE ADDITIONS:
- Per-vertical starter themes ("Clinic mode", "Firm mode", "School mode").
- A rebrandable white-label package for agencies/resellers.

USER STORIES:
- As a Business owner, I can make the app feel like my own platform.
- As a Reseller, I can offer the product under my brand.

ACCEPTANCE CRITERIA:
- Uploaded logo and colors apply consistently across participant-facing surfaces
  and emails for that organization.
- The custom join page reflects the organization's branding before/while joining.
- Branding is scoped to the organization; one org's branding never leaks to
  another.
- White-label mode (V2) removes VideoMeet's own marks where licensed.

OUT OF SCOPE: the admin console chrome itself; pricing of white-label tiers (015).
```

### `/speckit.clarify` — focus

- Which surfaces are brandable (join page, in-call chrome, emails, certificates) and which are fixed.
- Custom domain handling (CNAME/SSL) for join pages — V1 or V2?
- White-label entitlement gating (ties to 015) and reseller hierarchy.
- Theming constraints to preserve accessibility (contrast) regardless of chosen colors.

### `/speckit.plan`

```text
/speckit.plan
Implement feature 017 on the agreed stack.

BACKEND:
- BrandingModule. Prisma: BrandingSettings (org, logo ref, palette, room-name
  pattern, email branding, join-page config, whiteLabel flag). Assets in
  in-region object storage. Entitlement-gated via billing (015). Changes audited
  (009). OpenAPI; DTO validation.

FRONTEND (apps/web join page + apps/admin editor):
- Theme provider driven by org BrandingSettings (CSS variables/tokens); branded
  join page; branded email templates. Enforce accessible contrast in the theme
  engine regardless of chosen palette. Per-vertical starter themes. RHF + Zod
  editor with live preview; react-i18next; TanStack Query. MSW mocks for branding
  fetch/save.

V2: full white-label (custom domain + removal of default marks where licensed).
```

### `/speckit.tasks` note
MVP-lite = logo + colors. Custom join page + email branding = V1. Full white-label + custom domains = V2.

---

## 018 — Analytics & reporting

**Blueprint §18 · Phase: V1 (basic usage); vertical reports → V1/V2; predictive → V2 · Priority: P1 → P2 · Depends on: 009, 013**

### `/speckit.specify`

```text
/speckit.specify
Build analytics and reporting so admins, practitioners, and owners understand
usage, outcomes, and (per vertical) the metrics that matter to their business.

SCOPE:
- Core metrics: meeting count, user activity, session duration, attendance,
  recording usage, no-show rate, invite-to-join conversion, room-occupancy
  trends.

INNOVATIVE ADDITIONS (vertical-specific):
- Therapy: no-show + recurrence; Legal: consultation completion rate;
  Education: attendance + certificate issuance; Fitness: class retention.
- Practitioner productivity reports; organization compliance summary;
  revenue per active seat.

USER STORIES:
- As an Admin, I can see which rooms are used most often.
- As a Practitioner, I can track session frequency and attendance.
- As a Business owner, I can understand revenue tied to active users.

ACCEPTANCE CRITERIA:
- Dashboards reflect the organization's data only (tenant-isolated) and respect
  role visibility (a practitioner sees their own; an admin sees org-wide).
- Metrics are derived from recorded events (attendance/audit/billing), not
  re-entered, so they reconcile with the underlying records.
- Reports can be filtered by date range and exported.
- No participant content (messages/files/recordings) is exposed in analytics.

OUT OF SCOPE: the event capture itself (009/013/015 produce the data);
predictive recommendations are V2.
```

### `/speckit.clarify` — focus

- Real-time vs. batch (acceptable data freshness) and storage approach (read models / materialized views vs. a warehouse).
- Exact metric definitions (e.g., "no-show", "active seat", "completion").
- Role-scoped visibility rules for each report.
- Privacy: ensure aggregates can't re-identify individuals (small-cohort suppression).

### `/speckit.plan`

```text
/speckit.plan
Implement feature 018 on the agreed stack.

BACKEND:
- AnalyticsModule reading from existing sources: AttendanceRecord (013),
  AuditLog/timeline (009), Meeting/occurrence (002), Billing (015), telemetry
  (004). Build read models / Postgres materialized views (refreshed on a
  server-authoritative schedule, Article X) rather than querying hot tables.
- Tenant + role scoping enforced in queries; small-cohort suppression for
  privacy. Vertical metric sets parameterized by template/vertical. No content
  fields ever selected.
- OpenAPI read/export endpoints; exports audited (009).

FRONTEND (apps/admin + practitioner view):
- Dashboards (charts) with date-range filters, vertical-specific report sets, and
  export. TanStack Query; a charting lib; react-i18next (localized number/date).
  Accessible chart alternatives (data tables). MSW mocks for metrics.

V2: predictive analytics/recommendations as an additive layer.
```

### `/speckit.tasks` note
MVP/V1 = basic usage metrics from existing events. Vertical reports = V1/V2. Predictive = V2. Build read models early to avoid hot-path load.

---

## 019 — Integrations (calendar, webhooks, public API)

**Blueprint §19 · Phase: V1 (calendar export + webhooks); API + 3rd-party → V1/V2; automation recipes → V2 · Priority: P1 → P2 · Depends on: 002, 009**

### `/speckit.specify`

```text
/speckit.specify
Build integrations so customers can connect VideoMeet to their existing tools and
developers can automate workflows.

SCOPE:
- Calendar integration; email integration; file-storage integration.
- Webhook support (events like session started/ended, recording ready,
  consent accepted).
- A public API; CRM/export support.

INNOVATIVE ADDITIONS:
- Intake-form sync with CRM; auto-creation of sessions from scheduling tools;
  certificate delivery via email automation; client-record sync for approved
  systems.

USER STORIES:
- As a Customer, I can connect scheduling so meetings are created automatically.
- As a Developer, I can receive webhook events when sessions start/end.
- As an Operator, I can automate repetitive admin work.

ACCEPTANCE CRITERIA:
- A subscribed webhook endpoint receives signed, verifiable events for the
  subscribed event types, with retries on failure.
- The public API exposes the same capabilities as the app under the same
  permission model (no privilege escalation via API).
- Calendar sync creates/updates/cancels meetings in the connected calendar
  consistently.
- All integration credentials are stored securely and revocable; integration
  activity is audited.

OUT OF SCOPE: building each third-party connector's full feature set in MVP —
prioritize calendar + webhooks + API surface first.
```

### `/speckit.clarify` — focus

- Webhook event catalog + delivery guarantees (at-least-once, signing, retry/backoff, replay).
- API auth model (API keys vs. OAuth client credentials) and rate limits, scoped to RBAC.
- First connectors to ship (Google/Microsoft calendar? which CRM?) and DPDP data-sharing constraints.
- Two-way calendar sync conflict resolution.

### `/speckit.plan`

```text
/speckit.plan
Implement feature 019 on the agreed stack.

BACKEND:
- IntegrationsModule + WebhooksModule. The public API IS the OpenAPI 3.1 contract
  already generated (Article XI) — expose it with API-key/OAuth client-credential
  auth that maps to the same RBAC/entitlements; no separate privilege path.
- Webhooks: Prisma WebhookSubscription (org, url, events, secret), WebhookDelivery
  (attempt log). Signed payloads (HMAC); at-least-once with idempotency keys
  (Article XII) and exponential backoff via BullMQ + Redis; replay endpoint.
  Inbound third-party payloads Zod-validated before use.
- Calendar: implement the CalendarSync port designed in 002 (Google/Microsoft);
  reconcile create/update/cancel. CRM/file-storage via the same port pattern.
  All integration activity + credential changes audited (009); secrets encrypted.
- OpenAPI doc published as the developer contract; rate limiting + key mgmt.

FRONTEND (apps/admin):
- Integration settings: connect calendar/CRM/storage, manage API keys, configure
  webhooks, view delivery logs. RHF + Zod; TanStack Query; react-i18next.
  MSW mocks for integration config + webhook logs.

V2: automation recipes / partner ecosystem on top of the webhook + API surface.
```

### `/speckit.tasks` note
V1 = calendar export (from 002) + webhooks + public-API exposure of the OpenAPI contract. Third-party connectors and automation recipes = V1/V2. Webhook signing + idempotent retries are critical-path.

---

# Appendix

## A. Suggested `/speckit.checklist` runs

Run targeted checklists during spec/plan refinement on the high-risk features:

```text
/speckit.checklist Security & DPDP: verify tenant isolation, least-privilege,
PII redaction, consent gating, data residency, and retention/deletion for this
feature.
```
```text
/speckit.checklist Compliance evidence: verify every trust-relevant action is
audited (actor/target/timestamp/correlation id) and reconstructable in a timeline.
```
```text
/speckit.checklist Real-time reliability: verify reconnect, low-bandwidth
fallback, idempotent server-authoritative firing, and graceful 403/409 handling.
```

Best targets: 001, 008, 009, 012 (security/compliance); 004, 007, 016 (reliability).

## B. `/speckit.analyze` reminder

Run `/speckit.analyze` **after** `/speckit.tasks` and **before** `/speckit.implement` on every feature to catch spec↔plan↔tasks gaps — especially cross-feature dependencies (e.g., 008→009 audit, 008→012 consent, 011→all, 016→002 scheduling).

## C. Data-model coverage check

The blueprint's entity groups should appear across these specs (use to confirm nothing is orphaned):

| Entity group | Owning feature(s) |
| --- | --- |
| users, organizations, memberships, roles | 001 |
| meetings, meeting_participants, meeting_templates | 002, 011 |
| waiting_room_events | 003 |
| breakout_rooms | 007 |
| chat_messages | 006 |
| recordings | 008 |
| files | 010 |
| consent_records | 012 |
| attendance_records | 013 |
| audit_logs | 009 |
| notifications | 016 |
| subscriptions, invoices | 015 |
| branding_settings | 017 |
| retention_policies | 014 |

## D. V2 differentiator ideas → future specs

These blueprint ideas become their own `/speckit.specify` runs in Phase 3, composing the features above:

1. **Session blueprint builder** — visual editor producing reusable room logic (extends 011).
2. **Compliance timeline view** — packaged chronological session view (extends 009).
3. **Vertical mode switch** — global UI mode by vertical (extends 011 + i18n).
4. **Session evidence pack** — one-click compliance export (extends 009).
5. **Smart room presets** — saved practitioner presets ("Confidential one-to-one", "Group class with recording") (extends 011).

---

### Quick start

1. `/speckit.constitution` → paste §4.
2. For feature 001: `/speckit.specify` (§001) → `/speckit.clarify` → `/speckit.plan` (§001) → `/speckit.analyze` → `/speckit.tasks` → `/speckit.implement`.
3. Repeat down the sequence in §2. Ship 001–011 + P0 slices of 014/015 for MVP.
