# Implementation Plan: Audit Logs & Compliance Evidence

**Branch**: `009-audit-logs` | **Date**: 2026-06-12 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/009-audit-logs/spec.md`

## Summary

Feature 009 is the **trust backbone** of VideoMeet (Article XIV): it lets an
organization **prove, beyond doubt, exactly who did what and when — and that the
record was not altered after the fact**. Features 001–008 already emit every
trust-relevant event through a **single recording interface** (the shared
`AuditPort` / the API's `AuditRecorder`) into an append-only-**by-convention**
`AuditEvent` table that feature 001 established. This feature does **not** create
a parallel store: it **hardens the existing one in place** with the three
guarantees it lacked, and replaces the by-convention enforcement with the real
one, **without changing the emit interface** so every previously-emitted event
flows through the hardened store automatically.

The hardening is exactly the feature-specific standing decision, in three parts:

1. **Per-organization append-only hash chain.** Each `AuditEvent` gains a
   strictly-monotonic per-organization **sequence**, the **previous event's hash**
   (`prevHash`), and its **own hash** where `hash = sha256(canonical(content) || prevHash)`.
   Appends are **serialized per organization** by a Postgres **advisory lock taken
   inside the insert transaction** (`pg_advisory_xact_lock(hashtext(chainKey))`), so
   two concurrent writers can never read the same `prevHash` and fork the chain.
   The genesis event of a chain links to a fixed sentinel. Account-level events (no
   org) form a single dedicated **`__account__` chain** so they are chained too
   (they have no org, so they never leak cross-tenant).

2. **Database-enforced append-only.** `BEFORE UPDATE OR DELETE` triggers on the
   `AuditEvent` table **RAISE EXCEPTION**, so an audit row can never be edited or
   deleted in-band — not by the application, not by a bug, not by a connected
   service on the normal write path. The **same trigger template** is authored for
   the future `consent_record` table (feature 012) so its records inherit identical
   immutability when 012 lands. All live in
   `prisma/migrations-extra/append_only.sql` (the reserved placeholder) and are
   applied through a **versioned migration** (Article XVI) — the established
   identity/lobby pattern (the same statements pasted into the generated
   `migration.sql` tail). 008's recording append-only triggers (`Recording`
   immutable `contentHash`/integrity fields, `RecordingLifecycleEvent`,
   `RecordingAccessEvent`) — explicitly deferred to 009 in the placeholder — are
   delivered here too.

3. **Chain-verification routine.** A bounded, streamed re-walk of a chain
   recomputes each hash from canonical content + the prior hash and reports the
   chain **intact**, or **broken at sequence N** (first mismatched hash, broken
   `prevHash` linkage, or sequence gap), flagging the subsequent segment. A detected
   break is itself surfaced and recorded — never silently ignored.

On top of the hardened store this feature adds the **evidence surfaces**, layered
on the existing read controller (generalized from identity-only to the whole
catalog): a **filterable audit explorer** (by actor, session/room, action, time —
stable cursor pagination), a **per-session chronological timeline** (events
correlated by session/room + correlation id, deterministically ordered with a
per-org sequence tiebreak), **field-level redaction by viewer role** (a **support**
profile sees metadata only — never message bodies, file contents, recording media;
an **auditor** is strictly read-only; an **admin** sees the full permitted trail),
a **filtered export**, and the flagship **one-click session evidence pack**
(timeline + recording metadata/`contentHash`/access trail from 008 + **seamed**
file-access (010) and consent (012) + the **chain-verification result** for the
contained events). The pack composes what exists and seams the not-yet-built parts
so it is complete the moment those features land.

**This is additive backend + admin-only frontend.** Backend: the existing
`apps/api/src/audit/` module is upgraded (recorder + repository gain chain
assignment under the advisory lock; a new verification service; a redaction layer;
a timeline service; an evidence-pack composer; the read controller generalized).
New persistence is **three additive columns** on `AuditEvent` plus a tiny
`AuditChainHead` bookkeeping table (the per-chain monotonic sequence + last hash),
and the trigger SQL — **no other feature's model is rewritten**. Frontend
(`apps/admin` only — the auditor/compliance/support surface is internal, never the
participant `apps/web`): the existing audit explorer is extended with the new
filters, a session timeline view, a redacted support view, and an evidence-pack
export, over the generated `@repo/api-client` with MSW mocks. No new runtime
dependency is introduced (`sha256` is built-in `node:crypto`; the advisory lock is
plain SQL through Prisma `$executeRaw`).

## Technical Context

**Language/Version**: TypeScript 5.9 (repo strict config — `strict`,
`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`,
`useUnknownInCatchVariables`, `verbatimModuleSyntax`; **no `any`**). Node.js 24 LTS.
Backend ESM (`"type": "module"`, module NodeNext).

**Primary Dependencies**: NestJS 11 (ESM, NodeNext) · Prisma 7.8 +
`@prisma/adapter-pg` (the existing `AuditEvent` model is extended additively;
chain assignment uses `pg_advisory_xact_lock` via Prisma `$executeRaw` inside the
caller's transaction) · `@nestjs/swagger` → OpenAPI 3.1 (read/filter/timeline/
verify/export/evidence-pack endpoints; the **write** side stays interface-only —
no audit-write route exists) · `class-validator` / `class-transformer` DTOs
(query/param validation at the boundary) · Node `crypto` (built-in —
`createHash('sha256')` over a **canonical** JSON serialization of the event content
for the chain hash; no new dependency) · Pino structured logs (operational only —
**separate** from this audit log, Article XIV). Frontend: React 19 + Vite,
react-router v7, TanStack Query v5 over `@repo/api-client`, react-i18next (en + hi),
virtualized lists for volume. **No new runtime dependency is introduced.**

**Storage**: PostgreSQL 17 via Prisma. **Additive only**: three columns on the
existing `AuditEvent` (`sequence Int`, `prevHash String`, `hash String`) + a new
`AuditChainHead` table (a `chainKey` — the `organizationId`, or the literal
`__account__` for org-less events — with `lastSequence` + `lastHash`) for O(1)
per-chain tail lookup, plus the non-declarative SQL in
`prisma/migrations-extra/append_only.sql` (BEFORE-UPDATE/DELETE triggers on
`AuditEvent`, the `consent_record` template, and 008's recording-table triggers)
applied via a versioned migration. **No existing model is rewritten**; the
`Organization.auditEvents` back-relation already exists. See
[data-model.md](./data-model.md).

**Testing**: Vitest 4. API: black-box over a booted Nest app
(`apps/api/test/helpers.ts`) against the dev Postgres (`DATABASE_URL` →
`postgresql://videomeet:videomeet@localhost:5434/videomeet`). The integrity tests
exercise: chain append + verify-intact; **tamper simulation at the storage layer**
(a test-only raw write that bypasses the trigger via a transaction-local
`session_replication_role = replica`, then verify **detects** the break and
pinpoints sequence N); **DB append-only negatives** (an `UPDATE`/`DELETE` on an
`AuditEvent` row is refused — the trigger raises); **concurrent-append**
(N parallel `record()` calls in one org → exactly one fork-free, gap-free chain);
**transactional atomicity** (a rolled-back caller txn leaves no event / no gap); an
**emit-through-hardened-store** integration test driving representative 001/003/008
flows and asserting each event carries sequence+prevHash+hash and the org chain
verifies; **payload-scrub**; **redaction-by-role** (support sees metadata, the
crafted-request bypass still redacts, auditor write blocked on every surface,
default-deny); **filter/export + tenant-isolation**; **timeline** (multi-feature
session, equal-timestamp ordering); **evidence-pack** (seam-completeness,
verification-included, redaction, tenant isolation); **attribution survives
erasure**. Web/admin: Vitest + @testing-library/react, HTTP mocked with MSW from
the OpenAPI contract; the explorer, timeline, redacted support view, and pack export
tested with no live backend. The TEST gate runs package suites **sequentially**
(`pnpm -r --workspace-concurrency=1 test`).

