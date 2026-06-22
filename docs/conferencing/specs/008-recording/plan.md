# Implementation Plan: Recording & Playback

**Branch**: `008-recording` | **Date**: 2026-06-12 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/008-recording/spec.md`

## Summary

Feature 008 lets a host **capture a session as a recording** and lets permitted
people **play it back or download it** afterward. A recording in VideoMeet's
regulated settings is **sensitive evidence** (privileged legal discussion, PHI, a
minor's image), so the feature is built around four guarantees: **everyone knows
when recording is happening** (an always-visible indicator, no silent capture),
**recording only happens when the required consent is satisfied** (a consent gate),
**only the right people can ever access the recording and every access is provable**
(role-scoped signed expiring URLs + a full access log), and **the recording is kept
exactly as long as policy allows then reliably destroyed** unless a legal hold says
otherwise (server-authoritative scheduled deletion).

**Two planes, exactly as 004–007.** The **media plane** is the same self-hosted
in-region LiveKit SFU: VideoMeet's server instructs the SFU's **egress/capture**
capability (via the `MediaServerPort`, extended here) to record the room's media
into a stored file. The heavy media work happens in the SFU, not the application.
The **control plane** is the NestJS backend: it is authoritative for **whether a
recording may start** (consent gate satisfied + role authorized), it **starts and
stops** the recording, **broadcasts the recording-indicator state** to every
participant over 004's real-time `/session` channel, **registers the stored
recording's metadata** (including a `contentHash` computed at finalization),
**issues signed, expiring, role-scoped access URLs** for playback/download and
**logs every issuance and use**, and **schedules and executes retention deletion**
honoring legal hold. **A recording can never start without the control plane
authorizing it, and no participant ever sees a session being recorded without the
indicator being shown** (default-deny on silent capture, Articles I/VI).

**This feature is a 004 SIBLING module (`RecordingModule`), not an extension** —
mirroring how 006 (ChatModule) and 007 (BreakoutModule) are siblings of MediaModule
rather than living inside it. It **reuses, does not redefine**, 004's seams: the
`/session` socket.io gateway + `SessionRealtimePort` (imported from MediaModule so
the recording indicator broadcasts over the SAME gateway — one new push method
`recordingState`); the `MediaServerPort` token-mint seam (extended with an
egress sub-capability: `startEgress` / `stopEgress` returning a storage handle +
duration — the default `LocalLiveKitAdapter` NEVER connects); the `AuditRecorder`
port (Article XIV, the recorded 001 exception); the public token-in-handler pattern
for participant/host surfaces and `@OrgScoped` + `TenantPrismaService` for the
admin recording-library/access-log read; the `AppException` typed-error envelope;
the `@nestjs/schedule` sweeper pattern (the retention sweeper mirrors 006's
`ChatRetentionSweeper` exactly); and the `MediaSession.recordingActive` field 004
**reserved** for this feature (now driven by this feature).

**New control surface** is a small set of REST endpoints under `/session`
(host start/stop, participant recording-state read) plus a `/recordings` surface
(access-URL issuance, the media-serving endpoint the URL points at, and the admin
library/access-log read), plus one new push event on the existing `/session`
gateway. **New persistence is additive only**: a `Recording` (the captured segment:
session, status, who/when, storage ref, `contentHash`, applied retention policy +
legal-hold + deletion facts), a `RecordingAccessGrant` (a signed, expiring,
role-scoped capability to view|download one recording — the durable basis for a
default-deny access URL and the record it was issued), a `RecordingAccessEvent`
(the append-only access record: issuance + each use), and a `RecordingLifecycleEvent`
(the append-only lifecycle/timeline-feeding record: start/stop/consent-gate/
deletion/legal-hold/integrity, carrying everything 013 needs). Plus enums. **No
existing model is rewritten** — only the `MediaSession.recordingActive` boolean
(reserved by 004) is now written, and back-relations are added to `Organization`/
`MediaSession`. The consent gate (012), retention-policy value + legal-hold (014),
niche record-by-default/audience/retention defaults (011), the audit hash-chain
store (009), and the session-timeline placement (013) are all consumed via ports /
the existing interface with safe defaults and recorded under **Deferred
dependencies**. **Transcript / search / clip are V2 and NOT built** — the metadata
is designed to accommodate a later transcript/derived-asset association without
reshaping the model (FR-029).

## Technical Context

**Language/Version**: TypeScript 5.9 (repo strict config — `strict`,
`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`,
`useUnknownInCatchVariables`, `verbatimModuleSyntax`; **no `any`**). Node.js 24 LTS.

**Primary Dependencies**: NestJS 11 (ESM, NodeNext) · `@nestjs/websockets` +
`@nestjs/platform-socket.io` + `socket.io` (present; the 004 `/session` gateway is
reused via the exported `SessionRealtimePort`, no new gateway) · `livekit-server-sdk`
(present — the recording is produced by extending the existing token-mint seam with
an **egress** sub-capability; the default adapter NEVER connects) · `@nestjs/schedule`
(present — the retention `@Cron` sweeper, mirrors 006/007) · Prisma 7.8 +
`@prisma/adapter-pg` · `@nestjs/swagger` → OpenAPI 3.1 · `class-validator` /
`class-transformer` DTOs + Zod for external payloads · `jose` (existing
`TokenService` — the signed expiring access URL is an HS256 JWT minted with the
existing key, the 002/004 join-link/credential pattern, NOT a new crypto scheme) ·
Node `crypto` (built-in — `createHash('sha256')` over the stored bytes for the
`contentHash`; no new dependency) · Pino structured logs with PII/secret redaction.
Frontend: React 19 + Vite, react-router v7, TanStack Query v5 (recording **control**
+ library endpoints) over `@repo/api-client`, `socket.io-client` (present — handle
the new `recordingState` push), react-i18next (en + hi). **No new runtime
dependency is introduced.** Object storage: an `ObjectStoragePort` whose default
binding is a **local filesystem adapter** (writes encrypted bytes under a
dev/test directory; no live cloud) — the S3-compatible (AWS Mumbai) adapter is the
production binding behind the same port, not built tonight.

**Storage**: PostgreSQL 17 via Prisma. **Additive models only**: `Recording`,
`RecordingAccessGrant`, `RecordingAccessEvent`, `RecordingLifecycleEvent`, and enums
`RecordingStatus`, `RecordingStopReason`, `RecordingAccessCapability`,
`RecordingAccessEventType`, `RecordingLifecycleEventType`. The recorded **media
bytes** live in the object store (filesystem-fallback in dev/tests, S3 in prod), never
in Postgres; the DB holds only metadata + storage references + the access/custody
records. No existing model is rewritten; `MediaSession.recordingActive` (reserved by
004) is now driven by this feature. See [data-model.md](./data-model.md).

**Testing**: Vitest 4. API: black-box over a booted Nest app
(`apps/api/test/helpers.ts`), the SFU **egress** mocked at the `MediaServerPort`
boundary (a recording adapter returns a deterministic storage handle + byte buffer —
no live SFU, no live network), the object store bound to the **filesystem-fallback**
adapter pointed at a temp dir (so encrypted-at-rest placement + re-hash integrity are
asserted against real files), the realtime gateway overridden with the recording
`SessionRealtimePort` adapter (the 004 approach — the suite opens no socket), and the
consent-gate / retention-policy / template ports bound to stubs (the safe defaults,
or a test stub flipping "not satisfied" / "short window" / "legal hold"). The
retention sweeper is invoked **directly** (`sweepDueRecordings()`) so idempotency /
missed-tick / legal-hold paths run without a `@Cron` wait (the 006/007 pattern).
Web/admin: Vitest + @testing-library/react, HTTP mocked with MSW from the OpenAPI
contract; the recording indicator, consent prompt, and library/access-log views
tested with no live socket and no live media.

**Target Platform**: Linux server (API) + modern evergreen browsers (web/admin SPA).
Media + recording residency: AWS Mumbai (the in-region SFU produces the recording;
the object store is in-region; the recording never leaves the region — DPDP, Article
IV). In dev/tests the filesystem-fallback store keeps the bytes local.

**Project Type**: Web application — NestJS control-plane API + two React SPAs in the
existing pnpm monorepo. Matches the established `apps/api`, `apps/web`, `apps/admin`,
`packages/*` layout. The API change lives in a **new** `apps/api/src/recording/`
module (a 004 sibling, like `apps/api/src/chat/` and `apps/api/src/breakout/`).

**Performance Goals**: The recording indicator appears for / clears from **100%** of
participants promptly (a few seconds — the 004 control-plane budget) on start/stop and
on join (SC-001). The actual recorded media is produced by the SFU egress plane, not
the API. Start/stop, consent-gate consult, access-URL issuance, and the retention
claim are sub-request DB operations (guarded compare-and-set; no live network in the
default adapters). `contentHash` computation runs once at finalization over the
stored bytes (streamed; off the request path where the egress is asynchronous).

**Constraints**: Default-deny on **record-start, record-stop, and recording-access**
(Articles I/VI) — enforced at the control plane / data-access layer, not the UI, so a
client cannot bypass it. **No silent capture** — the indicator is broadcast whenever
recording is active and never suppressed (FR-002). Recording **MUST NOT start until
the consent gate is satisfied** (FR-006). Access URLs are **signed, expiring,
single-recording-scoped, role-scoped** and cannot be shared to grant open /
cross-recording / cross-organization access (FR-012). Tenant isolation at the
data-access layer on every recording, media, URL, access-log, retention, and record
surface (Article VII). DPDP residency + **encryption at rest** for the stored media
(Article IV). Retention deletion is **server-authoritative and idempotent**
(exactly-once media delete; re-run/overlap/missed-tick safe; missed tick recovers)
honoring **legal hold** (Articles IX/X). The recording's **record/`contentHash`
survives media deletion** (FR-022). Metadata/records are **append-only** and cannot
be edited or deleted through the application (Article XIV; hardened by 009's triggers).

**Scale/Scope**: **MVP slice** — host start/stop recording + the always-visible
indicator broadcast to all (US1), the consent-gate consult + prompt with the safe
default (US2), role-gated access via signed expiring URLs with issuance/use logging
(US3), the `contentHash` + lifecycle/access audit emission (US4 core), and
control-plane default-deny authorization with logged denials (US7). **V1 slice** —
server-authoritative retention deletion with idempotency + safe per-vertical default
(US5), legal-hold suppression (US5/US8 paths), the integrity-verification routine +
tamper detection (US4 verification), the admin recording-library + access-log view
(US6), niche record-by-default/audience/retention defaults via the template seam
(SC-015). **Out of scope (documented, unimplemented)**: **transcript generation,
searchable playback, clipping** (V2 — metadata designed to accommodate, FR-029); live
media editing / transcoding / thumbnails / an advanced player beyond playback+download;
the consent **content/versioning/per-participant enforcement** (012); the audit
hash-chain **store** + verification routine (009); the retention-policy **value config
UI** + legal-hold **administration** (014); template **authoring** (011); the
session-timeline **view** + analytics (013/018); per-breakout recording scoping (007).
Cross-feature seams — 012 consent, 014 retention value + hold, 011 niche defaults,
009 audit backbone, 013 timeline, 004 egress + indicator channel — all consumed via
ports / the existing interface with safe defaults (see **Deferred dependencies**).

## Constitution Check

*GATE: evaluated before Phase 0 and re-checked after Phase 1 design. Result:
PASS — no NEW exceptions required. The only standing exception is the
audit-store-via-port reuse already recorded for Article XIV in feature 001's plan
(events emit through the `AuditRecorder` port until 009's hash-chained backbone
lands); this feature inherits it, it is not new.*

| Article | Verdict | How this plan complies |
|---|---|---|
| **I — Security by default** | PASS | Recording is default-deny: only the host/practitioner (or a role explicitly permitted by policy) may start/stop, and the right to start is granted at the **control plane** — a participant the control plane has not authorized cannot record even if their client tries (FR-001/FR-023). The **indicator is always shown** while recording (no silent capture, FR-002) — capturing without the indicator is impossible by construction (the indicator broadcast and the egress start are the same committed transition). An unauthorized start/stop/access is **denied with a clear reason and recorded** (FR-001/FR-011/FR-023, US7). |
| **II — Niche-aware UX** | PASS | Whether a session records by default, the default playback audience, the retention default, and the recording-consent notice content are carried per vertical from the meeting's template via the `RecordingTemplatePolicyPort` (011), with safe defaults when none is supplied (FR-027/SC-015). The underlying recording/consent-gate/access/retention model is identical across verticals (relabel = i18n only). Participant-facing strings (indicator, consent prompt, access messages) are en+hi keys (FR-027/FR-028). |
| **III — Low-friction joining** | PASS | No new join friction. A participant already in the room (001–004) immediately **sees** the recording indicator on join (FR-003) and is shown the recording-consent notice — these are surfaced to them, not gates they must clear to join. No extra account; the consent prompt is one acknowledgment (real per-participant enforcement is 012's). |
| **IV — Compliance posture first (DPDP)** | PASS | Recordings are stored **in-region (AWS Mumbai), encrypted at rest, over encrypted transport**, behind the `ObjectStoragePort` (S3 in prod; filesystem-fallback in dev/tests), and **never leave the region** (FR-009/SC-003). Consent **precedes capture** via the consent gate (FR-006). Retention deletion + legal hold honor the data-minimization/retention rules (Articles IX). The `contentHash` + every lifecycle/access event are written to the tamper-evident audit trail (Article XIV). |
| **V — Workflow over bloat** | PASS | Every capability maps to delivering a session (capture it), or proving compliance (consented, visible, accountable, tamper-evident, retention-governed). Transcript/search/clip are explicitly **not built** (V2) to keep the slice focused; live editing / transcoding / advanced player are out of scope. |
| **VI — Least privilege / default-deny** | PASS | Record control and recording access are least-privilege: host-only record by default; access default-deny to the recording host, admins, and explicitly granted roles; **auditors strictly read-only** (every auditor write blocked, FR-014/FR-023). A non-authorized start/stop, a non-permitted access, and a direct client-side bypass are **denied + recorded** (FR-001/FR-011/FR-023). Ambiguity resolves to deny + audit. |
| **VII — Multi-tenant isolation** | PASS | `Recording`, `RecordingAccessGrant`, `RecordingAccessEvent`, `RecordingLifecycleEvent` are tenant-scoped (`organizationId`) and added to `TENANT_OWNED_MODELS` so the tenant client auto-scopes them; the storage **object key** is org-namespaced; the signed access URL carries the org claim and is re-checked server-side. No recording/media/URL/access-log/record of one org is visible or actionable by another (FR-025/SC-012). The admin read uses `@OrgScoped` + `TenantPrismaService`; public surfaces use the org-claim-scoped in-handler token pattern (the 004 split). |
| **VIII — Privacy & consent first-class** | PASS (seam) | Recording **MUST NOT start until the consent gate is satisfied** (FR-006); the recording-consent prompt is surfaced and the gate outcome is recorded (FR-007/FR-008). This feature **authors/stores no consent records** — the durable, versioned, per-participant consent records + enforcement + decline policy are **012**, consumed via `ConsentGatePort` with the safe default *notice-shown/allowed* (so recording is exercisable now); 012 **hardens** it later without reshaping this feature. Recorded as a deferred dependency. |
| **IX — Data minimization & retention** | PASS | Every recording is governed by an org-configurable retention policy (value via the `RecordingRetentionPolicyPort` seam, 014) with a **safe per-vertical default** (shorter for therapy, longer for education) so none is retained indefinitely (FR-019). Media is deleted on schedule when retention elapses (FR-020); **legal hold suppresses** deletion until lifted (FR-021). The record/`contentHash`/custody **survive media deletion** (FR-022). The DB stores metadata + references only — never a copy of the media. |
| **X — Server-authoritative scheduling** | PASS | Retention deletion is **server-authoritative and idempotent** (Article X): a `@nestjs/schedule` sweeper claims due recordings (`FINALIZED` AND `retentionDueAt <= now` AND NOT `legalHold`) with `FOR UPDATE SKIP LOCKED` in bounded batches and deletes each via a SHARED guarded primitive → exactly-once; a re-run/overlapping/missed tick never double-deletes, errors, or resurrects media, and a missed tick recovers on the next run (FR-020/SC-007). Mirrors 006's `ChatRetentionSweeper`. Clients never own retention truth. The recording resolve-on-disconnect/session-end is server-side via the existing 004 reconcile path (no phantom indicator). |
| **XI — Contract-first API** | PASS | All recording control + access + library endpoints are NestJS controllers with `@nestjs/swagger` → OpenAPI 3.1; `@repo/api-client` is regenerated and committed; frontends consume the generated client only. The one new socket event (`recordingState`) is documented in [contracts/recording-realtime.md](./contracts/recording-realtime.md) (socket.io is outside the OpenAPI HTTP contract by nature — the doc is the contract, the 003–007 convention). |
| **XII — Idempotency & safe retries** | PASS | Start/stop are guarded compare-and-set returning a typed `409` on an incompatible transition (start when already recording the same session segment; stop a non-active recording) — never silently coerced; a duplicate stop is an idempotent no-op. Access-URL issuance is idempotent-safe (a fresh request mints a fresh short-lived grant; re-authorized + re-logged). Retention deletion is exactly-once (above). Concurrent co-host start/stop resolves deterministically (a single active recording per session segment; the guarded `activeRecordingId` pointer on `MediaSession` — see data-model). |
| **XIII — Observability** | PASS | Every recording request carries the `x-correlation-id` (existing middleware) and that id is stamped on the emitted audit event, the `RecordingLifecycleEvent`/`RecordingAccessEvent` row, and the broadcast indicator delta; logs are structured Pino with mandatory PII/secret redaction (the signed URL, the storage credentials, and the token are redacted; `console.log` is not used). |
| **XIV — Tamper-evident audit log** | PASS (recorded exception inherited) | Every trust-relevant recording action — start, stop (+ reason), consent-gate decision, access-URL issuance, access use (view\|download), retention deletion, legal-hold suppression, integrity mismatch, and **denied** unauthorized record/access — is emitted through the existing `AuditRecorder` port (the recorded Article XIV exception from 001; Postgres-backed until 009's hash-chained backbone lands; no event lost) under a new `RECORDING_ACTIONS` catalog. The `contentHash` is carried on the finalize event. The append-only `RecordingLifecycleEvent` / `RecordingAccessEvent` rows carry the data 013 needs to place each action on the session timeline and **cannot be edited/deleted through the application** (append-only by service convention now, DB-hardened by 009). |
| **XV — Tests are mandatory** | PASS | Recording is named in Article XV as a highest-coverage critical path. Negative + critical tests: unauthorized start/stop blocked + recorded; client-side bypass refused at the control plane; consent-gate not-satisfied blocks start (no capture) + recorded; indicator shown for all incl. a mid-recording joiner + cleared on stop; **access default-deny** + signed/expiring/scope/cross-org negative + bypass; issuance + use logged; `contentHash` computed + **tamper detected** on re-hash mismatch; append-only refusal; retention **idempotent** delete + missed-tick recovery + safe default; **legal-hold** suppress + lift; record survives media deletion; resilience (host-disconnect / egress-failure → failed/incomplete, never silent success); tenant isolation across every surface; niche-default seam. Listed in [quickstart.md](./quickstart.md) and Phase 1. |
| **XVI — Reproducible migrations & builds** | PASS | One additive Prisma migration (`pnpm --filter @repo/database migrate:dev -- --name recording`). **Ordering constraint:** `Recording` has a FK to `MediaSession` (feature 004) and the lifecycle/access rows use the `AuditActorType` enum (feature 001), so this migration's timestamp prefix MUST sort **after** 004's `20260611150602_media_session` *and* after the latest existing migration `20260612010000_breakouts` so a clean `prisma migrate deploy` applies them in dependency order (file it as `20260612020000_recording` or later — verify with a fresh-DB `migrate deploy` of all migrations). No non-declarative SQL is required for 008 (the append-only enforcement on the recording/audit rows is 009's trigger work; `RecordingLifecycleEvent`/`RecordingAccessEvent`/`Recording` metadata are append-only/immutable by service convention now — no update/delete code path mutates a finalized record's integrity fields). The future trigger block is noted for 009 in `migrations-extra/append_only.sql`. |
| **XVII — Type safety & boundary validation** | PASS | Strict TS, no `any`. Every external boundary validated: class-validator DTOs (global ValidationPipe whitelist+forbidNonWhitelisted) for HTTP; explicit in-handler verification of the signed access-URL token (`jose`, claims checked: recording id, capability, org, expiry — the 002/004 token pattern); the SFU egress result and the object-store result validated at the port boundary before use; `@ApiProperty({ type })` is explicit (tsx/esbuild emit no decorator metadata — repo gotcha). |
| **XVIII — Quality gates** | PASS | `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build` must be green; contract regen (`@repo/api-client generate`) is part of the change. `$env:DATABASE_URL` points at the dev DB for DB-hitting tests. |
| **XIX — Generated clients only** | PASS | web/admin call `@repo/api-client` exclusively for recording control + access + library endpoints; no bespoke fetch layer. The signed media-download URL is a direct browser GET to the API's media-serving endpoint (a capability URL, like a presigned object-store URL) — it is not an API-typed call and needs no client; this is the explicit design (signed expiring URLs). |
| **XX — Frontend testing & contract-driven mocks** | PASS | The recording indicator, host record toggle + consent-prompt flow, and the admin recording-library + access-log views have Vitest + RTL tests; HTTP is mocked via MSW generated from OpenAPI (single layer); the socket `recordingState` push is mocked at the session-socket hook boundary; frontend work can start against MSW before endpoints are wired. The indicator's accessibility (non-color cue + assistive announcement) and i18n are asserted. |

**Cross-cutting**: Accessibility (WCAG 2.2 AA) — the record toggle is
keyboard-operable; the "recording is active" indication carries a **non-color cue**
(icon + text, not color alone) and is **announced to assistive technology** on
start/stop; the consent prompt and access/playback surfaces meet AA
(FR-028/SC-014). i18n — all participant-facing recording strings (indicator label,
consent prompt, access messages) are en+hi keys (FR-027). Default-deny — every
ambiguous record/access permission resolves to denial plus an audit event.

**No Complexity Tracking entries** — the design introduces no NEW constitution
deviation. The egress capability is layered on the existing 004 `MediaServerPort`
(not a new media auth scheme); the signed access URL reuses the existing
`TokenService`/`jose` key (not new crypto); the object store is behind a port with a
local filesystem default (no live cloud); the audit-store-via-port reuse is the
already-recorded Article XIV exception inherited from 001.

## Deferred dependencies (build-order seams)

This feature is number 008; capabilities owned by higher-numbered features are
consumed via ports with safe defaults and recorded here. The strict numeric build
order (001→019) is respected: nothing a later feature owns is built here. Where this
feature **owns** a capability earlier features stubbed, the stub is replaced (below).

**Consumed seams — depend on a port / the existing interface; safe default; no live build tonight:**

- **004 media control plane (inbound, REAL — already built):** this feature **reuses**
  004. It imports `MediaModule` and injects the exported `SESSION_REALTIME_PORT`
  (adds ONE push method `recordingState` to broadcast the indicator over the SAME
  `/session` gateway — the seam 004 **reserved** with `MediaSession.recordingActive`)
  and the exported `MEDIA_SERVER_PORT` (extends the `MediaServerPort` interface with
  an **egress** sub-capability `startEgress` / `stopEgress` — the default
  `LocalLiveKitAdapter` gains a non-connecting implementation that returns a
  deterministic storage handle/duration). 004 is authoritative for "who is in the
  room"; this feature adds "is the room being recorded / where is the recording".
  The `recordingActive` boolean 004 reserved on `MediaSession` is now **driven** by
  this feature (the stub→real replacement; see Owned, below).
- **012 consent via `ConsentGatePort`:** whether recording may start depends on the
  consent gate (012). Default `AllowAfterNoticeConsentGateAdapter` returns the safe
  **notice-shown / allowed** verdict (so recording is exercisable and the
  indicator + consent-prompt flow exist now). This feature **surfaces the consent
  notice** and **consults + records the gate outcome** at every start, and **honors
  the gate's verdict** (proceed / block / hold / exclude) when 012 supplies one — it
  never decides decline policy itself. When 012 lands it REPLACES the binding to
  enforce real per-participant consent without reshaping this feature (FR-006/FR-007/
  FR-008). Documented, hardened later.
- **014 retention value + legal hold via `RecordingRetentionPolicyPort`:** the org's
  configurable recording-retention window and the per-recording legal-hold flag are
  owned by 014 (admin console). Default `DefaultRecordingRetentionPolicyAdapter`
  returns the safe **meeting-end + per-vertical default** window (env-driven; shorter
  for therapy, longer for education) and **no legal hold** — mirroring 006's
  `DefaultRetentionPolicyAdapter` shape exactly (same `retainUntil`/`legalHold`
  contract + the pure `computeRetentionDueAt` / `isRetentionDue` helpers). This
  feature owns the **enforcement** (the server-side, idempotent, due-time-bucketed
  delete sweep, Article X) and **honors** the hold; it does not build the admin UI
  that sets the value or places the hold. When 014 lands it REPLACES the binding
  without changing the interface (FR-019/FR-021).
- **011 niche defaults via `RecordingTemplatePolicyPort`:** the per-vertical
  record-by-default setting, default playback audience, retention default, and
  recording-consent notice content are supplied by the meeting's template. Default
  `DefaultRecordingTemplatePolicyAdapter` returns the safe defaults (record OFF unless
  the template says so — even then the indicator + consent flow still surface;
  audience = host + admins; per-vertical retention default; a generic consent-notice
  key) — mirroring 005's `HostOnlySharePolicyAdapter` / 006's `DefaultChatPolicyAdapter`
  shape. When 011 lands it REPLACES the binding without reshaping the model
  (FR-027/SC-015).
- **009 audit backbone:** emit via the existing `AuditRecorder` (Postgres-backed
  recording interface, the recorded Article XIV exception from 001). When 009 lands,
  the same `recording.*` events flow through the hash-chained store unchanged. The
  new actions are added to the shared `RECORDING_ACTIONS` catalog and the recorder's
  runtime allowlist (`KNOWN_ACTIONS`). 009 also adds the BEFORE UPDATE/DELETE triggers
  that DB-harden the append-only `Recording` integrity fields / `RecordingLifecycleEvent`
  / `RecordingAccessEvent` (noted in `migrations-extra/append_only.sql`).
- **013 session timeline (outbound seam):** `RecordingLifecycleEvent` rows carry actor,
  target, action, before/after, `contentHash` where applicable, timestamp, and
  correlation id — the exact data 013 needs to place recording start/stop (and each
  access/deletion) within the chronological session timeline. This feature does not
  build the timeline view; it provides the data.
- **007 breakout scoping (future):** at MVP recording captures the **main room** (004)
  as the media service composes it (including a screen-share track per the egress
  config, 005). Per-breakout recording (007) is governed by 007 when it applies — this
  feature assumes no cross-breakout capture and reshapes nothing for it.

**Owned capability this feature provides (replaces earlier-feature stubs):**

- **`MediaSession.recordingActive` (reserved by 004) is now DRIVEN here.** Feature 004
  added the column as a RESERVED seam ("`recordingActive Boolean @default(false)` —
  RESERVED seam for feature 008's recording indicator (not driven here)") and feature
  005's `ShareRecordingPort` + feature 007's `RecordingInheritancePort` read a safe
  `recordingActive:false` default. This feature **becomes the authority** for that
  flag: it sets it true on start / false on stop and broadcasts the indicator. The
  plan REPLACES the 005/007 safe-default recording seams with the REAL read: the
  `RecordingInheritancePort` (007) and `ShareRecordingPort` (005) adapters can now be
  bound (in a follow-up wiring) to read the live `Recording`/`recordingActive` state
  for this room, and a test proves 005/007 observe the real recording posture. (The
  consent half of 005's `ShareRecordingPort` and 007's `ConsentInheritancePort`
  remains 012's — this feature owns recording, not consent.) This is the
  004→008 stub→real replacement, analogous to 004 replacing 003's `droppedAt` stub.
- 008 is the first feature to own recording, access URLs, the recording `contentHash`,
  and recording retention/legal-hold enforcement. The audit hash-chain that protects
  the `contentHash` is still 009's; this feature provides the hash the chain protects.

## Project Structure

### Documentation (this feature)

```text
specs/008-recording/
├── plan.md              # This file
├── research.md          # Phase 0 — decisions + rationale + alternatives (clarify-focus items + integration patterns)
├── data-model.md        # Phase 1 — Prisma additions: models, enums, relations, indexes, scoping, state machines
├── quickstart.md        # Phase 1 — how to exercise the feature + verify locally (test matrix)
├── contracts/           # Phase 1 — endpoint + realtime-event contracts
│   ├── README.md
│   ├── recording-session.md   # host start/stop, participant recording-state read (/session)
│   ├── recording-access.md    # access-URL issue, the signed media-serving endpoint, admin library + access-log read (/recordings)
│   ├── recording-realtime.md  # /session socket.io recordingState push event added for the indicator (push-only)
│   └── errors.md              # typed error codes incl. 403/409 semantics
├── checklists/
│   └── requirements.md  # (existing) spec quality checklist
├── spec.md              # Input
└── tasks.md             # Phase 2 — created by /speckit-tasks (NOT here)
```

### Source Code (repository root) — matches the existing scaffold

```text
apps/api/src/
├── recording/                              # NEW module — a 004 SIBLING (like chat/ and breakout/)
│   ├── recording.module.ts                 # NEW — imports MediaModule (realtime + media-server ports), AuthModule, RbacModule, AuditModule; registers controllers + services + ports + the retention sweeper
│   ├── recording.controller.ts             # NEW — PUBLIC token-verified: host start/stop recording, participant recording-state read (/session/:meetingId/recording*)
│   ├── recording-access.controller.ts      # NEW — PUBLIC token-verified: issue a signed access URL + the signed media-serving GET the URL points at (/recordings/...)
│   ├── recording-admin.controller.ts       # NEW — @OrgScoped staff: recording library + per-recording access-log read (/orgs/:orgId/recordings*)
│   ├── recording.service.ts                # NEW — start/stop (guarded CAS + active-recording pointer), egress orchestration, finalize + contentHash, indicator broadcast, audit
│   ├── recording-access.service.ts         # NEW — default-deny access authorization, signed-URL issuance, media serve (re-verify + stream), issuance/use logging
│   ├── recording-integrity.service.ts      # NEW — re-hash stored media + compare to contentHash; flag + record a mismatch (V1)
│   ├── recording-retention.sweeper.ts      # NEW — @Cron server-authoritative idempotent delete sweep honoring legal hold (mirrors chat-retention.sweeper.ts) (V1)
│   ├── recording.mappers.ts                # NEW — the single DTO projection point for recording / access-event / library views
│   ├── media-server-egress.port.ts         # NEW — extends MediaServerPort use: EgressPort (startEgress/stopEgress) + the non-connecting LocalLiveKit egress default
│   ├── object-storage.port.ts              # NEW — ObjectStoragePort + FilesystemObjectStorageAdapter (encrypt-at-rest local default; S3 adapter is the prod binding, not built)
│   ├── consent-gate.port.ts                # NEW — ConsentGatePort + AllowAfterNoticeConsentGateAdapter (012 seam, safe default notice-shown/allowed)
│   ├── recording-retention-policy.port.ts  # NEW — RecordingRetentionPolicyPort + DefaultRecordingRetentionPolicyAdapter + pure computeRecordingRetentionDueAt/isRecordingRetentionDue (014 seam; mirrors chat retention-policy.port.ts)
│   ├── recording-template-policy.port.ts   # NEW — RecordingTemplatePolicyPort + DefaultRecordingTemplatePolicyAdapter (011 seam: record-by-default / audience / retention default / consent-notice key)
│   └── dto/
│       └── recording.dto.ts                # NEW — start/stop, recording-state, access-issue, library, access-log DTOs (+ wire enums)
├── media/
│   ├── media-server.port.ts                # EXTEND — add the egress sub-capability to MediaServerPort (startEgress/stopEgress) + the non-connecting default impl
│   └── session-realtime.port.ts            # EXTEND — add recordingState(meetingId, delta) push method (+ no-op + gateway emitter)
│   └── session-realtime.noop.ts            # EXTEND — no-op recordingState
│   └── media.gateway.ts                    # EXTEND — emit recordingState to the room
│   └── dto/session-events.dto.ts           # EXTEND — RecordingStateDelta payload shape
├── audit/
│   └── recording-events.ts                 # NEW — typed recording audit-event constructors (mirror chat-events.ts / media-events.ts)
│   └── audit-recorder.service.ts           # EXTEND — widen KNOWN_ACTIONS with RECORDING_ACTIONS
├── common/error-codes.ts                   # EXTEND — add recording error codes (RECORDING_NOT_PERMITTED, etc.)
└── config/env.ts                           # EXTEND — RECORDING_RETENTION_DEFAULT_DAYS (+ per-vertical map), RECORDING_ACCESS_URL_TTL_SEC, RECORDING_RETENTION_SWEEP_ENABLED, RECORDING_STORAGE_DIR, RECORDING_ENC_KEY

apps/api/test/                              # NEW black-box specs (see quickstart.md for the matrix)
├── us1-recording-lifecycle.spec.ts             ├── us5-recording-retention.spec.ts
├── us2-recording-consent-gate.spec.ts          ├── us5-recording-legal-hold.spec.ts
├── us3-recording-access.spec.ts                ├── us6-recording-library.spec.ts
├── us4-recording-integrity.spec.ts             ├── us7-recording-authz.spec.ts
├── recording-tenant-isolation.spec.ts          ├── recording-template-seam.spec.ts
└── recording-resilience.spec.ts                └── recording-access-bypass.spec.ts

packages/database/prisma/
└── schema.prisma                           # EXTEND — additive: Recording, RecordingAccessGrant, RecordingAccessEvent, RecordingLifecycleEvent + 5 enums; back-relations on Organization/MediaSession
packages/database/prisma/migrations/
└── 20260612020000_recording/migration.sql  # NEW — additive migration (sorts AFTER 20260612010000_breakouts)

packages/database/src/
├── tenant.ts                               # EXTEND — add Recording, RecordingAccessGrant, RecordingAccessEvent, RecordingLifecycleEvent to TENANT_OWNED_MODELS
└── index.ts                                # EXTEND — re-export the new models + enums

packages/shared/src/
├── audit.ts                                # EXTEND — add RECORDING_ACTIONS catalog + union member
└── index.ts                                # EXTEND — re-export RECORDING_ACTIONS / RecordingAction

packages/api-client/src/schema.ts           # REGENERATE + commit (openapi-typescript)

apps/web/src/
├── pages/session/
│   ├── room.tsx                            # EXTEND — host record toggle + consent-prompt flow; persistent recording indicator for ALL (non-color cue + a11y announce)
│   ├── recording-indicator.tsx             # NEW — the always-visible indicator (icon+text, aria-live)
│   └── recording.test.tsx                  # NEW — RTL + MSW: indicator for all incl. late joiner, consent prompt, a11y, i18n
├── hooks/
│   ├── use-recording.ts                    # NEW — TanStack Query: start/stop, recording-state (control endpoints)
│   └── use-session-socket.ts               # EXTEND — handle the new recordingState push → cache invalidation / indicator state
└── locales/{en,hi}.ts                      # EXTEND — session.recording.* i18n keys (indicator, consent prompt, access messages; niche-aware via template seam later)

apps/admin/src/
└── pages/recordings/                       # NEW — recording library + per-recording access-log + role-gated playback/download (signed URL); auditor read-only
    ├── index.tsx                           # NEW
    └── recordings.test.tsx                 # NEW — RTL + MSW: library, access log, tenant isolation, auditor read-only
```

**Structure Decision**: Web application in the existing pnpm monorepo. Recording is a
**new `apps/api/src/recording/` module**, a **sibling** of the 004 `MediaModule` —
exactly the relationship `apps/api/src/chat/` (006) and `apps/api/src/breakout/`
(007) have to `media/`. It imports `MediaModule` to reuse the exported
`SESSION_REALTIME_PORT` (the indicator broadcasts over the SAME `/session` gateway —
one new push method, no second gateway) and the exported `MEDIA_SERVER_PORT` (the
egress sub-capability is added to the SAME LiveKit seam — no second SFU adapter); it
imports `AuditModule`/`AuthModule`/`RbacModule` for the recorder port, the
`TokenService`, and the `@OrgScoped` + `TenantPrismaService` admin read. The
two-tier control surface mirrors 006: public participant/host surfaces are
`@Public()` with the 002 `guest_session` / `meeting_host` token verified
**in-handler** (the 004 pattern), and the admin recording-library/access-log read is
`@OrgScoped` + `@RequirePermission`. The frontend mirrors the 004 session room: the
recording **indicator + control** state over TanStack Query + `@repo/api-client`,
real-time via the existing session socket hook that invalidates the cache, and the
signed **media download** is a direct browser GET to a capability URL (a presigned-
style URL, not an API-typed call). The admin recording library is a new
`apps/admin/src/pages/recordings/` page alongside the existing `sessions`/`audit`
pages.

## Phase 0 — Outline & Research

See [research.md](./research.md). Resolves every clarify-focus item (C1 consent model:
per-participant vs notice-only + decline behavior, coordinate with 012; C2 storage:
in-region cloud vs local + encryption at rest/in transit + key custody; C3 what
"tamper-resistant metadata" must prove — file hash, chain-of-custody — and where it
lives, audit log 009; C4 retention defaults per vertical + legal-hold override) plus
the feature-specific standing-decision questions (the 004 egress + indicator-channel
boundary; the sibling-module decision; the signed-URL mechanism reusing the existing
token key; audit-vs-telemetry for access — access is ALWAYS audited; the 005/007
recording-seam stub→real replacement) and the integration patterns (the egress
sub-capability on the media seam; the object-storage port + filesystem fallback +
encrypt-at-rest; the `contentHash` compute + verify routine; the one-active-recording
guarded pointer; the retention sweep mirroring 006; the resolve-on-disconnect path).

**Output**: research.md with all decisions, rationale, and alternatives recorded.

## Phase 1 — Design & Contracts

- **data-model.md** — `Recording` (FK to `MediaSession`, status machine
  pending→active→finalized|failed|deleted-by-retention, who/when, storage ref,
  `contentHash`, retention/legal-hold/deletion fields), `RecordingAccessGrant`
  (signed expiring role-scoped capability), `RecordingAccessEvent` (append-only:
  issuance + use), `RecordingLifecycleEvent` (append-only timeline/custody record);
  enums `RecordingStatus`, `RecordingStopReason`, `RecordingAccessCapability`,
  `RecordingAccessEventType`, `RecordingLifecycleEventType`; fields, relations,
  indexes, tenant scoping; the recording state machine + the access state machine;
  the one-active-recording guarded pointer (`MediaSession.activeRecordingId` — added
  additively, or held on `ScreenShareState`-style state — see data-model for the
  chosen shape); the additive `TENANT_OWNED_MODELS` entries; the transcript-
  extensibility note (FR-029); the retention due-time + legal-hold predicate (reusing
  the 006 pure-function shape).
- **contracts/** — recording control endpoints (host start/stop, participant
  recording-state read), the access surface (issue a signed URL, the signed
  media-serving GET, the admin library + access-log read) with method/path/DTO shapes
  and typed error codes including **403** (default-deny: not permitted to record /
  not permitted to access / auditor write) and **409** (invalid transition: already
  recording / not active / deleted-by-retention) semantics; the one new `/session`
  push event (`recordingState`, push-only).
- **quickstart.md** — env setup, migration, contract regen, gate commands, and the
  test matrix (including the negative/critical paths — unauthorized start/stop,
  access-bypass, consent-gate-blocked, tamper-detect, idempotent retention,
  legal-hold, record-survives-media-deletion, resilience, tenant isolation) to
  exercise the feature locally without a live SFU or live cloud storage.
- **Agent context** — refresh the managed Spec Kit block in `CLAUDE.md` to point at
  this plan.

**Output**: data-model.md, contracts/*, quickstart.md, updated agent context.

## Phase 2 — Task planning approach

`/speckit-tasks` will derive a dependency-ordered `tasks.md`. Per the feature's tasks
note — **MVP = record/stop + indicator + role-gated access + start/stop logging;
consent capture + full access audit + retention automation = V1; transcript/search/
clip = V2 (not built); mark consent-gate and tamper-metadata as critical-path** — the
ordering is: shared/audit/error-code catalog extensions (`RECORDING_ACTIONS`, error
codes) → Prisma migration (`Recording`/`RecordingAccessGrant`/`RecordingAccessEvent`/
`RecordingLifecycleEvent` + enums + the active-recording pointer) + `TENANT_OWNED_MODELS`
+ client regen → extend `MediaServerPort` with the egress sub-capability + the
`ObjectStoragePort` filesystem-fallback (encrypt-at-rest) → control-plane start/stop
(guarded CAS + one-active-recording) + egress orchestration + finalize + `contentHash`
+ indicator broadcast + audit (**MVP, critical-path, with negative tests**) → extend
the `/session` gateway + `SessionRealtimePort` with `recordingState` → consent-gate
port + prompt + gate-outcome record (**MVP, critical-path**) → access authorization
(default-deny) + signed-URL issuance + media serve (re-verify + stream) +
issuance/use logging (**MVP, critical-path, with access-bypass + expiry + scope +
cross-org negative tests**) → integrity verify + tamper-detect (**V1, critical-path**)
→ retention policy port + the idempotent retention sweeper honoring legal hold
(**V1, with idempotency + missed-tick + legal-hold + record-survives tests**) →
template-policy port (niche defaults) with safe default → admin recording-library +
access-log read (`@OrgScoped`, auditor read-only) → resilience (resolve on
disconnect/session-end via the 004 reconcile path; egress-failure → failed/incomplete)
→ frontend: recording indicator (non-color cue + a11y), host record toggle +
consent-prompt flow, `use-recording` control hooks, admin recording library → wire
the 005/007 recording seams to the REAL recording state + a test → contract regen +
gates. **Mark control-plane record/stop authorization, the consent gate, the
access default-deny + signed-URL, the `contentHash`/tamper-evidence, and the
idempotent retention + legal hold as critical-path with negative tests.**

## Progress Tracking

- [x] Phase 0 — research.md generated (all clarify-focus items resolved)
- [x] Phase 1 — data-model.md, contracts/, quickstart.md generated
- [x] Phase 1 — agent context (CLAUDE.md SpecKit block) updated
- [x] Constitution Check — PASS pre-design and re-checked post-design (no new exceptions; inherited 001 Article XIV audit-store exception recorded)
- [x] Phase 2 — tasks.md (created by /speckit-tasks)
- [x] Implementation — backend (RecordingModule), web (indicator + record toggle + consent prompt), admin (recording library + access-log + verify); contract regenerated; gates green

## Deferred-dependency closure (T077)

Confirmed in place and recorded — consumed seams (safe defaults, no live build):

- **012 consent** via `ConsentGatePort` — bound to `AllowAfterNoticeConsentGateAdapter`
  (safe default *notice-shown/allowed*). The start path consults + records the gate
  outcome at every start and honors the verdict (proceed/block/hold) verbatim; the
  notice + the prompt exist now. 012 later REPLACES the binding to enforce real
  per-participant consent without reshaping this feature.
- **014 retention value + legal hold** via `RecordingRetentionPolicyPort` — bound to
  `DefaultRecordingRetentionPolicyAdapter` (safe per-vertical default window +
  `legalHold:false`). This feature owns the **enforcement** (the server-authoritative,
  idempotent, due-time-bucketed delete sweep honoring the hold); 014 owns the value +
  hold administration. The pure `computeRecordingRetentionDueAt`/`isRecordingRetentionDue`
  predicates encode the rule.
- **011 niche defaults** via `RecordingTemplatePolicyPort` — bound to
  `DefaultRecordingTemplatePolicyAdapter` (record OFF, audience host+admins, generic
  consent-notice key); the snapshot config is stored on each `Recording` for audit.
- **009 audit backbone** — every `recording.*` action emits through the existing
  `AuditRecorder` (the recorded Article XIV exception from 001); `RECORDING_ACTIONS`
  is added to the recorder's runtime `KNOWN_ACTIONS` allowlist (T015). The append-only
  `Recording` integrity fields / `RecordingLifecycleEvent` / `RecordingAccessEvent`
  rows are append-only by service convention now; 009's BEFORE UPDATE/DELETE triggers
  DB-harden them later (the forward marker is noted in `migrations-extra/append_only.sql`).
- **013 session timeline** — the `RecordingLifecycleEvent`/`RecordingAccessEvent` rows
  carry actor/target/action/before-after/`contentHash`/timestamp/correlation; no
  timeline view is built here (data only).
- **004 egress + indicator channel** — reused, no live server: the `MediaServerPort` is
  extended with a non-connecting `startEgress`/`stopEgress`; the `recordingState` push
  rides the existing `/session` gateway.

**Owned capability this feature provides (replaces earlier-feature stubs):**

- `MediaSession.recordingActive` (reserved by 004) is now **driven** here (start/stop
  transaction). The 005 `ShareRecordingPort` and the 007 `RecordingInheritancePort`
  recording half are **re-bound** to the REAL live recording state via
  `RecordingStateReader` (the `LiveRecordingShareAdapter`/`LiveRecordingInheritanceAdapter`,
  T062), proven by `recording-owned-seam.spec.ts` (T061). The **consent** half of those
  seams remains 012's. The migration sorts after `20260612010000_breakouts`
  (`20260612020000_recording`, verified by a fresh-DB `migrate deploy`, T005).
