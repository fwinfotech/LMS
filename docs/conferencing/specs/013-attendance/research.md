# Phase 0 Research: Attendance & Participation Tracking

Each decision resolves a clarify-focus item (C1–C4 from the prompt pack) or an architectural
unknown discovered while fitting the feature to the existing scaffold (R1–R8). Format per item:
**Decision / Rationale / Alternatives considered**. All clarify questions were resolved
autonomously (overnight mode) from the blueprint §11, the constitution, the standing
decisions, and the established 003/004/007/009/011 seams; resolutions are mirrored in the
spec's Clarifications section.

---

## R1 — Presence-segment source: where do the per-reconnect segments come from? (the keystone)

**Decision.** This feature **owns a durable, append-only `AttendanceSegment` ledger** and
fills it via a **new reserved seam `PRESENCE_SEGMENT_PORT` in feature 004** (a no-op default
adapter; 013 binds the real `PresenceSegmentAdapter → AttendanceSegmentRecorder` by
`forwardRef`). 004 invokes the port at its three authoritative presence transitions:
- **open a segment** when a participant first reaches `CONNECTED` (`confirmConnected`, the
  first `CONNECTING→CONNECTED` flip), and on a **reconnect** after a prior close;
- **close a segment** on a clean leave (`leave` → `DISCONNECTED`, `leftAt`);
- **close a segment** on a server-authoritative drop (the `SessionReconcileSweeper` →
  `DISCONNECTED`, `droppedAt`).
Breakout segments are **derived from feature 007's append-only `BreakoutEvent` log** — no second
capture is needed because that log is already append-only and `meetingId`/`mediaSessionId`-
denormalized "for queries (013)". The **per-participant** placement events carry
`targetResolvedIdentityKey` + `targetRoomId` + `createdAt` and bound a per-identity breakout
interval: `ASSIGNED` / `MOVED` (into a room) / `OBSERVER_JOINED` **open** it; `MOVED` (out) /
`OBSERVER_LEFT` **close** it. Two **session-level fan-out** events have **no**
`targetResolvedIdentityKey`: `RETURNED_ALL` (everyone returned at once) is applied as the close
boundary for **every** identity then in a breakout, and `AUTO_ASSIGNED` is a **summary** only
(`newValue.placements`) whose per-participant placements already arrive as the accompanying
per-participant `ASSIGNED`/`MOVED` events from 007's shared membership write — so `AUTO_ASSIGNED`
is **not** consumed separately (consuming it too would double-count). (Verified against
`breakout-membership.service.ts`, which emits the per-participant `ASSIGNED`/`MOVED`/`OBSERVER_*`,
and `breakout-return.service.ts`, which records the single session-level `RETURNED_ALL`.) The derivation reads these append-only sources, normalizes overlaps to the
true union, and sums — deterministic, so re-derivation reconciles and is idempotent.

