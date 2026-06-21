# Phase 0 — Research: Consent, Notices & Acknowledgments (012)

**Branch**: `012-consent` | **Date**: 2026-06-12 | **Spec**: [spec.md](./spec.md)

This document resolves every `/speckit.clarify` focus item for feature 012, the
feature-specific standing-decision questions, and the integration patterns the plan
depends on. Each entry is **Decision / Rationale / Alternatives considered**. All
items were resolved **autonomously** (overnight, no user round-trip) from the clarify
focus list, the feature-specific standing decisions, the constitution, and an
inspection of the existing 001–011 scaffold. **No `NEEDS CLARIFICATION` remain.**

---

## A. `/speckit.clarify` focus items (the four prompt-pack questions)

### C1 — Decline behavior: block entry, allow audio-only, or hold in lobby?

**Decision.** **Block entry — hold in the lobby.** A person who declines a required
notice is **not connected** to the session; they are **held** with a clear, localized
"consent required to join" outcome (composing with 003's lobby state) and the
**decline is recorded** immutably as a `ConsentRecord`. They may **reconsider and
accept** later (a fresh `accept` record) to proceed. Audio-only on decline is **not**
offered.

**Rationale.** The feature-specific standing decision mandates "Decline behavior:
block entry (hold in lobby) — record the decision," and the headline acceptance
criterion is "declining prevents entry" (SC-004). "Audio-only on decline" would admit
an un-consented participant to *part* of the session — a silent insecure default the
constitution forbids (Article I / default-deny). Holding (rather than hard-denying)
lets a reconsideration proceed without issuing a new link, preserving low-friction
joining (Article III) exactly where compliance allows.

**Alternatives considered.** (a) *Hard-deny + new link on reconsider* — rejected:
unnecessary friction; the lobby already models a held/decided state we can reuse. (b)
*Audio-only* — rejected as above (admits the un-consented). (c) *Admit but flag* —
rejected: violates the default-deny mandate outright.

### C2 — Granularity: per-meeting, per-template, or per-recording action?

**Decision.** **Policy-based, enforced at the join gate, composing with per-action
gates — all fed by the same version-pinned acceptance records.** A **ConsentPolicy**
(org + vertical/role scope, versioned) is the unit. The **join gate** enforces the
meeting's **required-policy set** (default-deny on the *latest effective version*),
and the **same** `ConsentRecord` rows feed the **recording** gate (008), the
**file-exchange** gate (010), and the template **CONSENT** required step (011).

**Rationale.** The standing decisions define `ConsentPolicy` as versioned + scoped,
the enforcement gate at JOIN composing with lobby (003) and template required-steps
(011), and the three `ConsentGatePort` seams (008/010/011) this feature fills. A
single version-pinned record model serving both the join gate and the per-action
gates avoids divergent consent state and satisfies "exactly which policy version was
accepted" across every enforcement point (US3). A practitioner choosing a different
consent form per template is realized by the template *declaring* which policy applies
(011) — this feature *captures, versions, and enforces* it.

**Alternatives considered.** (a) *Per-recording-action consent only* — rejected: would
leave the join itself ungated, contradicting the headline criterion. (b) *Per-meeting
ad-hoc notice (no version)* — rejected: defeats version-aware re-collection (Article
VIII, SC-003). (c) *A separate consent state per gate* — rejected: divergent truth, no
single "which version was accepted" answer.

### C3 — Guardian / third-party consent for minors (education) or family (therapy)?

**Decision.** **Modeled now, first-party enforced at MVP, full guardian flow V1/V2.**
The `ConsentRecord` carries an **acting party distinct from the subject/data-principal**
(`subjectType`/`subjectAccountId`/`subjectGuestId` vs. `actorType`/`actorAccountId`/
`actorGuestId`) plus a **relationship/basis** field, so a guardian/third-party consent
**lands without reshaping** the record. The **MVP** captures and enforces **first-party**
consent; the full guardian **capture/verification** ceremony (verifying the
relationship, a separate guardian-facing notice) is **V1/V2**.

**Rationale.** The standing decision states "Guardian/third-party consent (minors/
family) modeled but full flow can be V2." Modeling the acting-party/subject distinction
now (and recording the basis) keeps the evidence accurate when an Admin acts on a
verified data-principal request, and future-proofs the guardian flow (SC-012) while
keeping MVP scope tight on the first-party critical path.