**Target Platform**: Linux server (NestJS API, in-region AWS Mumbai per DPDP);
modern browsers for `apps/admin` (internal compliance console). `apps/web`
unaffected (no participant-facing audit surface); `apps/mobile` deferred.

**Project Type**: Web application — monorepo (`apps/api` backend + `apps/admin`
internal frontend; `packages/database`, `packages/api-client`, `packages/shared`).

**Performance Goals**: Audit append adds **one advisory-lock acquisition + one
tail-row read + one insert** to the caller's existing transaction (sub-millisecond
lock contention only among concurrent writers **of the same org**; different orgs
never contend). Verification is **streamed/bounded** (a keyset-paged re-walk, a
bounded working set regardless of chain length) so an org with a long history is
verifiable without exhausting memory. Explorer/timeline queries are index-backed
(`(organizationId, createdAt desc)`, `(organizationId, sequence)`,
`(targetType, targetId)`) and cursor-paginated. Evidence-pack composition for a
large session is bounded (paged timeline assembly); a heavy-session async job
(BullMQ) is a designed-for V2 escalation, **not** built tonight (recorded under
Deferred dependencies).

**Constraints**: `any` prohibited; every boundary runtime-validated; tenant
scoping at the data-access layer (the request-scoped `TenantPrismaService`, never
hand-rolled in handlers); default-deny on permission/redaction ambiguity with an
audit event; the `AuditPort` contract is **frozen** while hardening (Article XI);
the audit log is **independent** of Pino operational logs (Article XIV); migrations
are the source of truth (Article XVI); all viewer-facing strings i18n (en + hi),
WCAG 2.2 AA on the admin audit surfaces.

