# Phase 0 Research: Audit Logs & Compliance Evidence (feature 009)

Each `/speckit.clarify` focus item (C1–C5) and each implementation decision the
hardening forces (R-A…R-H) is recorded as **Decision / Rationale / Alternatives
considered**. The spec's Clarifications section already records the *behavioral*
resolutions (C1–C8); this file records the **engineering** choices that realize them
on the existing scaffold. Inputs: the constitution (Articles IV, VI, VII, VIII, IX,
XI, XII, XIII, XIV, XV, XVI, XVII), the prompt pack §1 stack reference and the
`/speckit.plan` block for 009, the feature-specific standing decisions, and the
established seams in `apps/api/src/audit/`, `packages/shared/src/audit.ts`,
`packages/database/prisma/schema.prisma`, and
`packages/database/prisma/migrations-extra/append_only.sql`.

---

## C1 — Event taxonomy & canonical event schema

**Decision.** Keep the **existing canonical envelope** — the
`AuditEventInput` / `AuditEvent` shape (organization, `actorType` ∈
{ACCOUNT, GUEST, SYSTEM}, `actorAccountId`/`actorGuestId`, namespaced `action`,
`targetType`/`targetId`, `oldValue`/`newValue`, `correlationId`, `createdAt`) — and
**extend it additively** with the three chain fields (`sequence`, `prevHash`,
`hash`). The **taxonomy** is the union of the per-feature catalogs already exported
from `packages/shared/src/audit.ts` (`IDENTITY_ACCESS_ACTIONS`, `MEETING_ACTIONS`,
`LOBBY_ACTIONS`, `MEDIA_ACTIONS`, `SCREEN_SHARE_ACTIONS`, `CHAT_ACTIONS`,
`BREAKOUT_ACTIONS`, `RECORDING_ACTIONS`) and aggregated in the recorder's
`KNOWN_ACTIONS` allowlist; **file-access (010)** and **consent (012)** catalogs are
**seamed** (added to the union when those features land). The recorder already
**rejects an unknown action** at emit (`throw new Error('Unknown audit action…')`),
which keeps the taxonomy authoritative.

**Rationale.** The feature-specific standing decision is explicit: *"Do NOT create a
parallel audit store — UPGRADE the existing AuditEvent table + AuditRecorder/AuditPort
that feature 001 established."* The envelope and registry already exist, are validated
at emit, and are the contract 001–008 wrote against; adding integrity columns is a
pure superset, so no emitter changes and Article XI (contract-first) holds. The
catalogs are the union of what features *already decided* is trust-relevant (the
per-feature audit-vs-telemetry split, C8) — this feature owns the *envelope and
integrity*, not what each feature records.

**Alternatives considered.** (a) A new normalized `AuditLog` table with a different
shape (prompt-pack sketch names `AuditLog`) — **rejected**: it would fork the store
(violates the standing decision and Article XIV "one tamper-evident log"), orphan
001–008's emitted rows, and require reshaping every emitter. The existing model
**is** the `audit_log` the stack reference means; we keep the Prisma model name
`AuditEvent` and do not rename (a rename is a destructive migration for no benefit).
(b) A free-form action string with no registry — **rejected**: an unclassified event
defeats the taxonomy and the filterable explorer; the allowlist stays.

---

## C2 — Tamper-evidence mechanism & verification procedure

**Decision.** Per-organization **append-only hash chain**: each event carries
`sequence` (strictly monotonic per chain), `prevHash`, and
`hash = sha256(canonical(content) || prevHash)`. Appends are **serialized per
organization** with a Postgres **transaction-scoped advisory lock**
(`pg_advisory_xact_lock(hashtext(chainKey))`) acquired **inside the caller's
transaction**, immediately before reading the chain tail and inserting — so two
concurrent writers of the same org cannot both read the same `prevHash` and fork.
Integrity is **DB-enforced** by `BEFORE UPDATE OR DELETE` triggers that
`RAISE EXCEPTION` (in-band immutability) **and** the chain detects any out-of-band
tamper. A **verification routine** re-walks a chain from genesis, recomputes each
hash, and reports `intact` or `brokenAtSequence: N` with the reason
(`HASH_MISMATCH` | `PREV_HASH_MISMATCH` | `SEQUENCE_GAP`). **Periodic external
anchoring/notarization is out of scope** for MVP/V1.