**Alternatives considered.** (a) *Build the full guardian ceremony now* — rejected:
out of MVP scope; risks reshaping the record later if rushed. (b) *No acting-party
field (add later)* — rejected: would force a migration + reshape when the guardian
flow lands (violates the no-churn intent of SC-012). (c) *A separate GuardianConsent
table* — rejected: divergent evidence; the acting-party-on-the-record approach keeps
one immutable log.

### C4 — Withdrawal of consent mid-session and its effect (DPDP data-principal rights)?

**Decision.** **Withdrawal is a first-class, immutable, DPDP-aligned `ConsentRecord`
(`decision = WITHDRAW`) that invalidates consent going forward.** On a **live session**
it **stops not-yet-taken consent-gated actions** (the recording/file/template gates now
return BLOCKED for that subject), **notifies the host** (via the existing session
realtime/notification seam), but **does not retroactively erase** the participant from
the in-progress session. **Re-entry** after a withdrawal requires a fresh acceptance.
An **erasure** request (distinct from withdrawal) is **recorded as an audited request**
and **routed to the retention/erasure seam** (014/010) — this feature does **not**
force-delete already-captured artifacts.

**Rationale.** The standing decision requires "withdrawal endpoint honoring DPDP
data-principal rights, recorded immutably; withdrawal effect on an in-progress session
per spec," and the constitution lists withdrawal/erasure among data-principal rights
(Article IV) with consent records append-only (Articles VIII / XIV). Not retroactively
erasing a live participant avoids rewriting history mid-session (itself a compliance
hazard) while **immediately** halting future consent-dependent processing — the correct
DPDP balance. Erasure of already-captured artifacts is intentionally **separated** and
**routed** to the retention/erasure execution path (owned by 014/010), so the deletion
remains server-authoritative and audited (Articles IX / X).

**Alternatives considered.** (a) *Force-eject + erase on withdrawal* — rejected:
rewrites a live session's history and conflates withdrawal with erasure. (b) *Withdrawal
only blocks future joins, not in-session actions* — rejected: a new recording could
start after a withdrawal (FR-016 forbids it). (c) *This feature executes erasure* —
rejected: deletion execution is owned by 014/010 (build-order; consumed via a seam).

---

## B. Feature-specific standing-decision questions

### C5 — Effective-version semantics and not-yet-effective drafts

**Decision.** The **currently-effective version** (the version with the greatest
`effectiveFrom` that is `<=` evaluation time, among published versions of the policy)
**governs** the requirement. A **future-dated draft** does **not** prematurely
invalidate current acceptances. An acceptance is **version-pinned** — an `accept` of an
older version never satisfies a newer *effective* version (no silent grandfathering;
no premature invalidation). A policy with **no** currently-effective version yields **no
requirement yet** (safe default — not blocked).

**Rationale.** Article VIII requires re-collection when the governing version changes.
Making "currently effective" deterministic (FR-003) gives the gate a single answer for
"which version is required now," supporting SC-003's zero-silent-grandfathering measure
and the not-yet-effective-draft edge case.

**Alternatives considered.** (a) *Latest published version governs (ignore
effectiveFrom)* — rejected: a future-dated draft would immediately invalidate everyone,
breaking the "future effective-from" edge case. (b) *Any prior acceptance satisfies* —
rejected: silent grandfathering, defeats the feature.

### C6 — Ownership boundary vs. the seams this feature fills

**Decision.** This feature **OWNS** consent (policies, versioned records, the join
gate, decline/withdrawal) and supplies the **REAL verdicts** behind the **unchanged**
`ConsentGatePort` (008/010) / `TemplateConsentGatePort` (011) interfaces and the
`consent_record` table + evidence-pack consent seam (009). It does **NOT** re-implement
lobby admission (003), the required-step state machine + satisfy surface (011), the
recording/file models (008/010), or the audit chain / evidence-pack assembly (009).