**Rationale.** The single most important finding of Phase 0: **the durable segment ledger does
not exist upstream.** `ParticipantMediaState` holds exactly one row per identity per session
(`@@unique([mediaSessionId, resolvedIdentityKey])`) with only the *latest-cycle* markers:
`upsertConnecting` resets `droppedAt: null, leftAt: null` on every reconnect (preserving
`joinedAt` as first-join but discarding the prior cycle's close), and the reconcile sweeper
overwrites `droppedAt` each tick. 004's media audit events record only control actions
(`media.credential_issued` / `access_refused` / `mode_changed`), not connect/drop/leave. So a
true **segment-sum across reconnects** (the headline standing decision, US1, SC-002) is
unrecoverable from the single-row markers — `joinedAt→leftAt` would be exactly the wall-clock
over-count the spec rejects. A durable append-only segment record is therefore required, and
this feature is its owner. The `PRESENCE_SEGMENT_PORT` is the **identical pattern 004 already
established** with `RECORDING_RESOLVE_PORT` (a no-op seam in 004 that feature 008 fills via
`forwardRef`, with the call site added to the same sweeper) — so it is additive, does not
reshape 004's behavior or models, keeps MediaModule free of a hard dependency on
AttendanceModule, and is the sanctioned forward-seam mechanism (Article XI). Breakout time is
sourced from `BreakoutEvent` precisely because 007 already designed that log as the
"013 timeline-feeding record."

**Alternatives considered.**
- *Derive purely from `ParticipantMediaState` markers (no new table).* Rejected: collapses
  reconnect cycles → cannot compute segment-sum; only wall-clock is recoverable, which the
  spec explicitly forbids (SC-002 includes a "wall-clock-would-over-count" assertion).
- *Reshape 004 to store segments on a new column/array of `ParticipantMediaState`.* Rejected:
  rewrites a lower-numbered feature's model + write paths (violates the build-order
  no-reshaping rule and Article XI's frozen contracts).
- *Reconstruct segments from the 009 audit chain.* Rejected: media presence transitions are
  deliberately telemetry, not audited (the 004 audit-vs-telemetry split), so the chain has no
  per-segment data to reconstruct from.
- *Subscribe to 004's `SessionRealtimePort` / `TELEMETRY_PORT`.* Rejected: both are
  push-only/fire-and-forget (sockets / pino log) with no durable, transactional, replayable
  record — unsuitable as the authoritative evidence ledger.

---

## R2 — Effective session length (the basis for the percentage rule)

**Decision.** The session's **effective length** is the **actual media-session span**:
`MediaSession.endedAt − MediaSession.startedAt`. When the session has not ended (`endedAt` is
null at evaluation), fall back to the **scheduled** length `Meeting.durationMinutes` (×60s).
A degenerate/instant span (≤0 or absurdly small) clamps to the scheduled length so a percentage
is always well-defined and positive. The basis used is recorded on the `AttendanceRecord`
(`effectiveLengthSec` + `effectiveLengthBasis: 'ACTUAL' | 'SCHEDULED'`) so the verdict is
explainable and reproducible.

**Rationale.** Edge case in the spec ("percentage rule when the session's effective length is
unusual — very short, ran long, or instant … computed against a well-defined effective
length"). Actual span is the truest denominator for "what fraction of the session were they
present"; scheduled length is the safe, always-available fallback when the session is still
live or the actual span is degenerate. Persisting the basis keeps SC-004's reproducibility
("same inputs → same verdict") honest.

**Alternatives considered.**
- *Always use scheduled `durationMinutes`.* Rejected: over-runs/under-runs make the percentage
  misrepresent real presence.
- *Use first-join→last-leave wall-clock as the denominator.* Rejected: that is participant-
  relative, not session-relative, and conflates with the (rejected) wall-clock duration notion.

---

## C2 / R3 — Completion-rule configurability, combination semantics, and the safe default

**Decision.** A session's **completion rule** is `{ minMinutes?: number; minPercent?: number }`,
**sourced from the 011 template snapshot** (`Meeting.appliedTemplateConfig`) via a Zod-validated
reader, with an **org/env fallback** when the template carries none. Evaluation is **server-side
only** against the participant's **segment-sum credited duration**:
- a participant is **PRESENT** iff every configured threshold is met (logical **AND** when both
  are set), with the boundary **inclusive** (duration ≥ minMinutes·60 and/or
  duration ≥ minPercent% of effective length);
- below threshold but with >0 presence → **PARTIAL**; zero presence (admitted-never-connected
  or never-arrived) → **ABSENT**;
- **safe default** when no rule is configured: **PRESENT if any presence** (>0 credited
  duration), else ABSENT — a documented default recorded on the record
  (`appliedRuleSource: 'TEMPLATE' | 'ORG_DEFAULT' | 'SAFE_DEFAULT_ANY_PRESENCE'`).
The verdict is computed in `completion-rule.evaluator.ts` (a pure function over
`{ creditedDurationSec, effectiveLengthSec, rule }`).

**Rationale.** Blueprint acceptance criterion ("'Present' is marked only when the configured
minimum duration is met") + the innovative addition ("auto 'present' only after a minimum
duration") + the standing decision ("completion rules evaluated server-side"). AND-semantics
for "both set" is the strict, defensible reading (you must clear *every* configured bar);
documenting it satisfies FR-009's "documented combination semantics." The rule **value** living
on the template honors 011 owning template config; the **evaluation** is owned here (Article X —
never a client claim). The "any presence" safe default guarantees every session has a
well-defined verdict (FR-012) without prematurely calling a no-show "present" (zero presence is
still ABSENT).

**Alternatives considered.**
- *OR-semantics when both set (present if either bar cleared).* Rejected as the looser, less
  defensible reading for evidence; AND is the conservative default. (A future per-template
  `combine: 'AND'|'OR'` flag can be added without reshaping the record — noted, not built.)
- *Safe default = a fixed minimum (e.g. 1 minute).* Rejected: arbitrary; "any presence"
  is the minimal, explainable default that still distinguishes a no-show.
- *Let the client assert "present".* Rejected outright (Article X / FR-011).

---

## C1 / R-duration — Duration accounting across reconnects + breakouts (sum vs. wall-clock)

**Decision.** Credited duration = **SUM of present segments** (main-room segments from the R1
ledger **plus** breakout intervals from `BreakoutEvent`), **normalized to the union** (overlaps
merged, contiguous intervals coalesced) so nothing is double-counted or under-counted; **offline
gaps excluded**. A drop-and-reconnect by the same `resolvedIdentityKey` is **one**
`AttendanceRecord`. First-join and last-leave boundary times are recorded (for late/early flags)
but **do not** change the credited total. Re-derivation yields the identical record.

**Rationale.** The feature-specific standing decision verbatim ("Presence accounting = SUM of
presence segments across reconnects and breakout time … not wall-clock") and US1/SC-002/SC-003.
Normalization-to-union handles the spec's "overlapping/contiguous segments (main-room and
breakout bookkeeping that touch)" edge case. This is the highest-coverage invariant (Article XV).

**Alternatives considered.**
- *Wall-clock first-join→last-leave.* Rejected (over-counts the offline gap; the spec's primary
  anti-pattern, asserted against in SC-002).
- *Treat a reconnect as a new attendee (second record).* Rejected (FR-003 — same identity
  continuing).

---

## R4 — Override vs. re-derivation precedence

**Decision.** The `AttendanceRecord` stores both the **derived verdict** and an optional
**override** (`overrideVerdict` + `overrideByAccountId` + `overrideAt` + `overrideReason` +
`priorDerivedVerdict`). The **effective verdict** = override when present, else derived.
Re-derivation refreshes the derived fields and the segments (the baseline) but **never clears a
recorded override** — the effective verdict is recomputed as `override ?? derived`. The derived
segments are **never mutated by an override** (the override changes only the verdict). Certificate
eligibility and the 011 verdict read the **effective** verdict.

**Rationale.** Spec edge case ("Host override then re-derivation … preserves a recorded host
override as the effective verdict") + FR-017 + SC-006. Keeping derived + override side-by-side
makes the record transparent and reconciling (the human correction is visible alongside the
machine baseline) and makes re-derivation safe to run repeatedly (Article X / X-convergence).

**Alternatives considered.**
- *Re-derivation overwrites the verdict (drops the override).* Rejected (silently discards a
  human decision — FR-017 forbids).
- *Override edits the segments to force the verdict.* Rejected (corrupts the derivation; the
  record would no longer reconcile with presence).

---

## C3 / R5 — Certificate verification mechanism + template/branding

**Decision.** Each `Certificate` is **idempotent per `(organizationId, mediaSessionId,
subjectKey)`** (a unique constraint; issuance upserts/guards so a re-run returns the existing
identity, mints no duplicate, and reuses the token). Verification uses a **high-entropy opaque
token** (≥256-bit, `randomBytes` → base64url) surfaced as a **verify link**
`/verify/certificates/{token}` and a **QR** of that URL. Only the token's **sha256 hash** is
stored (`verifyTokenHash`, unique) — the recording-access-token precedent (store the hash,
re-verify server-side); the raw token is returned **once** at issuance and embedded in the
QR/link. The **public** verify endpoint (`@Public()`, no auth) returns only **non-sensitive**
details: subject name **as issued**, session/meeting label, criteria met, issue date, and
**validity status** (`VALID` / `NOT_VALID_UNKNOWN` / `NOT_VALID_REVOKED`). The PDF certificate
uses a **standard, brandable** layout (org name/logo via the 017 branding seam) carrying those
details + the QR. A **self-serve certificate-template designer** and **cryptographic
notarization / external anchoring** are **V2** (designed-for, not built) — V1 authenticity is
the server-side token-vs-issued-record check plus the 009 `attendance.certificate_issued` event
in the hash chain.

**Rationale.** The standing decision verbatim ("idempotent, carrying a verifiable verifyToken
(QR/verify link)") + blueprint ("certificates … carry verifiable details") + US5/US6/SC-008/9.
Hash-at-rest + public re-verify is the proven 008 pattern and is data-minimizing (Article IV) —
the verifier learns only authenticity + the issued non-sensitive details, never the org's other
data, and an unknown/forged token returns `NOT_VALID_UNKNOWN` without leaking existence of other
certificates. Idempotency per subject+session is Article XII. Deferring the designer +
notarization keeps the V1 scope lean (Article V) while the certificate identity/verification
stay stable for the later enhancement.

**Alternatives considered.**
- *Use the meeting/account id as the verify token.* Rejected: guessable/enumerable; leaks
  structure. An opaque high-entropy token is unguessable.
- *Sign the certificate with an org key (JWS) at V1.* Rejected: cryptographic notarization is
  explicitly out of scope for MVP/V1; server-side verification + the 009 chain suffice. (The
  token model does not preclude adding a signature later.)
- *Store the raw token.* Rejected: store-the-hash is the established secret-at-rest rule.

---

## C4 / R6 — PDF/CSV export format, dependency policy, and auditability

**Decision.** The report exports to **CSV** (a pure serializer returning a string, mirroring
`consent-export.ts#acceptancesToCsv`; columns: subject, identity kind, session/meeting, first-
join, last-leave, credited-minutes, late/early flags, verdict, effective-verdict,
participation-score) and a **server-rendered PDF** (`application/pdf` bytes) produced by a
**dependency-free, deterministic PDF writer in this module** (`attendance-pdf.ts`) — a minimal
text/table PDF (header: org + scope/date-range; one row per attendance line; multi-page on
overflow). The certificate PDF reuses the same writer. The verify-link **QR** is emitted as a
**dependency-free QR SVG** (`certificate-qr.ts`) of the verify URL. **Generating any export is
an audited action** (`attendance.exported` with actor / scope / date-range / format / row-count,
through the 009 recorder), and an **empty range yields a valid empty artifact** (well-formed,
zero data rows), still audited.

**Rationale.** The standing decision verbatim ("Exports = CSV + server-rendered PDF, produced as
audited artifacts") + blueprint ("Attendance for a date range exports to CSV and PDF"). The
**no-new-dependency** stance follows the repo's established precedent of hand-rolling format
primitives (the dependency-free isomorphic SHA-256 in `packages/shared/src/audit.ts`) and avoids
the headless-browser PDF tools (puppeteer/playwright) that cannot run in the constrained,
offline, deterministic test environment and would bloat the dependency surface (Article V). A
hand-emitted PDF is fully deterministic (testable by asserting the `%PDF-` header + embedded
text) and carries no runtime/security baggage. Auditing the export itself applies Article XIV to
evidence production (mirrors the recording-access-audit pattern 008 established) so "who pulled
which report when" is provable.

**Alternatives considered.**
- *puppeteer/playwright HTML→PDF.* Rejected: a live browser dependency; cannot run headless in
  the test sandbox; heavy; non-deterministic.
- *Add `pdfkit`/`jspdf`.* Rejected as unnecessary weight given the precedent and the simple
  text/table layout needed; a tiny in-module writer is sufficient and dependency-free. (If a
  richer layout is later required, swapping the writer is a localized change behind
  `attendance-pdf.ts`.)
- *Persist the artifact to the object store + return a signed URL.* Rejected for V1: the report
  is an on-demand evidence download (the consent-export precedent returns inline); an
  artifact-persistence seam is noted for 014/018 (R8) but not built now.
- *Render the QR as a PNG.* Rejected: needs a raster lib; an SVG QR is dependency-free and
  scalable, and the client can rasterize if needed.

---

## R7 — Filling the 011 `ATTENDANCE` / `CERTIFICATE` required-step seam (wiring)

**Decision.** Introduce **`ATTENDANCE_VERDICT_PORT`** in `apps/api/src/templates/`
(`attendance-verdict.port.ts`), shaped exactly like `consent-gate.port.ts`:
`evaluateForRequiredStep({ meetingId, stepType }) → { outcome: 'ALLOWED'|'BLOCKED'; source }`,
with a **safe-default adapter** returning `{ outcome: 'ALLOWED', source: 'RECORDED' }`.
`required-steps.service.ts#evaluateVerdict` is extended to consult this port for
`ATTENDANCE`/`CERTIFICATE` (today it inlines `'RECORDED'`) — a minimal, contract-preserving
edit that keeps the gate/row/satisfy idempotency entirely in 011. The **real**
`AttendanceVerdictAdapter` (in the attendance module) reads via the **raw global PrismaClient**
(no `TemplatesModule → AttendanceModule` import cycle): for `ATTENDANCE` it returns `ALLOWED`
once the session's attendance is **finalized** (≥1 finalized `AttendanceRecord` for the
meeting's session), `source: 'ATTENDANCE_FINALIZED'`; for `CERTIFICATE` it returns `ALLOWED`
once certificates have been issued for the finalized session (or there are zero eligible
subjects — vacuously satisfied), `source: 'CERTIFICATES_ISSUED'`; otherwise `BLOCKED`
(`source: 'ATTENDANCE_PENDING'` / `'CERTIFICATES_PENDING'`). `TemplatesModule` imports
`AttendanceModule` and repoints the binding via `{ provide: ATTENDANCE_VERDICT_PORT, useExisting:
AttendanceVerdictAdapter }`, retaining the safe default as the documented fallback — the exact
`TEMPLATE_CONSENT_GATE_PORT` replacement 012 performed.

**Rationale.** The build-order obligation (013 OWNS attendance → replace the seam's safe default
with the real implementation and prove 011 flows through it, SC-011) and 011's own recorded seam
(its `MeetingRequiredStep.satisfactionSource` already documents `'RECORDED'` as the safe default
the real engine replaces). Mirroring the consent-gate port means zero new mechanism, an unchanged
011 contract (Article XI), and an acyclic graph (the adapter uses the raw client, the
consuming-imports-owner direction). The integration test creates a meeting from an EDUCATION
template declaring the steps, finalizes, and asserts the step is SATISFIED with the real source
+ that 011's gate still blocks an unsatisfied step (SC-011 / FR-027 / FR-028).

**Alternatives considered.**
- *Edit 011's `RequiredStepsService` to call the attendance engine directly.* Rejected: couples
  011 to 013 and reshapes 011 (forbidden). The port keeps 011 ignorant of the backing engine.
- *Have the finalize path directly write `MeetingRequiredStep.status = SATISFIED`.* Rejected:
  011 owns the satisfy transition + its audit (`template.required_step_satisfied`); 013 supplies
  the verdict the gate consults, it does not flip 011's row. (Finalize triggers the satisfy via
  the existing 011 surface / the gate read; the verdict port is the seam.)

---

## R8 — Retention seam, artifact persistence, and tenant/role scoping reuse

**Decision.** A `attendance-retention.port.ts` seam (mirroring
`recording-retention-policy.port.ts`): `policyFor({ meetingEndedAt, vertical }) → { retainUntil,
legalHold }`, **safe default = do not auto-delete attendance/certificates prematurely** (evidence
→ a long "retain" default; `retainUntil` null until the meeting ends, never premature). Any
retention action is recorded; 014 owns the value/legal-hold admin and replaces the binding later.
**Export artifacts are not persisted** at V1 (returned inline; an object-store persistence seam
is noted for 014/018). Tenant + role scoping **reuse existing mechanisms**: `@OrgScoped` +
`TenantPrismaService` + `@RequirePermission` for the admin report/override/finalize; the
`TokenService` token-in-handler pattern for the session-scoped + participant-self surfaces; the
public verify endpoint is `@Public()` and tenant-bounded by the token→certificate lookup only.
New permissions `attendance:read` (Owner/Admin/Auditor + Host own-scope) and `attendance:manage`
(Owner/Admin + Host own-scope; in `MUTATING_PERMISSIONS`; Auditor never holds it).

**Rationale.** Article IX (legal-hold-aware retention with a defensible default; certificates +
attendance are evidence so the defensible default is non-deletion) + the standing decision (014
owns retention value; 018 owns analytics). Reusing the RBAC/tenant/token mechanisms keeps the
feature consistent with 008/010/011/012 and enforces isolation at the data-access layer
(Articles VI/VII) rather than per-handler. The host own-scope (a host sees/acts only on their own
sessions) is enforced as a service-layer query filter on `Meeting.hostAccountId`, exactly as
003/004 do for `session:read`/`lobby:*`.

**Alternatives considered.**
- *Short default retention (auto-delete after N days).* Rejected: certificates/attendance are
  evidence/credentials; premature deletion is indefensible (Article IX favors the shortest
  *defensible* retention, and the defensible window for evidence is long/until-policy).
- *Persist every export to the object store.* Rejected for V1 (unnecessary; inline download is
  the consent-export precedent). Seam noted.
- *A new `attendance` role / educator role.* Rejected: the six roles are fixed (Article VI); the
  "educator/organizer" is an Admin (or Host own-scope). Vertical labels are i18n only.