**Rationale.** This is the feature-specific standing decision verbatim (hash-chain
per organization with that exact hash formula, serialized appends via advisory lock /
monotonic sequence, BEFORE-UPDATE/DELETE triggers in `append_only.sql`, and a
verification routine) and Article XIV (append-only, hash-chained, DB-enforced,
exportable). The two mechanisms are **complementary**: the triggers stop the *common*
tamper (an in-band edit/delete) outright; the chain *detects* the *rare* out-of-band
tamper (direct table surgery, a restore from an altered backup). External anchoring
exceeds the constitutional bar and the standing decision for tonight; the chain head
is left extensible (R-C).

**Alternatives considered.** (a) **Per-row signature** with an org key (HMAC/RSA)
instead of a chain — **rejected**: a signature proves a single row's authenticity but
**not the absence of a deletion or a reorder**; a chain detects insertion, deletion,
reorder, and edit. Signing is a *later* additive enhancement on top of the chain.
(b) **`SERIAL`/`BIGSERIAL` global sequence** for ordering — **rejected**: a single
global sequence couples all orgs (Article VII — one org's volume/gaps would be
visible in another's numbering) and a DB sequence can gap on rollback; we need a
**per-org** monotonic value with no gap (R-B). (c) **`SELECT … FOR UPDATE` on the
tail row** to serialize — **rejected** for the genesis case (no tail row to lock at
sequence 1, a race window) and because the advisory lock is keyed on the *chain*
(works identically at genesis and steady state). (d) **Application-level mutex** —
**rejected**: it does not survive multiple API instances; the lock must be in
Postgres.

---

## C3 — Redaction rules (support vs auditor vs admin)

**Decision.** **Field-level redaction by viewer role**, applied at the
**data-access/serialization layer** (a dedicated `audit-redaction.ts` applied in the
controller's view mapping, *after* the tenant-scoped read, *before* the DTO is
returned), **default-deny** on content exposure:

- **support** — sees the timeline + event **metadata** (`action`, `actor`, `target`,
  `createdAt`, session ref, `correlationId`) but **never** content fields that
  reference/contain message bodies, file contents, or recording media; an unknown/
  ambiguous content field defaults to **hidden**.
- **auditor** — **read-only** access to the compliance evidence (the AUDITOR role
  already holds `audit:read` and **no** mutating permission); can never write.
- **admin** — the org's **full** trail within permitted visibility.

The baseline that payloads never carry secrets/tokens/bodies/media applies to **all**
roles (the existing `scrub()` strips them before write); content redaction is layered
on top per role.

**Rationale.** Feature-specific standing decision (*"Redaction: field-level by viewer
role (support sees timeline WITHOUT message bodies/file contents/recording media;
auditor read-only)"*), the blueprint acceptance criterion (*"Support can view a
timeline without exposure to message bodies, file contents, or recordings"*), and
Article VI (least privilege, separation of duties, default-deny). Enforcing at the
serialization layer (not the UI) means a **crafted request cannot bypass it** — a
support viewer never receives a redacted field even by asking for it (US6-AS4).

**Alternatives considered.** (a) **UI-only redaction** — **rejected**: a crafted API
call would leak the field (Article VI/VII). (b) **Row-level filtering** (hide whole
events from support) — **rejected**: support *needs* the timeline to troubleshoot;
the requirement is field-level, not row-level. (c) **Allow-list per action of which
fields each role sees** vs **deny-list of content-bearing fields** — **chosen the
deny-list with default-deny**: content-bearing keys are a small, enumerable set
(`messageBody`, `fileContents`, `mediaUrl`, …; in practice the envelope never stores
these — payloads are already PII-free), and anything not on the safe metadata
allow-list defaults to hidden for support, which is the default-deny posture.

---

## C4 — Evidence-pack contents / format / signing

**Decision.** The **session evidence pack** is a **one-click, self-describing,
machine-readable JSON export** returned by a single `GET` endpoint, bundling: the
session's **audit timeline**; **recording metadata** for the session (lifecycle
facts, `contentHash`, the access trail — composed from 008's `Recording`,
`RecordingLifecycleEvent`, `RecordingAccessEvent`); a **`fileAccess` seam** (010,
present-but-empty now); a **`consent` seam** (012, present-but-empty now); and the
**chain-verification result** for the contained events (so the pack's integrity is
provable from itself). At MVP/V1 it is **not** separately signed with an org key and
**not** a rendered PDF; the format is designed to accommodate both later.

**Rationale.** Feature-specific standing decision (*"Evidence pack = compose the
events that EXIST now (audit timeline + recording metadata from 008 + file-access
seam later from 010 + consent seam later from 012) — seam the not-yet-built parts"*)
and blueprint phasing (evidence packs are a V1/V2 surface). Including the
verification result satisfies "exportable as evidence" (Article XIV) without the
added complexity of per-org signing/PDF tonight; Article V (workflow over bloat)
favors the self-describing verifiable bundle now, signed/PDF later. Seaming the
not-yet-built parts (a stable empty section) means the pack is **complete the moment
010/012 land** with **no reshape**.

**Alternatives considered.** (a) **PDF certificate + org-key signature now** —
**rejected**: out of scope per the spec; adds a rendering pipeline and key management
for no V1 requirement; the verification-result-in-pack already makes integrity
provable. (b) **Omit the not-yet-built sections entirely** — **rejected**: the spec
requires the parts be *seamed* (present-but-empty), not omitted, so consumers and the
pack shape are final. (c) **Async-only (always a job)** — **rejected** for V1: the
synchronous bounded composition is fine for typical sessions; a BullMQ job is a
designed-for escalation for *heavy* sessions (Deferred dependencies), not the default.

---

## C5 — Audit-log retention & legal-hold

**Decision.** The audit log's own retention has a **safe long default of "retain"**
(the audit trail is the **longest-retained** data class and is **not auto-deleted by
default**), is **legal-hold-aware**, and consumes the retention/hold **value via an
`AuditRetentionPort` seam owned by feature 014**; any audit-retention action is itself
**recorded**. Audit-retention **automation** is a later slice; this feature does
**not** build the retention-value/legal-hold admin UI.

**Rationale.** Article IX (every data class has a configurable retention and a defined
deletion path; defaults favor the shortest *defensible* retention — for an audit log
the *defensible* default is long/indefinite because it is the evidence of last
resort; legal hold overrides deletion and is audited) and the build-order rule (014
owns retention-value configuration and legal-hold administration). Auto-deleting the
audit trail by default would be self-defeating for a compliance backbone.

**Alternatives considered.** (a) **A short default retention** — **rejected**:
defeats the purpose of the evidence-of-last-resort log; Article IX's "shortest
*defensible*" is long here. (b) **Build the retention-value config now** — **rejected**:
014 owns it; this feature honors the seam with a safe default (build order).

---

## R-A — Canonicalisation of event content for the hash

**Decision.** The hash covers a **deterministic canonical serialization** of the
event's *content* fields — `organizationId` (or the `__account__` sentinel),
`actorType`, `actorAccountId`, `actorGuestId`, `action`, `targetType`, `targetId`,
`oldValue`, `newValue` (post-scrub), `correlationId`, `createdAt` (ISO, ms), and the
chain position `sequence` + `prevHash` — produced by a stable serializer with
**lexicographically sorted object keys**, explicit `null`s, no insignificant
whitespace, and a fixed `createdAt` precision. `hash = sha256(canonical || prevHash)`
(the standing-decision formula; `prevHash` is appended after the canonical content).
The canonicaliser lives in `packages/shared/src/audit.ts` (so a future external
verifier shares the exact rule) and is unit-tested for stability.

**Rationale.** A hash chain is only verifiable if the bytes hashed are
**reproducible** at verify time — JSON key order, whitespace, and date precision must
be pinned or the re-walk would falsely report a break. Sorting keys + explicit nulls +
fixed precision is the standard canonical-JSON approach and is deterministic across
Node versions. Including `sequence` and `prevHash` in the hashed content binds an
event to its *position*, so a reorder (same content, different neighbors) breaks the
hash.

**Alternatives considered.** (a) **`JSON.stringify` as-is** — **rejected**: key order
is insertion-order-dependent and not guaranteed stable across code paths; a re-walk
could mis-hash. (b) **A heavyweight canonical-JSON lib (JCS / RFC 8785)** —
**rejected** as an unnecessary new dependency; our content is a flat, known shape, so
a small sorted-key serializer suffices and stays dependency-free. (c) **Hash only
`oldValue`/`newValue`** — **rejected**: actor/action/target/time must be in the hash
or they could be altered without detection.

---

## R-B — Per-organization serialization mechanism (advisory lock vs sequence)

**Decision.** Use a **transaction-scoped Postgres advisory lock keyed on the chain**
(`pg_advisory_xact_lock(hashtext(chainKey))`, where `chainKey` = `organizationId` or
`__account__`) acquired **inside the caller's transaction** right before the
tail-read + insert, **plus** an `AuditChainHead` row per chain holding
`lastSequence` + `lastHash` (read under the lock, advanced on insert). The new
`sequence` = `lastSequence + 1`; `prevHash` = `lastHash` (or the genesis sentinel for
the first event). A unique constraint on `(organizationId, sequence)` (and the
`__account__` partition) is the **belt-and-suspenders** guard that makes a fork
physically impossible even if the lock were somehow bypassed.

**Rationale.** The advisory lock serializes appends **per chain** (orgs never contend
with each other — high concurrency across orgs, strict order within an org), it is
released automatically at txn commit/rollback (so a rolled-back caller never holds it
or leaves a half-chain — R-D), and it works identically at genesis (keyed on the
chain, not a tail row). The `AuditChainHead` row gives an **O(1)** tail lookup
(no `MAX(sequence)` scan per append). The unique index is the structural backstop the
spec's "no fork, no gap" guarantee deserves.

**Alternatives considered.** (a) **`MAX(sequence)+1` under the lock, no head table**
— **rejected**: an index-only `MAX` is fine but the head table also caches
`lastHash`, avoiding a second read for the prior hash; one row read vs two. (b) **A
Postgres `SEQUENCE` per org** — **rejected**: dynamic per-org sequences are
unwieldy and gap on rollback (a gap would *look* like tampering to the verifier). (c)
**`SERIALIZABLE` isolation + retry** — **rejected**: heavier, and a serialization
failure would surface to the *caller's* business transaction (the audit append must
not make an unrelated state change fail/retry); the advisory lock is local and
cheap.

---

## R-C — Account-level (org-less) events and the genesis sentinel

**Decision.** Events with **no organization** (`organizationId = null` — sign-up,
sign-in, pre-org account actions) are chained on a single dedicated **`__account__`
chain** (the `AuditChainHead.chainKey = '__account__'`, and the chain-walk treats
`organizationId IS NULL` rows as that chain). The **genesis** `prevHash` for any chain
is a fixed sentinel constant (e.g. the literal `"GENESIS"` / a documented 64-hex zero
string) exported from `packages/shared/src/audit.ts`; verification treats sequence-1's
`prevHash == GENESIS` as correct (no false break).

**Rationale.** Org-less events still need tamper-evidence (a forged "sign-in
succeeded" must be detectable), and they cannot leak cross-tenant because they have no
org. A single `__account__` chain gives them the same guarantee without inventing a
fake org. A fixed genesis sentinel is the standard chain bootstrap and is required so
the first event's hash is well-defined and verification does not report a spurious
break at sequence 1 (spec Edge Case "Genesis event").

**Alternatives considered.** (a) **Leave org-less events unchained** — **rejected**:
the spec/Article XIV want *every* trust-relevant event tamper-evident; sign-in events
are trust-relevant. (b) **A separate chain per account** — **rejected**: needless
fan-out of chains and heads; the `__account__` aggregate chain is sufficient and the
org-stamping rule already pulls most member events into their org's chain (the
recorder resolves active membership). (c) **`prevHash = NULL` at genesis** —
**rejected**: a non-null sentinel keeps the `prevHash` column NOT NULL (simpler typing,
no `any`/null-branch in the hash input) and makes the genesis explicit.

---

## R-D — Storage-layer tamper *simulation* for the tamper-detection test

**Decision.** Because the BEFORE-UPDATE/DELETE triggers **refuse** an in-band edit,
the tamper-detection test must mutate a row **below** the trigger to prove the chain
*detects* what the triggers cannot prevent (an out-of-band tamper). The test does this
in a **test-only** transaction that sets `SET LOCAL session_replication_role =
'replica'` (which disables user triggers for that transaction) and then `UPDATE`s one
event's content / `DELETE`s a row / swaps two sequences — then runs verification and
asserts it reports `brokenAtSequence: N` with the right reason. The same test confirms
the **normal** path still refuses the edit (the trigger raises) without the replica
escape.

**Rationale.** This is the only faithful way to simulate "direct table surgery
bypassing triggers / restore from an altered backup" (spec Edge Case) in an automated
test: `session_replication_role = replica` is Postgres's documented mechanism for
trigger-bypassing replication writes, scoped `LOCAL` to the test txn so it never
affects anything else. It proves the **two mechanisms are complementary** (triggers
prevent in-band; the chain detects out-of-band) — exactly the spec's claim.

**Alternatives considered.** (a) **Temporarily drop the trigger in the test** —
**rejected**: mutating schema mid-test is fragile and could leak if the test fails
before re-creating it. (b) **A superuser raw connection** — **rejected**: the dev DB
user is not necessarily superuser, and `replica` role is the least-privilege,
txn-scoped approach. (c) **Mutate via Prisma `update`** — **rejected**: it would be
*refused by the trigger* (that is the point of US2) — it cannot simulate a successful
out-of-band tamper.

---

## R-E — Redaction enforcement point and the "support" view wiring

**Decision.** Redaction is a pure function `redactEvent(view, profile)` in
`audit-redaction.ts`, applied in the controller **after** the enrich/view mapping and
**before** returning the DTO, on **every** read surface (explorer list/one, timeline,
evidence pack). The viewer's **profile** (`support` | `auditor` | `admin`) is derived
from the resolved role + permissions on the request (admin/owner → `admin`; auditor →
`auditor` read-only; the support-troubleshooting grant → `support`). The function is
the single chokepoint so no surface can forget it; it is unit-tested directly and via
each surface's crafted-request bypass test.

**Rationale.** A single serialization-layer chokepoint (Article VI default-deny) makes
the guarantee structural and testable, and keeps the auditor/admin/support behavior in
one place. The profile is derived server-side from the authenticated role — the client
cannot assert a higher profile.

**Alternatives considered.** (a) **Per-controller ad-hoc redaction** — **rejected**:
duplication invites drift and a missed surface. (b) **A 7th "Support" role** —
**rejected** (see R-G): the six-role model is fixed.

---

## R-F — Evidence-pack composition and the 008/010/012 seams

**Decision.** `evidence-pack.service.ts` composes the pack **server-side** for a
session ref (the `MediaSession` id, the cross-feature session key used by 008's
lifecycle/access events and the `meetingRef`/`mediaSessionId` columns): (1) the
**timeline** (R via `audit-timeline.service`); (2) **recording metadata** read through
the tenant-scoped client from `Recording` + `RecordingLifecycleEvent` +
`RecordingAccessEvent` for that `mediaSessionId` (facts, `contentHash`, access trail —
never media); (3) a **`fileAccess` seam** — an empty array now, populated from `file.*`
audit events when 010 lands; (4) a **`consent` seam** — empty now, populated from
`consent_record` when 012 lands; (5) the **chain-verification result** for the events
in the pack. Redaction (R-E) is applied to the whole pack.

**Rationale.** Composing from data that **already exists** (008 recording tables +
audit events) and seaming the rest is the standing decision; reading 008's tables
through the existing tenant client keeps tenant isolation and avoids a new store. The
session ref is the natural correlation key (008 denormalizes `mediaSessionId` +
`meetingId` precisely "for the session timeline (013)").

**Alternatives considered.** (a) **Have 008 build the recording portion** —
**rejected**: 008 already shipped; this feature *composes* its data (the seam was
designed in — 008's data-model notes "the session recording timeline (013)"). (b)
**Materialize a pack table** — **rejected**: the pack is a *composed read view* (Key
Entity says "Composed at export time"), not stored evidence; storing it would
duplicate the source of truth.

---

## R-G — "Support" is a redaction profile, not a seventh role

**Decision.** Model the blueprint's "Support agent" as a **redaction profile /
permission applied on top of the existing six-role model**, **not** a new role. The
spec asserts only the *behavior* (support sees metadata, never bodies/files/media);
*which* existing role/permission grants the support troubleshooting view is an
admin-policy concern (a permission like `audit:read:support` could be granted to a
support-designated member; the AUDITOR already maps to the `auditor` read-only
profile, Owner/Admin to `admin`).

**Rationale.** Article VI fixes the six roles (OWNER, ADMIN, HOST, ASSISTANT,
PARTICIPANT, AUDITOR). Inventing a 7th role would change the RBAC matrix and the
fixed-role guarantee. A redaction *profile* layered on the role model preserves that
guarantee while delivering the support behavior (recorded Assumption in the spec).

**Alternatives considered.** (a) **Add a SUPPORT role** — **rejected**: breaks the
fixed six-role model and the matrix invariants 001 proved. (b) **Give support the
AUDITOR role** — **viable but not required by this feature**: the auditor profile is
*read-only-but-sees-evidence*; support is *metadata-only*. The profile abstraction
keeps them distinct without a role change; the concrete grant is a 014/admin-policy
detail.

---

## R-H — Verification streaming / bounding for large chains

**Decision.** `verify(chainKey)` re-walks the chain with **keyset pagination ordered
by `sequence`** (batches of N, carrying forward only the last verified `hash` as the
expected `prevHash` for the next row), holding a **bounded working set** (the current
batch + the single carry hash) regardless of chain length. It stops at the **first**
break and returns `{ intact, brokenAtSequence?, reason?, lastVerifiedSequence,
checkedAt }`; a full pass returns `intact: true`. The routine is tenant-scoped (it
only ever reads the one chain's rows).

**Rationale.** Article-friendly scaling (FR-012): an org with a long history must be
verifiable without loading the whole chain into memory. Keyset pagination on the
monotonic `sequence` is the standard bounded re-walk; carrying one hash forward is all
the chain link needs.

**Alternatives considered.** (a) **Load the whole chain, fold in memory** —
**rejected**: unbounded memory for a long chain (fails FR-012/Edge Case "very large
chain"). (b) **A SQL-side recursive CTE recompute** — **rejected**: `sha256` over
canonical JSON is application logic (must match the writer's canonicaliser exactly);
doing it in SQL would duplicate the canonical rule in two languages and risk drift.

---

## Cross-cutting confirmations (no open questions)

- **Independence from operational logs (C8 / Article XIV).** The audit log is the
  `AuditEvent` table + this chain; Pino operational logs are untouched and separate.
  An operational-log change cannot affect the chain (different system). Confirmed —
  no shared code path.
- **Atomicity (FR-005).** The recorder already joins the caller's transaction (`tx`);
  the advisory lock + head advance + insert all run inside it, so a rolled-back caller
  leaves no event, no sequence, no head advance, no gap. Confirmed by the atomicity
  test (R-D's commit/rollback case).
- **Attribution survives erasure (FR-029/SC-016, C7).** The existing pseudonymous
  `actorAccountId` and the "Erased user" rendering already survive erasure; the chain
  hashes the pseudonymous ref, so an erased actor's events stay attributable and
  verifiable. Confirmed — no change needed beyond reusing the 001 behavior.
- **No new runtime dependency.** `sha256` is `node:crypto`; the advisory lock and the
  `session_replication_role` test escape are plain SQL via Prisma `$executeRaw` /
  `$executeRawUnsafe` (test-only); the canonicaliser is hand-written. Confirmed
  against the stack reference (no new package).