**Rationale.** The build-order rule requires this feature to **replace** the stubs
earlier features left **without changing their interfaces or reshaping their models**,
and to **complete** the seams 009 authored for it. Drawing the boundary explicitly
(own the consent verdict + records + gate; consume everything else as a seam) prevents
duplicated state and keeps each consuming feature's invariants intact (SC-009).

---

## C. Integration & design patterns (R-series)

### R1 — New sibling module `ConsentModule` (the 008/010/011 precedent)

**Decision.** Add `apps/api/src/consent/` as a **new sibling module**, exactly the
relationship `recording/` (008), `files/` (010), and `templates/` (011) have. It imports
`AuthModule` (TokenService — the public token-in-handler path), `RbacModule`
(`TenantPrismaService` + `@RequirePermission` for the admin policy surface), and
`AuditModule` (the live 009 `AuditRecorder`). It **exports** the three real gate adapters
+ the join gate adapter so the four consuming modules (`RecordingModule`, `FilesModule`,
`TemplatesModule`, `MediaModule`) each **import `ConsentModule` and repoint** their
existing port `useClass`/`useExisting` binding — the **`FILE_LINK_PORT` precedent**
(011 used it for four ports). The interfaces + the consumers' service code are
**unchanged** (Article XI).

**Rationale.** The scaffold is uniform: every feature that owns a capability earlier
features stubbed is a sibling module that exports adapters consumers repoint to. This
keeps `ConsentModule` cohesive and avoids reshaping consumers.

**Alternatives considered.** (a) *Fold consent into the lobby or templates module* —
rejected: violates the one-module-per-capability convention (Articles V/VII) and would
entangle ownership. (b) *A shared `packages/*` consent engine* — rejected: consent reads
org-scoped DB state via the API's Prisma client; it belongs in `apps/api`.