**Scale/Scope**: Single in-region deployment. The audit log is the
highest-volume trust table (every feature writes to it); the chain is **per
organization** so volume and verification scale per tenant. Six fixed roles
(001) consumed as-is; "support" is a **redaction profile**, not a 7th role.

## Constitution Check

*GATE: evaluated before Phase 0 and re-affirmed after Phase 1 design (below).*

| Article | Verdict | How this plan complies |
|---|---|---|
| **I — Security by Default** | PASS | The audit log is the security backbone; this feature makes it tamper-evident (hash chain), in-band-immutable (DB triggers), and verifiable. No insecure default; the append-only enforcement is on by construction. |
| **II — Niche-Aware UX** | PASS (n/a to model) | The audit model is identical across verticals (recorded Assumption); niche awareness lives in emitting features + i18n, not the integrity mechanism. Admin audit strings are i18n keys. |
| **III — Low-Friction Joining** | PASS (n/a) | No participant-facing surface; the audit/evidence surfaces are internal (admin) only. |
| **IV — Compliance Posture First** | PASS | This **is** the DPDP/HIPAA/GDPR evidence mechanism: tamper-evident log + exportable evidence pack, in-region. Attribution survives erasure (pseudonymous ref). Audit-log retention defaults to "retain" (legal-hold-aware), value seamed to 014. |
| **V — Workflow Over Bloat** | PASS | Every surface proves compliance (Article V (c)): the explorer answers "who did X", the timeline reconstructs a session, the pack is the auditor deliverable. No speculative analytics (that is 018). |
| **VI — Least Privilege & Separation of Duties** | PASS | `audit:read` gates every read (Owner/Admin/Auditor, already defined). AUDITOR holds **no** mutating permission (existing `MUTATING_PERMISSIONS` invariant) and there is **no** audit-write route at all → auditor read-onlyness is structural. Field-level redaction is default-deny: ambiguous → hidden for the lower-privilege viewer. "Support" is a redaction profile, not a new role (keeps the fixed six-role guarantee). |
| **VII — Multi-Tenant Isolation** | PASS | Every read surface (explorer, timeline, verify, pack) goes through the request-scoped `TenantPrismaService` — another org's events are unreachable by construction. Each org has its **own** chain; verification of one org's chain never reads another's. |
| **VIII — Privacy & Consent Append-Only** | PASS | This feature **provides** the append-only DB-enforcement template for `consent_record` (012's table) so consent records inherit identical immutability — the constitutional requirement that "consent records share the same append-only enforcement". |
| **IX — Data Minimization & Retention** | PASS | Payloads carry *that/who/when/what-changed* only; a defense-in-depth scrub strips secrets/tokens/bodies before write (an append-only log can't be redacted later). Audit-log retention has a defined policy: safe long "retain" default (the *defensible* default for the evidence of last resort), legal-hold-aware, value owned by 014; any retention action recorded. |
| **X — Server-Authoritative Scheduling** | PASS (seam) | This feature fires no schedule. The audit-retention sweep (later slice) and 008's retention sweeper are server-authoritative; legal hold overrides deletion and is audited. No client owns scheduling truth. |
| **XI — Contract-First API** | PASS | Read/filter/timeline/verify/export/pack endpoints are `@nestjs/swagger` → OpenAPI 3.1 → `@repo/api-client` (regenerated). The **`AuditPort` recording contract is unchanged** while hardening — emitters 001–008 do not change. No hand-written client types. |
| **XII — Idempotency & Safe Retries** | PASS | Append is naturally retry-safe (a new event = a new row; the chain only grows). Reads are idempotent. Invalid reads (unknown/foreign id) → typed 404; a malformed filter → typed 400. No silent coercion. |
| **XIII — Observability** | PASS | Every event records the **correlation id** (existing column) tying it to its request and siblings; the timeline uses it. Operational logs stay Pino-structured and **separate**. |
| **XIV — Tamper-Evident Audit Log** | PASS (**owned here**) | This feature delivers the article in full: append-only + **hash-chained** + **independent of operational logs** + **DB-enforced (cannot be edited/deleted in-band)** + **exportable as evidence**. Each entry records actor/action/target/timestamp/before-after/correlation. The 001 recorded exception ("hash-chain arrives with 009") is now **discharged**. |
| **XV — Tests Are Mandatory** | PASS | Audit is a named critical path: integrity, append-only-refusal, tamper-detection, concurrency, atomicity, redaction-bypass, tenant-isolation, emit-through-store, evidence-pack — all with negative cases (SC-001…SC-016 each map to a test). |
| **XVI — Reproducible Migrations & Builds** | PASS | Chain columns + `AuditChainHead` via a Prisma migration; the triggers live in `prisma/migrations-extra/append_only.sql` and are applied via the migration's `migration.sql` tail (the identity/lobby precedent) — reproducible from code in every environment. |
| **XVII — Type Safety & Boundary Validation** | PASS | Strict TS, no `any`; query/param DTOs validated by the global `ValidationPipe`; the canonical-content hashing and verification are fully typed; the chain columns are non-null with a typed genesis sentinel. |
| **XVIII — Quality Gates** | PASS | `pnpm -r typecheck && lint && build` + sequential `test` + `@repo/api-client generate` all green before merge. |
| **XIX — Generated Clients Only** | PASS | `apps/admin` consumes `@repo/api-client` only for every audit surface; no bespoke fetch. (The pack download is a typed JSON response from the API, not a presigned-URL side channel.) |
| **XX — Frontend Testing & Contract-Driven Mocks** | PASS | The explorer/timeline/redacted-view/pack-export have @testing-library/react tests; HTTP is MSW-mocked from the OpenAPI contract (single mock layer). |

**Initial Constitution Check: PASS** — no violations; no entry required in
Complexity Tracking. The only constitutional items carried as a **seam** (not a
violation) are consent-record append-only enforcement (this feature *authors* the
template; 012 *owns* the table) and the audit-log retention *value* (014) — both
recorded under Deferred dependencies, both consistent with the build order.

## Project Structure

### Documentation (this feature)

```text
specs/009-audit-logs/
├── plan.md              # This file
├── research.md          # Phase 0 — decisions for every clarify-focus item
├── data-model.md        # Phase 1 — AuditEvent chain columns + AuditChainHead + triggers
├── quickstart.md        # Phase 1 — exercise integrity, redaction, timeline, pack locally
├── contracts/           # Phase 1 — read/filter/timeline/verify/export/pack + errors
│   ├── README.md
│   ├── audit-explorer.md     # GET list/one (generalized) + filtered export
│   ├── audit-timeline.md     # GET per-session timeline
│   ├── audit-verify.md       # GET chain verification result
│   ├── evidence-pack.md      # GET one-click session evidence pack
│   └── errors.md             # typed error codes incl. 403/404 semantics
└── tasks.md             # Phase 2 — created by /speckit-tasks (NOT here)
```

### Source Code (repository root)

```text
packages/database/
├── prisma/schema.prisma                 # +sequence/prevHash/hash on AuditEvent; +AuditChainHead model (additive)
├── prisma/migrations-extra/append_only.sql   # BEFORE UPDATE/DELETE triggers: AuditEvent + consent_record template + 008 recording tables
└── prisma/migrations/<ts>_audit_hash_chain/migration.sql  # chain columns + AuditChainHead + the trigger block (Article XVI)

packages/shared/src/
└── audit.ts                             # UNCHANGED contract; +canonicalisation helper + genesis sentinel + chain types (no emitter change)

apps/api/src/audit/                      # UPGRADED in place (no parallel module)
├── audit.module.ts                      # +verification, redaction, timeline, evidence-pack providers + the generalized controllers
├── audit-recorder.service.ts            # +chain assignment (advisory lock + tail read + hash) inside the caller's txn
├── audit-events.repository.ts           # +createChained() (lock→tail→hash→insert→advance head); read helpers; still NO update/delete path
├── audit-chain.service.ts               # NEW — canonical(content)||prevHash hashing + verify(chainKey) streamed re-walk
├── audit-redaction.ts                   # NEW — viewer-role field-level redaction (support/auditor/admin), default-deny
├── audit-timeline.service.ts            # NEW — per-session chronological reconstruction (correlation + sequence tiebreak)
├── evidence-pack.service.ts             # NEW — compose timeline + recording metadata (008) + seams (010/012) + verify result
├── audit-events.controller.ts           # generalized: list/one over the WHOLE catalog + session/room filter + export
├── audit-timeline.controller.ts         # NEW — GET .../sessions/:sessionRef/timeline
├── audit-verify.controller.ts           # NEW — GET .../audit/verify
├── evidence-pack.controller.ts          # NEW — GET .../sessions/:sessionRef/evidence-pack
├── dto/audit-events.dto.ts              # +session/room filter, export, timeline, verify, pack DTOs
└── (existing per-feature event catalogs: identity-access/meeting/lobby/media/screen-share/chat/breakout/recording-events.ts — UNCHANGED)

apps/admin/src/
├── pages/audit/index.tsx                # extend: +session/type/date filters, export button (existing explorer)
├── pages/audit/timeline.tsx             # NEW — session timeline view (chronological, accessible, redaction-aware)
├── pages/audit/evidence-pack.tsx        # NEW — one-click pack export + verification-status display
├── components/audit-event-list.tsx      # extend rendering (redaction-aware badges)
├── hooks/use-audit.ts                   # NEW — TanStack Query hooks (list/timeline/verify/export/pack) over @repo/api-client
├── locales/{en,hi}.ts                   # +audit.timeline / audit.verify / audit.pack / audit.redacted keys
└── test/msw.ts                          # +handlers for the new audit endpoints (generated-contract-driven)
```

**Structure Decision**: Web-application monorepo. The audit backbone is hardened
**in place** in the existing `apps/api/src/audit/` module (Article XIV — one audit
store, no fork) and the existing `apps/admin/src/pages/audit/` surface is extended;
new files are added beside the existing ones following the 008 sibling-service
convention. No participant `apps/web` work (the audit surface is internal). This is
the established layout — no new top-level structure is introduced.

## Deferred dependencies

These capabilities are owned by **higher-numbered** features not yet built. This
feature depends on a **port / seam with a safe default** and records the seam here
(build-order rule). Where this feature **owns** a capability earlier features
stubbed, it delivers the real implementation now (see "Owned here" below).

| Seam | Owner | This feature's safe default now | Hardened when owner lands |
|---|---|---|---|
| **Consent-record append-only enforcement** | **012** | Authors the **identical** BEFORE-UPDATE/DELETE trigger **template** for the `consent_record` table (against the agreed shape) in `append_only.sql`, guarded so it applies only **if the table exists** (`DO $$ … IF to_regclass('public.consent_record') IS NOT NULL …`). | 012 creates the `consent_record` table → the template's trigger binds; consent acceptances populate the evidence-pack consent seam. 012 owns consent content/capture. |
| **File-access evidence-pack portion** | **010** | The evidence pack includes a `fileAccess` **section that is present-but-empty** (a seam), so the pack shape is final now. Any file-access event 010 emits through the unchanged `AuditPort` is already hash-chained by this feature. | 010 emits `file.*` audit actions (added to the taxonomy) → the pack's `fileAccess` section populates with no pack reshape. |
| **Audit-log retention value & legal-hold administration** | **014** | An `AuditRetentionPort` (defined here) returns a **safe long "retain"** policy by default; nothing auto-deletes the audit trail. Any audit-retention action is itself recorded. | 014 supplies the retention/hold **value** and the admin UI; this feature consumes it through the port (legal-hold-aware). |
| **Session-timeline ↔ attendance context** | **013** | This feature emits and serves the **per-session timeline** over the audit events (its own surface). | 013 owns attendance/participation **analytics** over the same events; it consumes the timeline/source, it does not reshape it. |
| **Heavy-session evidence-pack async job** | (this feature, V2) | Synchronous bounded composition now (paged assembly). | A BullMQ job for very large sessions is designed-for (the pack is composed server-side and streamable); not built tonight. |
| **External anchoring / pack signing / PDF certificate** | (this feature, V2) | The chain head + the pack format are designed so anchoring/signing/PDF can be added without reshape; the pack's integrity at V1 is the included **chain-verification result** + the verifiable chain. | Not built (out of scope MVP/V1 per spec). |

**Owned here (stubs/ports earlier features bound to are replaced with the real
implementation, with a test proving the flow):**

- The **audit hash-chain store** itself: features 001–008's `AuditPort` /
  `AuditRecorder` previously wrote append-only **by convention**; this feature makes
  the recorder assign chain fields under the advisory lock and persist them. An
  **emit-through-hardened-store** integration test (SC-005) drives representative
  001 (identity), 003 (admission), and 008 (recording) events through the
  **unchanged** interface and asserts each lands with `sequence`+`prevHash`+`hash`
  and the org chain verifies intact — proving the upgrade is real and there is
  **exactly one** store (SC-005, FR-017).
- The **DB append-only triggers**: the by-convention guarantee (no code path
  mutates) is upgraded to the DB guarantee (the database refuses), including 008's
  recording tables whose triggers the placeholder explicitly deferred to 009.

## Phase 0 — Research

See [research.md](./research.md). It resolves every `/speckit.clarify` focus item
(C1 event taxonomy/canonical schema, C2 tamper-evidence mechanism + verification,
C3 redaction by role, C4 evidence-pack contents/format/signing, C5 audit-log
retention + legal-hold) plus the implementation decisions the hardening forces
(R-A canonicalisation of content for the hash, R-B serialization mechanism —
advisory-xact-lock vs sequence, R-C account-level / org-less chain, R-D storage-layer
tamper *simulation* for the test, R-E redaction enforcement point, R-F evidence-pack
composition + seams, R-G "support" as a profile not a role, R-H verification
streaming/bounding). Each entry is Decision / Rationale / Alternatives considered.

## Phase 1 — Design & Contracts

- **Data model** ([data-model.md](./data-model.md)): the additive `AuditEvent`
  chain columns (`sequence`, `prevHash`, `hash`) with the genesis sentinel + the
  `AuditChainHead` bookkeeping table + the canonical-content definition + the
  trigger SQL (audit table, `consent_record` template, 008 recording tables),
  indexes, and tenant scoping.
- **Contracts** ([contracts/](./contracts/)): the read/evidence HTTP surface
  (OpenAPI-first) — generalized explorer list/one + session/room filter + export;
  per-session timeline; chain verification; one-click evidence pack — with request/
  response DTO shapes, the redaction contract, and typed error codes incl. 403
  (default-deny / auditor write / non-permitted role), 404 (tenant isolation). A
  detected chain break surfaced on verify/pack is a **result**, not an HTTP error
  (the pack/verify still return 200 with `intact:false` + the break point). The
  **write side stays interface-only** — there is deliberately **no**
  `POST/PATCH/DELETE` under `/audit/**`.
- **Quickstart** ([quickstart.md](./quickstart.md)): how to apply the migration,
  emit events, verify a chain, attempt (and observe the DB refuse) an in-band edit,
  simulate a storage-layer tamper and watch verification pinpoint it, view a session
  timeline, exercise redaction by role, and export an evidence pack — locally.
- **Agent context**: the managed plan reference in `CLAUDE.md` is updated to point
  at this plan (Phase 1 step).

**Post-Design Constitution Re-Check: PASS.** The design introduces no new violation:
the store is upgraded **in place** (one store — Articles XIV/VII), the interface is
**frozen** (Article XI), persistence is **additive** with migration-sourced triggers
(Article XVI), redaction is **default-deny** at the data-access layer (Article VI),
every surface is **tenant-scoped** (Article VII), the auditor remains **write-free**
by absence of routes (Article VI), and tests cover every SC including the negative
integrity/redaction/isolation paths (Article XV). No `any`, all boundaries validated
(Article XVII). Complexity Tracking remains empty.

## Complexity Tracking

> No Constitution violations — this section is intentionally empty.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| (none) | — | — |
