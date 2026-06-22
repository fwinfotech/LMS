# Phase 0 Research: Tele-Law Privilege & Evidence (030)

Every design decision actually taken in the shipped feature, with the rationale and the
alternative rejected. Drawn from [plan.md](./plan.md) and the merged code under
[`apps/api/src/privilege`](../../apps/api/src/privilege). No `NEEDS CLARIFICATION` remains.

Conventions discovered in the scaffold and reused (so we do not rediscover them):

- **The 004/008 public-path split.** Recording/media control surfaces are `@Public()`
  controllers that verify the 002 `meeting_host` / `guest_session` token **in-handler** via
  `RecordingService.resolvePrincipal` and scope every query by the token's `org` claim using
  the **RAW `PrismaClient`** (`@Inject(PRISMA)`) — never `TenantPrismaService` (which needs a
  request-scoped member context). 030 follows this exactly for the host privilege/seal surface.
- **Cross-module seams are PORTS or REGISTRIES with a safe default.** The 020 erasure-registry
  / 028 host-role-broker precedent: the consuming module provides + exports a registry with a
  non-weakening default; the owning module self-registers the real implementation at
  `onModuleInit`, breaking the dependency cycle.
- **Audit emission.** Typed `*-events.ts` constructors + a `*_ACTIONS` registry in
  `@repo/shared/src/audit.ts`; `AuditRecorder.KNOWN_ACTIONS` must spread the new registry or
  every emit throws "Unknown audit action". The live 009 hash-chained store is the one audit
  backbone.
- **Server-authoritative firing.** `@Cron` sweepers are gated by an env flag and disabled
  under `NODE_ENV=test`; every sweeper is covered by DIRECT invocation in its spec (Article X).

---

## R1 — A NEW sibling module, NOT an extension of RecordingModule / MediaModule

**Decision.** Ship a NEW `PrivilegeModule`
([`privilege.module.ts`](../../apps/api/src/privilege/privilege.module.ts)) as an 008
`RecordingModule` **sibling** (the chat / breakout / recording precedent). It
`imports: [AuthModule, AuditModule, MediaModule, RecordingModule]` (one-way) and reuses —
never redefines — `RecordingService.resolvePrincipal` / `requireLiveSession` /
`requireAdmitted` / `findSession`, the `AuditRecorder`, the `TokenService`, and the
`SESSION_REALTIME_PORT` indicator.

**Rationale.** Privilege/seal is a self-contained trust capability with its own controllers,
DTOs, services, custody tables, audit catalog, and sweeper. Bolting it into RecordingModule or
MediaModule would bloat those modules and entangle unrelated lifecycles; a sibling keeps the
recording finalize/serve code untouched while reusing its public token-resolution helpers.

**Alternative rejected.** Extending `RecordingModule` (or `MediaModule`) with privilege
methods — rejected: it couples privilege marking to the recording lifecycle, makes the cycle
unavoidable (see R2), and grows a module that already owns capture/retention/serve.

---

## R2 — The cycle break: `RecordingPrivilegeRegistry` with a non-weakening default

**Decision.** `RecordingModule` provides + exports an empty
[`RecordingPrivilegeRegistry`](../../apps/api/src/recording/recording-privilege.registry.ts)
whose **default deriver yields NO privileged spans** (→ the recording's FULL captured span is
served). `PrivilegeModule` imports `RecordingModule` (ONE-WAY) and, at `onModuleInit`,
self-registers the real
[`PrivilegeManifestDeriverImpl`](../../apps/api/src/privilege/privilege-manifest.deriver.ts)
into the registry. The recording serve path consults the **registry interface**, never the
`PrivilegeModule` type — so `RecordingModule` never imports `PrivilegeModule` (acyclic).

**Rationale.** The 020 erasure-registry precedent. The default is **safe and non-weakening**:
when the privilege feature is absent there is nothing privileged to exclude, so serving the
full captured span is correct — the absence of the feature never relaxes a real exclusion.
When PrivilegeModule registers the real deriver, the manifest excludes the privileged spans
(US2 invariant). Proven by
[`privilege-owned-seam.spec.ts`](../../apps/api/test/privilege-owned-seam.spec.ts).

**Alternative rejected.** A `forwardRef` two-way module import or injecting `PrivilegeService`
directly into the recording serve path — rejected: it reintroduces the cycle and couples the
recording module to privilege internals. The registry interface is the clean seam.