> **Circular-import guard.** `ConsentModule` imports only `AuthModule`/`RbacModule`/
> `AuditModule` (all effectively leaf/Global w.r.t. the consumers). The four consumers
> import `ConsentModule` to repoint their bindings; `ConsentModule` imports **none** of
> them. The gate adapters resolve subject/policy/meeting state via the **raw global
> `PrismaClient`** (the 004/006/008/010/011 split — the same way
> `TemplateRequiredStepGateAdapter` and `RecordingStateReader` avoid cycles), so no
> cycle is introduced. Where `ConsentModule` must call `RequiredStepsService` (to keep
> the 011 satisfy flow's audit/state ownership), it imports `TemplatesModule` —
> `TemplatesModule` does **not** import `ConsentModule`, so that edge is acyclic too.

### R2 — The three consent-gate seam replacements (drop-in, interface-frozen)

**Decision.** Replace the three safe-default adapters with **real** 012-owned adapters,
**without changing any interface or reshaping any model**:

| Port (symbol) | Owner module | Safe-default today | 012 real adapter |
|---|---|---|---|
| `CONSENT_GATE_PORT` (recording) — `evaluateForStart({ meetingId, hostIdentity, consentNoticeKey })` → `{ outcome: ALLOWED\|BLOCKED\|HOLD, consentNoticeKey }` | 008 `RecordingModule` | `AllowAfterNoticeConsentGateAdapter` (always `ALLOWED`) | `RecordingConsentGateAdapter` — computes the verdict from the participants' outstanding version-pinned acceptances of the meeting's required recording-consent policy |
| `CONSENT_GATE_PORT` (files) — `evaluateForFileExchange({ meetingId, fileId })` → `{ outcome: ALLOWED\|BLOCKED }` | 010 `FilesModule` | `PermissiveConsentGateAdapter` (always `ALLOWED`) | `FileConsentGateAdapter` — `BLOCKED` when the meeting's required file-consent policy is unaccepted; the verdict is stored in `File.consentGateOutcome` (010 unchanged) |
| `TEMPLATE_CONSENT_GATE_PORT` (templates) — `evaluateForRequiredStep({ meetingId, stepType })` → `{ outcome: ALLOWED\|BLOCKED, source }` | 011 `TemplatesModule` | `AllowAfterNoticeTemplateConsentGateAdapter` (always `ALLOWED`) | `TemplateConsentGateAdapter` — `ALLOWED` only when the required policy's latest effective version has an outstanding acceptance; `BLOCKED` otherwise; `source` is a PII-free label |

Each repoint is the **`FILE_LINK_PORT`/011 precedent**: import `ConsentModule`, change
the provider's `useClass` to `useExisting` the 012 adapter, leave the interface + the
consumer's service untouched. The **no-required-consent path still resolves to the safe
default** (`ALLOWED`/not blocked), and **ambiguity/unknown → BLOCKED + logged**
(default-deny — FR-021).

**Rationale.** This is the explicit build-order obligation (US5/FR-018..FR-021). The
interfaces were authored for exactly this replacement ("when 012 lands it REPLACES this
binding without changing the interface"). Computing the verdict from the same
version-pinned `ConsentRecord` rows keeps every gate consistent (C2).

**Subject resolution for a meeting-keyed gate.** The recording/template gates are
keyed by `meetingId` (+ `hostIdentity` for recording), not a single subject. The
**required participant set** for these per-action gates is resolved server-side: for the
recording/template CONSENT step, the policy applies to the meeting's **participant/client
audience** (and, where the policy scope is role-specific, to the matching connected
identities). The MVP rule (recorded here, exercised in tests): a per-action gate returns
`ALLOWED` only when **every currently-connected non-host participant** to whom the
required policy applies has an outstanding acceptance of its latest effective version;
otherwise `BLOCKED`/`HOLD`. The host's own start is not blocked by the host's own
consent (the host is the data *controller*, not the data principal of a telehealth
notice) unless a policy explicitly scopes to the host role. This resolution lives in a
single `ConsentEvaluator` service shared by all gates (one source of truth).

**Alternatives considered.** (a) *Change the gate signatures to carry a subject* —
rejected: reshapes the consumers' code (Article XI breach). (b) *Gate per-action on the
host's consent only* — rejected: misreads who the data principal is. (c) *Each gate
re-implements its own lookup* — rejected: divergent logic; one `ConsentEvaluator`
keeps it DRY and testable.

### R3 — The JOIN gate composition (003 lobby + the media handoff)

**Decision.** The **server-authoritative join gate** enforces consent at the **media
credential issuance** point (`MediaService.mintToken`, feature 004 — the true "connected
to the session" moment, which already default-denies any non-ADMITTED identity). 004
gains **one additive port** — `JOIN_CONSENT_GATE_PORT` (`evaluateForJoin({ meetingId,
occurrenceId, resolvedIdentityKey, isHostToken })` → `{ outcome: ALLOWED | BLOCKED,
requiredPolicyVersionIds }`) — bound in `MediaModule` to a **safe-default no-op adapter**
(`AllowAllJoinConsentGateAdapter`, always `ALLOWED`) and **repointed** by `ConsentModule`
to the real `JoinConsentGateAdapter`. `mintToken` calls it right after `requireAdmitted`;
a `BLOCKED` verdict raises `403 CONSENT_REQUIRED` (recorded), so an un-consented identity
**cannot obtain a media credential** — entry is denied while the person remains held in
the lobby (003's state is untouched). The **participant-facing prompt** is a 012-owned
public surface (`/session/:meetingId/consent/*`: fetch required policies → accept /
decline) the web flow shows **before** requesting media; the gate is the
server-authoritative backstop so the prompt can never be bypassed.

**Rationale.** This is the **smallest additive change** that makes the gate
server-authoritative without reshaping 004's media model or 003's lobby state machine.
It mirrors exactly how **008 added `REQUIRED_STEP_GATE_PORT` to recording** (a new port
+ one call + a safe-default adapter repointed by 011) and how 004 already carries eight
cross-feature seams (capacity, telemetry, realtime, share/recording policy). The
participant-facing accept/decline surface is owned by 012 (the spec: "this feature
supplies the consent verdict the join gate consults"); 003 is not re-implemented.
Enforcing at `mintToken` (not at lobby admission) is correct because admission (held →
admitted) is a host/policy decision 003 owns, whereas consent gates the *connection*,
which is exactly the media-credential step.

**Alternatives considered.** (a) *Enforce inside `LobbyService.beginWaiting`* —
rejected: would reshape 003's admission engine (which decides admit/deny on non-consent
grounds) and conflate consent with admission. The lobby would also need a new
consent-aware state, a larger reshape. (b) *A new dedicated 012 "connect" endpoint the
web calls instead of media mint* — rejected: bypasses the existing media path and
duplicates the ADMITTED check; the additive port on the existing mint path is
non-bypassable and minimal. (c) *No server gate, only the UI prompt* — rejected outright:
client-side consent is trivially bypassable; SC-001 demands a 100% server-authoritative
deny. (d) *Gate at every per-action point only (no join gate)* — rejected: the headline
criterion ("must accept before joining; declining prevents entry") requires a join gate.

### R4 — Versioned policy model + append-only record (the persistence design)

**Decision.** Three additive models (data-model.md):
- **`ConsentPolicy`** — org-scoped, opaque id, `vertical` (`TemplateVertical`, reused) +
  optional `audienceRole`, a stable `key` (the logical policy identity used by templates'
  `consentNoticeKey`), `status` (ACTIVE/RETIRED). The logical policy under which versions
  publish.
- **`ConsentPolicyVersion`** — immutable published version: a `version` (monotonic int),
  `effectiveFrom`, and a **localized body** (`bodyI18nKey` + an optional inline
  `bodyByLocale` JSON for org-authored text), plus `acknowledgmentLabelI18nKey`. Retained
  forever; never edited in place (a service invariant + an append-only-by-convention
  guard; the *acceptances* are the DB-immutable log).
- **`ConsentRecord`** — **append-only, DB-immutable** via the **trigger template feature
  009 already authored** (to-regclass-guarded; binds automatically once the table exists).
  Names the **subject** (member or guest identity), the **exact policy + version**, the
  **decision** (ACCEPT/DECLINE/WITHDRAW), the **acting party** (possibly Admin-on-behalf
  or guardian, distinct from subject), the **relationship/basis**, the **timestamp**, and
  the **correlationId**. The **latest** decision for a `(subject, policyVersion)` governs;
  all prior decisions are retained.

**Critical naming constraint.** The 009 trigger references the **unquoted lowercase**
table name `consent_record` (Postgres folds it to lowercase). The Prisma model therefore
**MUST** carry `@@map("consent_record")` so the physical table is exactly `consent_record`
and the trigger binds. (The other two tables keep PascalCase names like the rest of the
schema; only `ConsentRecord` is mapped.) Verified against
`prisma/migrations-extra/append_only.sql` lines 48–63.

**Rationale.** Reuses the established schema conventions (org-scoped, opaque UUIDs, the
reused `TemplateVertical` enum) and the 009-authored immutability seam (this is the
"complete the seam 009 left" obligation). One append-only table + two mutable-but-version-
retained tables matches Article VIII (versioned, re-collected, append-only records) and
Article XIV (DB-enforced immutability shared with the audit log).

**Alternatives considered.** (a) *One flat table (policy+version+record)* — rejected: a
version bump would mutate the policy row (breaks immutability/evidence). (b) *Store the
body only as inline text (no i18n key)* — rejected: Article II/FR-004 requires localized
content (Hindi + regional). (c) *App-level immutability only (no trigger)* — rejected: the
009 template is already authored for `consent_record` and FR-007/SC-005 demand DB-level
refusal of UPDATE/DELETE.

### R5 — `CONSENT_ACTIONS` audit catalog + typed constructors (via 009)

**Decision.** Add a `CONSENT_ACTIONS` block to `packages/shared/src/audit.ts` (mirroring
`TEMPLATE_ACTIONS`/`FILE_ACTIONS`) and widen the API recorder's `KNOWN_ACTIONS`
allowlist. Add typed constructors in `apps/api/src/audit/consent-events.ts` (mirroring
`template-events.ts`) carrying **facts/ids/labels only** — never the private notice body
beyond its identity/version. The action set:
`consent.policy_published`, `consent.policy_retired`, `consent.version_published`
(supersession — which policy moved to which version, by whom), `consent.accepted`,
`consent.declined`, `consent.withdrawn`, `consent.join_denied` (default-deny at the join
gate), `consent.erasure_requested`. Every event flows through the **unchanged**
`AuditRecorder` (the live 009 hash-chained store) and is hash-chained there.

**Rationale.** This is the 009-emit obligation (FR-009/SC-010). The recorder's runtime
allowlist throws "Unknown audit action" for any action not in `KNOWN_ACTIONS`, so the
catalog must be widened (the 010/011 precedent). The payload-scrub backstop already
strips secrets; the typed constructors structurally exclude the body.

**Alternatives considered.** (a) *Reuse an existing action namespace* — rejected:
consent events need their own taxonomy for the timeline + evidence pack. (b) *Emit the
body for evidence* — rejected: Article IV data minimization (the body is referenced by
policy+version, retrievable separately under access control).

### R6 — Evidence-pack consent seam population (009 owns the pack)

**Decision.** Implement `EvidencePackService.composeConsent(meetingRef)` — mirroring the
existing `composeFileAccess` (010) — to populate the pack's already-final
`consent: ConsentEvidenceDto[]` seam (`consentRef`, `outcome`, `actor`, `createdAt`) from
the session's `ConsentRecord` rows (the meeting's decisions), **redacted by viewer role**,
facts only (never the notice body). The pack **shape is unchanged** (the `consent` field
already exists, currently `[]`). 009 owns the pack assembly; 012 supplies its consent
portion.

**Rationale.** This is the second 009-seam obligation ("complete the moment 012 lands" —
FR-023/SC-006). The `composeFileAccess` precedent (reads feature-table rows for the
meeting via the tenant client) is the exact pattern; the `ConsentEvidenceDto` shape is
already finalized in the audit DTOs.

**Alternatives considered.** (a) *A separate consent-evidence endpoint only (don't touch
the pack)* — rejected: FR-023 explicitly requires the pack to carry consent. (b) *Add the
consent rows to the timeline only* — rejected: the pack's dedicated `consent` seam is the
contract.

### R7 — Authorization & tenancy (the RBAC additions)

**Decision.** Add two permissions to `packages/shared/src/rbac.ts`, mirroring
`template:read`/`template:manage` **exactly**:
- **`consent:read`** — Owner/Admin/**Auditor**; **non-mutating** (NOT in
  `MUTATING_PERMISSIONS`, preserving the Auditor read-only invariant). Grants reading
  policies + consent evidence/export.
- **`consent:manage`** — Owner/Admin only; **mutating** + **privileged** (in
  `MUTATING_PERMISSIONS` + `PRIVILEGED_PERMISSIONS`, MFA-gated like `template:manage`).
  Grants authoring/versioning/retiring policies and acting on a **verified
  data-principal request** on a subject's behalf.

Add `ConsentPolicy`, `ConsentPolicyVersion`, `ConsentRecord` to `TENANT_OWNED_MODELS`
(`packages/database/src/tenant.ts`) so the admin/evidence surfaces auto-scope at the
data-access layer. **Giving/declining/withdrawing one's own consent** follows the
join/session authorization (the subject acts for themselves via the public token-in-handler
path), not an org permission.

**Rationale.** Least privilege + separation of duties (Article VI): authoring policy and
acting-on-behalf are Owner/Admin; the Auditor is strictly read-only; the subject acts for
themselves. Tenant isolation (Article VII) at the data-access layer on every consent
surface. The `template:read`/`template:manage` pair is the precedent (read held by the
Auditor, manage MFA-gated).

**Alternatives considered.** (a) *A single `consent:manage` for both read and write* —
rejected: the Auditor needs read without write (Article VI). (b) *Not MFA-gating policy
authoring* — rejected: publishing/retiring a policy is a compliance-posture change, like
`template:manage` (privileged). (c) *Org permission to give own consent* — rejected: a
guest has no membership; self-consent is authorized by the session token.

### R8 — Niche-aware, accessible, localized consent dialog (web) + admin policy editor

**Decision.** **apps/web** adds a **pre-join consent prompt** (a non-dismissable-until-
acknowledged dialog) on the join/waiting path: it fetches the meeting's required policies
(localized body via the i18n key + optional org body), requires an **affirmative
acknowledgment** to accept, posts accept/decline, and surfaces the typed
`CONSENT_REQUIRED` block on decline. **apps/admin** adds a **policy editor with
versioning** (RHF + Zod, mirroring the templates `editor.tsx` precedent): author a policy,
publish a new version (monotonic, with `effectiveFrom`), retire; plus an **Auditor view**
of acceptances by version. Both consume the **generated `@repo/api-client` only** (Article
XIX); HTTP is **MSW-mocked from the OpenAPI contract** (Article XX). All strings are i18n
keys (en + hi); the dialog meets **WCAG 2.2 AA** (keyboard-navigable, screen-reader
operable, required state not by color alone, focus-trapped until acknowledged).

**Rationale.** Article II (niche-aware) + Article III (justified friction) + the cross-
cutting accessibility/i18n mandate (FR-025/FR-026/SC-011). The templates `editor.tsx` +
`use-templates.ts` + `use-required-steps.ts` are the established RHF/Zod + TanStack Query
precedents to mirror.

**Alternatives considered.** (a) *A dismissable banner* — rejected: FR-026 requires
non-dismissable-until-acknowledged. (b) *Hard-coded English notice* — rejected: Article
II/FR-004. (c) *Rich-document / e-signature editor* — out of scope (spec): the
acknowledgment + immutable record is the evidence mechanism.

### R9 — Withdrawal & erasure routing seam (014/010)

**Decision.** A **withdrawal** is recorded entirely here (an immutable `WITHDRAW`
`ConsentRecord` + the going-forward invalidation + host notification via the existing
session realtime/notification seam). An **erasure request** is recorded as an audited
request (`consent.erasure_requested`) and **routed to a `RETENTION_ERASURE_PORT` seam**
with a **safe-default no-op adapter** (`RecordOnlyErasureAdapter` — records the request,
executes nothing) that **014/010 will repoint** when they own the deletion executor. This
feature **never force-deletes** artifacts.

**Rationale.** The standing decision + Articles IV/IX/X: withdrawal/erasure *requests* are
owned here; *deletion execution* is owned by retention/scheduling (consumed via a seam
with a safe default). This is the build-order rule applied to a higher-numbered capability
(014) — depend on a port with a no-op default and record the seam under Deferred
dependencies.

**Alternatives considered.** (a) *Execute erasure here* — rejected: deletion execution is
014/010's (build-order). (b) *Conflate withdrawal and erasure* — rejected: DPDP treats
them as distinct rights (C4).

### R10 — Idempotency & the "latest decision governs" rule

**Decision.** Recording a consent decision is **idempotent in effect**: a re-submission of
the **same** decision for the **same** `(subject, policyVersion)` does not create a
misleading double-effect — the gate reads the **latest** decision and treats a duplicate
as a no-op-effect (the row may still be appended for the append-only log, but the verdict
is unchanged; the API returns the current standing state). A `WITHDRAW` with no
outstanding `ACCEPT` is a recorded no-op-effect (or a typed "not applicable" with a clear
reason). The **gate query** is: for each required policy, find the **latest**
`ConsentRecord` for `(subject, latest-effective-version)`; `ACCEPT` ⇒ satisfied, else ⇒
blocked. An `accept` of a now-superseded version (a late race) satisfies **that version
only** and not the newer effective one.

**Rationale.** Article XII (idempotency / safe retries) + the spec's "latest decision
governs" + the version-pinned-accept edge cases (race, decline-then-accept,
accept-then-withdraw). A single "latest-by-(subject,version)" read is deterministic and
cheap (indexed).

**Alternatives considered.** (a) *Reject duplicate decisions with 409* — rejected: a retry
(network flake) would surface a spurious error; idempotent-in-effect is friendlier and
Article-XII-aligned. (b) *Mutate a single "current decision" row* — rejected: breaks
append-only (a change of mind must be a NEW row).

### R11 — Typed error codes (403/409 semantics)

**Decision.** Add to `apps/api/src/common/error-codes.ts`:
- **`CONSENT_REQUIRED`** (403) — the join gate denies media issuance because a required
  policy's latest effective version is unaccepted (default-deny; recorded
  `consent.join_denied`).
- **`CONSENT_POLICY_NOT_FOUND`** (404) — a referenced policy/version does not exist or is
  another org's (indistinguishable from nonexistent — tenant isolation).
- **`CONSENT_VERSION_CONFLICT`** (409) — publishing a version whose number is not strictly
  greater than the current latest (monotonicity violation), or retiring an already-retired
  policy in a conflicting way.
- **`CONSENT_DECISION_NOT_APPLICABLE`** (409) — e.g. a withdrawal with no outstanding
  acceptance, surfaced explicitly rather than silently coerced (optional; may be modeled
  as an idempotent no-op per R10 — the contract documents both and the chosen behavior).

The existing **`CONSENT_NOT_SATISFIED`** (403, already in the catalog from 008) is the
recording-start refusal the real gate now genuinely returns; the 011 path keeps
**`REQUIRED_STEP_NOT_SATISFIED`** (409) / **`REQUIRED_STEP_BYPASS_DENIED`** (403); the 010
path records `BLOCKED` in `File.consentGateOutcome` and returns its existing file-denial
envelope. The web maps **403 = no DPDP consent** and **409 = invalid state transition** as
typed errors (the stack convention).

**Rationale.** Stable machine-readable codes (Article XI; clients branch on `code`). 403
for default-deny consent refusals, 409 for invalid transitions (monotonicity / not-
applicable), 404 for cross-tenant/nonexistent — matching the established 001–011 semantics.

**Alternatives considered.** (a) *Reuse generic `PERMISSION_DENIED`/`VALIDATION_FAILED`* —
rejected: the spec demands a **typed, distinct** consent outcome (FR-010), and the web
needs to distinguish "consent required" from a plain auth failure.

### R12 — Test strategy

**Decision.** Vitest 4. **API** black-box over a booted Nest app
(`apps/api/test/helpers.ts`) against the dev Postgres (`DATABASE_URL`); the
retention/erasure (014/010) seam bound to its safe-default no-op adapter. Critical/
negative suites: **join gate** (required-consent meeting → un-accepted identity denied a
media credential 403; accept → unblocks; decline → held + recorded; no-policy → not
gated); **version bump** (v1 accept no longer satisfies v2; fresh v2 accept unblocks;
version-pinned; future-dated draft does not invalidate); **immutability** (a direct
UPDATE/DELETE on `consent_record` is **refused by the trigger** — the tamper-attempt
test, SC-005); **three drop-in gate replacements** (recording/files/template: required-
and-unaccepted → BLOCKED; not-required → safe default; interface unchanged; consuming
invariants hold); **withdrawal** (immutable record, prior accept retained, future joins
blocked, in-session new recording denied, host notified, erasure request recorded +
routed, not force-deleted); **evidence** (pack consent seam populated, redacted by role,
Auditor read-only, tenant isolation); **audit coverage** (every decision + supersession
hash-chained, no body in payload); **RBAC/tenancy** (manage = Owner/Admin MFA-gated,
read held by Auditor read-only, cross-tenant denied on every surface). **Web/admin**:
Vitest + @testing-library/react, HTTP **MSW-mocked from the OpenAPI contract** — the
pre-join consent dialog (non-dismissable, a11y + i18n) and the admin policy
editor/versioning + auditor acceptances view. The TEST gate runs suites **sequentially**
(`pnpm -r --workspace-concurrency=1 test`); admin/web UI flakiness under load is **re-run
in isolation** before being treated as a defect.

**Rationale.** Article XV (tests mandatory; consent is the compliance spine — the
negative/immutability/isolation paths are the proof). The black-box + MSW-from-contract
split is the established 008/010/011 strategy.

**Alternatives considered.** (a) *Unit-test the gate logic only* — rejected: the
immutability (DB trigger) and the drop-in replacements require an integrated, DB-hitting
test. (b) *Run suites concurrently* — rejected: the orchestrator's load-flakiness guidance
mandates sequential package runs.

---

## Resolved — no open questions

Every `/speckit.clarify` focus item (C1–C4), every feature-specific standing-decision
question (C5–C6), and every integration pattern (R1–R12) is resolved above with a
decision, rationale, and alternatives. **No `NEEDS CLARIFICATION` markers remain** for
Phase 1.