---

## R3 — The control-plane vs media-effect split; `PRIVILEGE_REDACTION_PORT` + mock

**Decision.** Split the feature into a CONTROL PLANE (built now, gate-green) and a deferred
MEDIA EFFECT (mock + flagged follow-up):

- **Control plane:** host open/close of privilege intervals; the server-derived recording
  manifest (captured span MINUS privileged spans); the sealed-session default-deny + audited
  access gate; the append-only custody; the resolve sweeper.
- **Media effect:** byte-level removal of the excluded span from the egress output, behind
  [`PRIVILEGE_REDACTION_PORT`](../../apps/api/src/privilege/privilege-redaction.port.ts) bound
  to a deterministic, network-free `MockPrivilegeRedactionAdapter` (returns `{ applied: true }`).

**Rationale.** Actual byte removal is media-dependent (a live SFU egress cut) and is a flagged
follow-up (F1). The **invariant does not depend on the port**: the served `RecordingManifest`
EXCLUDES the privileged span REGARDLESS of the redaction outcome — what bytes are served is
decided by the manifest, not by this port. The port only records whether the deferred byte-cut
succeeded so the custody trail is honest (`REDACTION_APPLIED` / `REDACTION_FAILED` — **never a
silent success**; a thrown port error is caught and recorded as `redaction_port_error`).

**Alternative rejected.** Blocking the feature on a live egress cut — rejected: it would make
US2 (the core invariant) undeliverable tonight even though the manifest-level exclusion fully
satisfies it. Live cut rebinds the same port with no interface change (F1).

---

## R4 — The pure interval-subtraction deriver (the US2 invariant)

**Decision.** The manifest math lives in a PURE function,
[`deriveManifestSegments(captured, privileged, now)`](../../apps/api/src/privilege/recording-manifest.service.ts)
(no DB, no Nest deps), wrapped by `RecordingManifestService.build`. It clamps the captured
window, normalizes the privileged spans (drop-outside / clamp / sort / **merge overlapping AND
adjacent**), and returns the captured window MINUS the disjoint exclusions as the discoverable
segments + `hasPrivilegedExclusion`.

**Rationale.** Pure interval arithmetic is unit-testable directly (no harness) and the single
place the invariant is enforced. Two boundary rules are explicit: an **OPEN** span (`endedAt =
null`) excludes **fail-closed** to the captured end (never leaks trailing bytes); a span
extending past the captured end is **clamped** (a privileged interval cannot widen the served
manifest). A degenerate/inverted captured window yields no discoverable bytes.

**Alternative rejected.** Computing the manifest inline in the read service against the DB —
rejected: it tangles IO with arithmetic and makes the invariant hard to unit-test in isolation.

---

## R5 — Request-scope + public-route discipline (RAW Prisma, token-in-handler)

**Decision.** The host control surface
([`PrivilegeController`](../../apps/api/src/privilege/privilege.controller.ts)) is `@Public()`;
the 002 session token arrives **in the body** for writes (`sessionToken`) and as a `Bearer`
for the state GET, and is verified in-handler by `RecordingService.resolvePrincipal`. Every
query uses the RAW `PrismaClient` scoped by `principal.organizationId`. The served-manifest
read ([`PrivilegeManifestController`](../../apps/api/src/privilege/privilege-manifest.controller.ts))
is also `@Public()` and resolves a **dual token** (a host/guest session token OR an org member
access token) via the 008 `resolveCaller` pattern in
[`privilege-manifest-read.service.ts`](../../apps/api/src/privilege/privilege-manifest-read.service.ts).

**Rationale.** Participants in a live room hold a session token, not an org member session;
`TenantPrismaService` needs a request-scoped member context that does not exist on these
surfaces (the 004/008/branding-public precedent). The manifest read accepts a member access
token additionally so an org ADMIN/OWNER (and the seal gate) can be honored.

**Alternative rejected.** `@OrgScoped` + `TenantPrismaService` on the public surface —
rejected: there is no member request context for a guest/host token; it would force a parallel
authz path. (No new RBAC permission is introduced — see R7.)

---

## R6 — Default-deny posture, server-side re-checked, with a durable denial record

**Decision.** Two default-deny gates, each re-checked server-side and recorded **before** the
403 is observable:

- **Mark authorization** (`PrivilegeService.requireHostOrDeny`): a non-host mark attempt emits
  `privilege.mark_denied` (awaited) then throws `403 PRIVILEGE_NOT_PERMITTED`. No interval is
  created by a denied attempt. The right to mark privilege is NOT UI-only.
- **Sealed access** (`SealedSessionService.requireSealedAccess`): for a SEALED session, only a
  host or org admin may read; everyone else gets an awaited `ACCESS_DENIED` custody row +
  `privilege.seal_access_denied`, then `403 SEALED_SESSION_ACCESS_DENIED`. A permitted read
  records `ACCESS_GRANTED`. An UNSEALED / never-sealed session imposes no gate.

**Rationale.** Article VI default-deny + Article XIV no-unaudited-trust-change. Awaiting the
denial record before the 403 means a refusal is always durable. Seal is **distinct from the
003 lobby room-lock**: it gates evidence disclosure, not admission.

**Alternative rejected.** UI-only host gating / best-effort (post-response) audit of denials —
rejected: a non-host could call the public endpoint directly, and a crash after the 403 would
leave an unaudited denial. The server re-check + in-line awaited record prevents both.

---

## R7 — No new RBAC permission; host-token authority + reused `recording:read`

**Decision.** Add **no** new permission. Marking/sealing is **host-authoritative** on the
`@Public()` surface (the host session token is the authority). The manifest read accepts a
host/guest session token OR a member access token; an org admin is recognized by ACTIVE
membership role (`ADMIN`/`OWNER`). `rbac.test.ts` is UNTOUCHED.

**Rationale.** SC-003 mandates gate-green with no `rbac.test.ts` churn. The host token already
carries the authority to control its own room; the sealed-manifest admin read reuses the
existing recording-access caller resolution rather than minting a `privilege:*` permission.

**Alternative rejected.** A `privilege:manage` / `privilege:read` permission pair — rejected:
it would churn the RBAC matrix + `rbac.test.ts` for authority the host token already conveys,
and the only admin surface (sealed-manifest read) maps to the existing recording-read posture.

---

## R8 — One-open CAS + idempotent close/seal/resolve (Article XII)

**Decision.** Concurrency-safe, idempotent state transitions throughout:

- **One OPEN interval per session.** Mark-start opens inside a transaction that first checks
  for an existing OPEN interval (`409 PRIVILEGE_ALREADY_OPEN` if found).
- **Guarded close (set ONCE).** Close / resolve-on-end is
  `updateMany({ where: { id, endedAt: null }, data: { endedAt } })`; exactly one caller wins
  (`count === 1`), a loser is a no-op / `409 PRIVILEGE_NOT_OPEN`.
- **Idempotent seal.** `upsert` keyed by the unique `mediaSessionId`; a concurrent-create
  `P2002` is caught and the existing row re-read.
- **Idempotent resolve sweep.** `resolveOpenIntervalsForSession` loops over OPEN intervals,
  each closed by the guarded CAS; a re-run finds none and is a no-op.

**Rationale.** Article XII (idempotent, safe retry; no coerced invalid transition). The room is
single-host-authoritative, but a double-submit / overlapping sweeper tick must still converge
to one winner. Proven by `us1-privilege-marking.spec.ts` (one-open + not-open) and
`privilege-resolve-sweep.spec.ts` (idempotent no-op).

**Alternative rejected.** A unique partial index `WHERE endedAt IS NULL` to enforce one-open —
viable but heavier; the app-level transactional check + the guarded CAS already converge and
keep the close write legal (no hard trigger).

---

## R9 — Server-authoritative resolve-on-session-end (FR-006, Article X)

**Decision.** A gated `@Cron(EVERY_MINUTE)`
[`PrivilegeResolveSweeper`](../../apps/api/src/privilege/privilege.sweeper.ts)
(`PRIVILEGE_RESOLVE_SWEEP_ENABLED`, default `false`) claims OPEN privilege-interval rows on
ENDED `MediaSession`s with `FOR UPDATE OF pi SKIP LOCKED` (bounded batch), derives the distinct
sessions in JS, and closes each open interval as `RESOLVED_ON_END` via
`PrivilegeService.resolveOpenIntervalsForSession`. It exposes `resolvePending()` for direct
invocation (no tick wait).

**Rationale.** No un-redacted privileged span may persist past a host disconnect (FR-006). The
standing scheduler (`@nestjs/schedule` + `FOR UPDATE SKIP LOCKED`) is the repo default; the
flag-off-in-test + direct-invocation pattern (Article X) keeps the sweeper deterministic in CI.
`DISTINCT` is not allowed `WITH FOR UPDATE`, so the raw SQL locks the interval rows and
de-dups sessions in JS — each interval's own row is locked, so overlapping ticks never
double-handle.

**Alternative rejected.** Closing the interval synchronously on session-end inside the media
session-end handler — rejected: it edits 004's lifecycle and misses host crashes / ungraceful
disconnects; a server-authoritative sweep catches every ended-session-with-open-interval.

---

## R10 — Audit catalog + custody: PII-free, two stores (custody ledger + 009 audit)

**Decision.** Add `PRIVILEGE_ACTIONS` to `@repo/shared/src/audit.ts` (8 actions:
`privilege.marked | mark_closed | mark_denied | resolved_on_end | redaction_failed | sealed |
unsealed | seal_access_denied`), spread into `AuditRecorder.KNOWN_ACTIONS`, with typed
constructors in
[`privilege-events.ts`](../../apps/api/src/audit/privilege-events.ts). Every trust-relevant
action writes BOTH a domain custody row (the append-only `*Event` ledger, scoped to the
interval/sealed session for the per-session/per-meeting timeline) AND a 009 AuditRecorder event
(the hash-chained backbone). Constructor parameter shapes **structurally exclude** the label
free text, content, and names — only ids, `mediaSessionId`/`meetingId`, status, and a PII-free
reason code.

**Rationale.** Article XIV. The custody ledger powers the per-session/per-meeting timeline
views (013) and the append-only guarantee; the 009 recorder gives the tamper-evident hash
chain. PII-freeness is enforced at the constructor type level, the mapper, and (continuously)
by the 041 `audit-pii-free-generalized.spec.ts` over the action catalog.

**Alternative rejected.** A single store (only the 009 recorder, or only a custody table) —
rejected: the 009 recorder is the integrity backbone but is not indexed for the per-session
privilege timeline; the custody ledger is not hash-chained. Both serve distinct, required
roles.

---

## R11 — The +1 realtime indicator (never silent), reusing `SESSION_REALTIME_PORT`

**Decision.** Every mark-open/close and seal/unseal broadcasts the current privilege/seal
state to the WHOLE room via the existing `SESSION_REALTIME_PORT.privilegeState(meetingId,
delta)` — one added event, no second gateway. The `GET /session/:meetingId/privilege` read
returns the same `{ privilegeOpen, activeIntervalId, sealed }` truth so the indicator is
correct on join.

**Rationale.** A privilege interval or a seal must never be invisible to participants in the
room — the indicator is a transparency obligation, not a UI nicety ("never silent"). Reusing
the existing push-only session realtime port avoids a parallel transport.

**Alternative rejected.** Silent server-side marking with no participant signal — rejected:
participants must be able to see that the room is under privilege / sealed.

---

## R12 — Naming, error codes, DTO/validation conventions

**Decision.** Reuse the repo conventions verbatim:
- Error codes (`AppException` with a typed `code` clients branch on): `PRIVILEGE_NOT_PERMITTED`
  (403), `PRIVILEGE_ALREADY_OPEN` (409), `PRIVILEGE_NOT_OPEN` (409), `SEAL_NOT_PERMITTED`
  (403), `SESSION_NOT_SEALED` (409), `SEALED_SESSION_ACCESS_DENIED` (403), plus reused
  `NOT_FOUND` (404) and `INVALID_TOKEN` (403, manifest member-token path).
- DTOs: class-validator under the global `ValidationPipe` (whitelist + forbidNonWhitelisted),
  every `@ApiProperty({ type: … })` explicit (the no-decorator-metadata gotcha); the
  `label`/`reason` fields are `@MaxLength(120)` strings documented as i18n-key / short-code
  only.
- Routes: the host control surface under `/session/:meetingId/…` (`@Public()`); the served
  manifest under `/recordings/:recordingId/manifest` (`@Public()`, dual-token).

**Rationale.** Consistency with 001–029 keeps the contract uniform and the gates green; the
typed error codes let the SPA branch deterministically.

**Alternative rejected.** Inventing a new error envelope or a non-`/session` route prefix —
rejected: it breaks the established client contract and the 004/008 public-surface convention.
