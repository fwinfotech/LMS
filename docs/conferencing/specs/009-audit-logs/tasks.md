# Tasks: Audit Logs & Compliance Evidence

**Input**: Design documents from `specs/009-audit-logs/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/README.md), [quickstart.md](./quickstart.md)
**Branch**: `009-audit-logs`

**Tests**: INCLUDED and mandatory — Constitution Article XV makes automated tests covering every acceptance
criterion non-optional, and this feature **is** a named critical path (plan Constitution Check XV; SC-001…SC-016
each map to a test). The template's "tests optional" rule is overridden. The highest-coverage critical paths carry
**negatives**: **(a)** the **per-organization hash chain + tamper detection** (each event carries
`sequence`+`prevHash`+`hash`=`sha256(canonical(content)||prevHash)`; an unaltered chain verifies **intact**; a
**storage-layer tamper** — content edited / row deleted / two rows reordered, simulated by a test-only
`SET LOCAL session_replication_role='replica'` that bypasses the trigger — is **detected** and the **first** broken
sequence pinpointed; an **independent second org** still verifies intact, SC-001/SC-012/FR-001/FR-002/FR-010/FR-011);
**(b)** the **DB-enforced append-only** (a normal `UPDATE`/`DELETE` of an `AuditEvent` row — through Prisma or raw,
**without** the replica escape — is **refused**: the trigger raises, the row is unchanged and present; and there is
**no** application code path that updates or deletes an audit event, SC-002/FR-006/FR-007); **(c)** the
**serialized-append concurrency** guarantee (N parallel `record()` calls in one org produce **exactly one**
fork-free, gap-free chain — unique strictly-monotonic sequences, correct `prevHash` linkage, SC-004/FR-003);
**(d)** **transactional atomicity** (a rolled-back caller txn leaves **no** event / no sequence / no head advance /
no gap; a committed one always has its event, SC-006/FR-005); **(e)** **emit-through-hardened-store** (representative
**001 identity / 003 admission / 008 recording** events driven through the **unchanged** `AuditRecorder` each land
with `sequence`+`prevHash`+`hash` and the org chain verifies — proving the earlier features now flow through the
hardened store and there is **exactly one** store, SC-005/FR-014/FR-017); and **(f)** **field-level redaction by
viewer role** (a **support** profile sees event/timeline/pack **metadata** but **never** message bodies / file
contents / recording media; a **crafted request** for a redacted field still omits it; an **auditor** can read every
surface but **no write route exists**; ambiguous fields **default to hidden**, SC-009/FR-022/FR-023/FR-024). Plus
the **payload scrub** (a forbidden key is stripped before write, SC-010/FR-016), the **filter/export + tenant
isolation** (exactly the matching events, stable pagination, faithful export, another org sees none,
SC-007/SC-013/FR-018/FR-019/FR-021/FR-030), the **timeline** (chronological single-narrative, only that session's
events, deterministic on equal timestamps, SC-008/FR-020), the **evidence pack** (one-click; timeline + recording
metadata/`contentHash`/access trail + empty `fileAccess`/`consent` seams + the verification result; auditor read-only;
another org → 404, SC-011/FR-025/FR-026/FR-027/FR-028), and **attribution survives erasure** (SC-016/FR-029). Within
each user-story phase the API test tasks come **first** and MUST fail before the implementation tasks make them pass.
The pure tests (the canonicaliser determinism, the hash formula, the genesis sentinel) are **unit** tests (no HTTP,
no DB); everything else is integration over a booted Nest app (the 001–008 `apps/api/test/helpers.ts` pattern) against
the dev Postgres (`DATABASE_URL` → `postgresql://videomeet:videomeet@localhost:5434/videomeet`). No live SFU / Redis /
cloud is needed — this feature has no external adapter (the advisory lock is plain SQL via Prisma, `sha256` is built-in
`node:crypto`). The TEST gate runs package suites **sequentially** (`pnpm -r --workspace-concurrency=1 test`).

**Organization**: Tasks are grouped by user story (US1–US7 from spec.md) so each story is an independently
implementable, independently testable increment. **This feature is an IN-PLACE UPGRADE of the existing
`apps/api/src/audit/` module** (feature-specific standing decision, Article XIV: **do NOT create a parallel audit
store** — UPGRADE the existing `AuditEvent` table + `AuditRecorder`/`AuditPort` feature 001 established). It **REUSES
— does not duplicate**: the existing `AuditRecorder` / `AuditEventsRepository` (extended with chain assignment under
an advisory lock; **no update/delete path is ever added** — the repository stays append+read), the existing
`AuditEventsController` (generalized from the identity-only `/audit/identity-events` list to the cross-feature
`/audit/events` explorer + the new timeline/verify/pack controllers), the existing per-feature audit catalogs in
`packages/shared/src/audit.ts` (the `AuditPort` contract is **frozen** — emitters 001–008 do **not** change), the
`@OrgScoped` + `@RequirePermission('audit:read')` + `TenantPrismaService` pattern (every read surface — another org
is `NOT_FOUND` by construction, Article VII), the existing `AuditEventViewDto` + `enrich()` actor/target/erasure
resolution, the `AppException` typed-error envelope + `CursorPaginationQueryDto`, Node's built-in `crypto`
(`createHash('sha256')`, no new dependency), the existing `apps/admin/src/pages/audit/` explorer + the
`AuditEventItems` list component (extended, not replaced), and the `apps/admin` MSW + `@repo/api-client` test layer.
New persistence is **three additive columns** on `AuditEvent` (`sequence`/`prevHash`/`hash`) + one tiny
`AuditChainHead` bookkeeping table + the append-only **trigger SQL** in `prisma/migrations-extra/append_only.sql`
(the audit table, the `consent_record` template for 012, and 008's recording-table triggers the placeholder deferred
to 009) — **no feature-001…008 model is rewritten**. Frontend is **`apps/admin` only** (the auditor/compliance/support
surface is internal — there is **no** participant-`apps/web` audit surface).

**This feature OWNS the audit backbone (Article XIV) and HARDENS the storage 001–008 already write to.** Per the
orchestrator's owned-capability rule it **REPLACES the by-convention store with the real one**: features 001–008's
`AuditPort` / `AuditRecorder` previously wrote append-only **by convention**; this feature makes the recorder assign
chain fields under the advisory lock + persist them and DB-harden append-only — proven by the **emit-through-hardened-
store** test (T028, US3) that drives representative 001/003/008 events through the **unchanged** interface and asserts
each lands hash-chained and the chain verifies (SC-005/FR-017). It also **delivers 008's deferred recording-table
triggers** (the placeholder marker in `append_only.sql` says "trigger authored by 009"). The **write side stays
interface-only** — there is deliberately **no** `POST/PATCH/DELETE` under `/audit/**`, which is what makes Auditor
read-onlyness **structural** (FR-024).

## Format: `[ID] [P?] [Story?] Description with exact file path`

- **[P]**: parallelizable — different files, no dependency on an incomplete task
- **[Story]**: US1–US7 — present only on user-story phase tasks; Setup / Foundational / Frontend-consolidation /
  Polish carry none (per the checklist format), except the consolidated frontend tasks which are tagged by the story
  whose surface they implement
- Ordering rule (binding, from the orchestrator + Articles XI/XIX): backend tasks → emit OpenAPI + regenerate
  `@repo/api-client` → frontend tasks. The read/evidence endpoints land across the backend phases; the client is
  regenerated **once** after the last contract-changing backend phase (US7) so the admin surfaces consume a stable
  contract. The recorder/chain hardening (Foundational, US1–US3) changes **no** HTTP contract (the `AuditPort` is a
  TypeScript interface, not a route) — it carries no client-regen step.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Add the feature's scaffolding. **No new runtime dependency is introduced** — `sha256` is built-in
`node:crypto`, the per-organization advisory lock is plain SQL through Prisma `$executeRaw`, and the read/evidence
surfaces reuse the existing NestJS + `@nestjs/swagger` + `@repo/api-client` + MSW stack from 001–008. No behavior
changes here.

- [X] T001 [P] Add the feature-009 env var to `apps/api/.env.example` with a safe default documented per quickstart §2: `AUDIT_RETENTION_DEFAULT=retain` (the safe long "retain" default for the audit log's own retention — the audit trail is the longest-retained data class and is **not** auto-deleted by default; the retention/hold **value** is owned by feature 014 and consumed via the `AuditRetentionPort` seam, FR-032). It has a safe default so dev/test work with none set, exactly as 001–008. No other env var is required (the advisory lock and `sha256` need none).
- [X] T002 [P] Extend the Zod env loader in `apps/api/src/config/env.ts`: add `AUDIT_RETENTION_DEFAULT` to `envSchema` (`z.enum(['retain']).default('retain')` — a one-value enum today; 014 will widen it without reshaping this feature, FR-032), add the matching `readonly auditRetentionDefault: 'retain'` field to the `ApiEnv` interface, and the matching entry to the `loadApiEnv` mapping. Fail fast on a malformed value (the boundary-validation rule, Article XVII). Reuse the existing config shape — introduce no new secret type.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The hardened audit backbone itself — the additive chain columns + `AuditChainHead` (additive Prisma
schema + migration, timestamped **after** 008's `recording` migration), the **DB-enforced append-only triggers**
(the audit table + the `consent_record` template for 012 + 008's deferred recording-table triggers, authored in
`prisma/migrations-extra/append_only.sql` and applied via the migration's `migration.sql` tail — Article XVI), the
shared **canonicalisation helper + genesis sentinel + chain types** (the `AuditPort` contract stays frozen), the
**recorder/repository chain assignment** under the per-organization advisory lock (the upgrade of the existing
append-only-by-convention store — **the single audit store, no fork**), the **chain-verification service**, the
**viewer-role redaction layer**, and the **`AuditRetentionPort`** seam (014). Per the tasks note ("Sequence the
`AuditService` port + hash-chain + append-only triggers first — other features depend on it") and the plan's
Structure Decision this blocks **every** user story: no read/evidence/timeline/pack/redaction surface can be built
until the chain, the triggers, and the verification routine exist.

**⚠️ CRITICAL**: No user-story work can begin until this phase is complete.

### Database layer (`packages/database`)

- [X] T003 Add the three additive hash-chain columns to the existing `AuditEvent` model in `packages/database/prisma/schema.prisma` (additive — **no existing column is rewritten**, no relation is dropped) in a clearly-headed "Feature 009 — per-organization append-only hash chain" sub-block exactly per [data-model.md](./data-model.md) §1: `sequence Int` (the strictly-monotonic per-chain position), `prevHash String` (the prior event's hash; the genesis sentinel for sequence 1 — NOT NULL so hashing has no null branch), `hash String` (`sha256(canonical(content) || prevHash)`, hex); add `@@unique([organizationId, sequence])` (the belt-and-suspenders structural anti-fork guard) and `@@index([organizationId, sequence])` (the per-chain ordered re-walk for verification + the deterministic timeline tiebreak). Leave every existing field/index unchanged (`@@index([organizationId, createdAt(sort: Desc)])`, `@@index([actorAccountId])`, `@@index([targetType, targetId])` stay). Additive only.
- [X] T004 Add the new `AuditChainHead` model to `packages/database/prisma/schema.prisma` per data-model.md §2 (additive bookkeeping; **not** a second audit store — it holds no event content): `chainKey String @id` (an Organization id, or the literal `'__account__'` for org-less account events), `lastSequence Int @default(0)` (next = lastSequence + 1), `lastHash String` (the last event's hash → the next event's prevHash; the genesis sentinel until the first append), `updatedAt DateTime @updatedAt`. It caches both the next sequence and the prior hash so an append is one head read (under the lock) + one insert + one head update — no `MAX(sequence)` scan. It is **infrastructure** (never exposed on a read surface; never read cross-tenant — keyed by the event's own chain).
- [X] T005 Create and apply the migration: `pnpm --filter @repo/database migrate:dev -- --name audit_hash_chain` (filed with a timestamp prefix that sorts **after** the 008 `recording` migration `20260612020000_recording` — e.g. **`20260612030000_audit_hash_chain`** — so a fresh `prisma migrate deploy` of all migrations in order succeeds; the audit triggers reference `AuditEvent` (001) and the recording triggers reference 008's `Recording`/`RecordingLifecycleEvent`/`RecordingAccessEvent` tables, which must already exist). The migration adds `AuditEvent.sequence/prevHash/hash` + the `@@unique`/`@@index` + the `AuditChainHead` table. Then **append the trigger + structural-index + consent-template + recording-table block** from `migrations-extra/append_only.sql` (T006) into the generated migration's `migration.sql` **tail** (the established mechanism — the non-declarative SQL is the source of truth and is pasted into the migration so `migrate deploy` reproduces it, Article XVI), and regenerate the client (`postinstall` / `pnpm --filter @repo/database db:generate`). Verify with a **fresh-DB** `prisma migrate deploy` of all migrations in order (not just `migrate status` against the dev DB, which can hide an ordering defect when 001–008 tables were created out-of-band during overlapping development) (depends on T004, T006).
- [X] T006 Author the real append-only enforcement SQL in `packages/database/prisma/migrations-extra/append_only.sql` (the reserved placeholder — **append only; never edit a shipped statement**) per data-model.md §4, replacing the forward-marker comments with the live statements: (1) the shared `audit_append_only()` plpgsql trigger function that `RAISE EXCEPTION 'AuditEvent is append-only (feature 009): % refused', TG_OP`; (2) `audit_event_no_update BEFORE UPDATE` + `audit_event_no_delete BEFORE DELETE` triggers on `"AuditEvent"` (FR-006/FR-007; US2 — INSERT + SELECT remain permitted); (3) the optional structural anti-fork unique index `audit_event_chain_seq ON "AuditEvent" (COALESCE("organizationId",'__account__'), "sequence")` extending the guard to the org-less `__account__` chain (R-B/R-C); (4) the **`consent_record` template** — the **same** function bound by `consent_record_no_update`/`consent_record_no_delete` triggers, wrapped in a `DO $$ … IF to_regclass('public.consent_record') IS NOT NULL …` guard so it is a **no-op until feature 012 creates that table** and binds automatically thereafter (FR-008; US2-AS4); (5) **008's deferred recording-table triggers** (the placeholder marker "trigger authored by 009"): a dedicated trigger fn that refuses **any** `DELETE` on `"Recording"` and refuses `UPDATE` of `contentHash`/`integrityVerifiedAt`/`integrityMismatch` **once `contentHash` is set** while still allowing legitimate `status`/`retention`/`legalHold` writes, plus unconditional `BEFORE UPDATE OR DELETE` append-only triggers on `"RecordingLifecycleEvent"` and `"RecordingAccessEvent"`. The audit-table + recording triggers are unconditional; the consent template is `to_regclass`-guarded. These exact statements are the source of truth pasted into T005's `migration.sql` tail.
- [X] T007 [P] Confirm `AuditChainHead` does **not** need tenant-extension registration: it is recorder-only infrastructure addressed by `chainKey` under the advisory lock and is **never** read through `TenantPrismaService` (data-model.md §2 "Tenant scoping"). Add an explanatory comment in `packages/database/src/tenant.ts` (the `TENANT_OWNED_MODELS` block) stating `AuditChainHead` is intentionally **excluded** (infra, keyed by chain, never cross-tenant) so a future reader does not "fix" it by adding it; re-export the new `AuditChainHead` model type from `packages/database/src/index.ts` under a "Feature 009 — audit hash chain" block (`type AuditChainHead`). `AuditEvent` is already tenant-registered (001) — it is **not** re-registered (the new columns ride the existing registration).

### Shared package (`packages/shared`)

- [X] T008 [P] Extend `packages/shared/src/audit.ts` (the **frozen** `AuditPort` contract — emitters do **not** change) with the chain primitives a future external verifier must share, per data-model.md §3: export `AUDIT_CHAIN_GENESIS` (the fixed 64-hex `prevHash` sentinel for sequence 1 — e.g. all-zeroes) and `ACCOUNT_CHAIN_KEY = '__account__'` (the org-less chain key, R-C); a `stableStringify(value): string` canonicaliser (JSON with **recursively lexicographically-sorted object keys**, explicit `null`s, no insignificant whitespace, arrays in order) and a `canonicalAuditContent(content)` helper that builds the exact hashed tuple from data-model.md §3 (`organizationId ?? '__account__'`, `actorType`, `actorAccountId ?? null`, `actorGuestId ?? null`, `action`, `targetType ?? null`, `targetId ?? null`, `oldValue ?? null` post-scrub, `newValue ?? null` post-scrub, `correlationId`, `createdAt.toISOString()` fixed ms, `sequence`, `prevHash`); and a `computeAuditHash(content, prevHash): string` that implements the standing-decision formula **`sha256(canonical(content) || prevHash)`** exactly per [data-model.md](./data-model.md) §3 — i.e. **concatenate** the canonical string and the prevHash into one buffer and hash **once**: `createHash('sha256').update(stableStringify(canonicalAuditContent(content)) + prevHash).digest('hex')` (the single-concatenation form — NOT two separate `.update()` calls, which is a different digest). The external verifier (T015) and the unit test (T010) recompute with this exact form. **Do NOT** change `AuditEventInput` / `AuditPort` (the contract is frozen, Article XI; the chain fields are assigned by the recorder, not supplied by emitters). Add the `AuditChainVerificationResult` type (`{ chainScope: 'ORGANIZATION'; organizationId: string | null; intact: boolean; brokenAtSequence?: number; reason?: 'HASH_MISMATCH' | 'PREV_HASH_MISMATCH' | 'SEQUENCE_GAP'; lastVerifiedSequence: number; checkedAt: string }`) for the API + a future external verifier to share. **Also add the two system-emitted taxonomy actions this feature itself records** — `audit.verification_ran` and `audit.chain_break_detected` — to the catalog here (this is the **single** place they are defined; the recorder allowlist (`KNOWN_ACTIONS`) picks them up so the verification-finding event T015 records passes the taxonomy check). T015 and T030 **consume** these — they do not re-declare them.
- [X] T009 [P] Confirm the new chain exports surface from the barrel `packages/shared/src/index.ts` (alongside the already-exported `IDENTITY_ACCESS_ACTIONS`/…/`RECORDING_ACTIONS`/`AuditEventInput`/`AuditPort`): `AUDIT_CHAIN_GENESIS`, `ACCOUNT_CHAIN_KEY`, `stableStringify`, `canonicalAuditContent`, `computeAuditHash`, `type AuditChainVerificationResult`; then confirm `pnpm --filter @repo/shared typecheck` stays green. This is the single place the canonicalisation rule + the genesis/account constants live — the API recorder/verifier (T012/T013) consume them, they are not re-derived ad hoc.
- [X] T010 [P] Unit test `packages/shared/src/audit.test.ts` (PURE, no HTTP/DB — the canonicalisation + hash contract): assert `stableStringify` produces **identical** output for the same object regardless of key insertion order and recurses into nested objects/arrays (a reorder of input keys yields the same string); assert `computeAuditHash` is deterministic and **changes** when any hashed field changes (a different `sequence`, a different `prevHash`, an edited `newValue`, a changed `createdAt`) — pinning that a content edit OR a reorder breaks the hash (the tamper-evidence basis, SC-001); assert the genesis sentinel `AUDIT_CHAIN_GENESIS` is a 64-hex constant and `ACCOUNT_CHAIN_KEY === '__account__'`; assert the canonical tuple includes `sequence` and `prevHash` (so a reorder is detectable) and **excludes** any field not in the data-model.md §3 list (depends on T008).

### API foundation — recorder/repository chain assignment, verification, redaction, retention seam (`apps/api`)

- [X] T011 [P] [chain-assignment test FIRST] Integration test `apps/api/test/audit-hash-chain.spec.ts` (CRITICAL PATH (a), SC-001/SC-004/SC-006, FR-001…FR-005) — write FIRST, must fail before T012/T013. **Append + verify-intact (US1-AS1/AS2)**: record a sequence of events for one org through the `AuditRecorder`; assert each persisted `AuditEvent` carries a strictly-monotonic `sequence` (1, 2, 3 …), a `prevHash` equal to the prior event's `hash` (genesis sentinel at sequence 1), and a `hash` equal to `computeAuditHash(content, prevHash)` (recompute from the stored row and compare) — a continuous chain. **Genesis (US1-AS / Edge "Genesis")**: the first event's `prevHash === AUDIT_CHAIN_GENESIS` and verification does **not** flag it. **Concurrency — no fork/gap (US1 Edge, SC-004/FR-003)**: fire N (e.g. 20) parallel `record()` calls for the **same** org from independent promises; assert the resulting chain has **unique** sequences 1..N (no duplicate, no gap) and every `prevHash` links to the immediately-preceding committed event (exactly one well-ordered chain — the advisory lock serialized the appends). **Transactional atomicity (SC-006/FR-005)**: inside a caller transaction that is then **rolled back**, call `record(event, tx)`; assert **no** `AuditEvent` row exists, the `AuditChainHead.lastSequence` did **not** advance, and there is **no** sequence gap; a committed sibling always has its event. **Org-less chain (R-C)**: an account-level event (no org) lands on the `__account__` chain with its own monotonic sequence and never appears on an org chain.
- [X] T012 [P] Upgrade `apps/api/src/audit/audit-events.repository.ts` to assign chain fields on append (the in-place upgrade of the append-only-by-convention repository — **still CREATE + READ only; NO update/delete path is added**): add `createChained(event, tx)` (or fold into the existing `create`) that, inside the caller's transaction, (1) takes the per-chain serialization lock `SELECT pg_advisory_xact_lock(hashtext($chainKey))` via Prisma `$executeRaw` (the lock is released automatically at txn commit/rollback — R-B), where `chainKey = event.organizationId ?? ACCOUNT_CHAIN_KEY`; (2) reads-or-creates the `AuditChainHead` for `chainKey` (the O(1) tail — `lastSequence`, `lastHash`); (3) computes `sequence = lastSequence + 1`, `prevHash = lastHash` (or `AUDIT_CHAIN_GENESIS` when the head is fresh), and `hash = computeAuditHash({ …event, sequence, prevHash }, prevHash)` via the shared helpers (T008); (4) inserts the `AuditEvent` with the three chain columns; (5) advances the head (`lastSequence = sequence`, `lastHash = hash`) — all in the **same** transaction so a rollback leaves no event and no head advance (T011's atomicity case). Keep the existing read helper `findByTarget`. **Never** add an `update`/`delete` method (the structural no-mutation guarantee, FR-007). Document that the head is derivable by re-walk and is reconciled by verification (depends on T008, T004).
- [X] T013 [P] Wire chain assignment through the recorder in `apps/api/src/audit/audit-recorder.service.ts` (the `AuditPort` implementation — **contract unchanged**, FR-014): the existing `record(event, tx)` already validates the action against `KNOWN_ACTIONS`, scrubs forbidden keys (`scrub()`), and resolves `organizationId`; route the final persist through the repository's `createChained` (T012) so every event 001–008 already emits is now hash-chained **without** the emitter changing. Keep the forbidden-key scrub **before** the canonical hash is computed (so the hash is over the post-scrub content — data-model.md §3; SC-010). The recorder must still join the caller's `tx` when supplied (atomic commit with the state change, FR-005). No new public method; the seam features 001–008 bound to is now the real hardened store (the owned-capability replacement, SC-005/FR-017) (depends on T012).
- [X] T014 [P] [verification test FIRST] Integration test `apps/api/test/audit-chain-verification.spec.ts` (CRITICAL PATH (a), SC-001/SC-012, FR-010/FR-011/FR-012) — write FIRST, must fail before T015. **Intact (US1-AS2)**: an unaltered org chain → `verify(chainKey)` reports `intact: true` + `lastVerifiedSequence`. **Content-edit tamper (US1-AS3)**: in a **test-only** txn, `SET LOCAL session_replication_role = 'replica'` (bypasses the BEFORE-UPDATE trigger), `UPDATE` one event's `action`/`newValue`; `verify` → `intact: false`, `brokenAtSequence` = that event's sequence, `reason: 'HASH_MISMATCH'`, `lastVerifiedSequence` = the prior sequence; every event after it is part of the broken segment. **Deletion/reorder tamper (US1-AS4)**: with the replica escape, delete a mid-chain row (→ `SEQUENCE_GAP`) and, separately, swap two rows' sequences (→ `PREV_HASH_MISMATCH`); each is detected at the **first** broken sequence. **Cross-tenant isolation of integrity (US1-AS5/SC-013, FR-002)**: tamper org A's chain; `verify` for an **independent** org B still reports `intact: true`. **Recorded finding (US1-AS6/SC-012, FR-011)**: a detected break causes a `system` audit event noting org + break sequence + `checkedAt` to be appended (the one place the system writes as a side effect of a read) — assert it is present and the finding is surfaced, not swallowed. **Large/bounded (FR-012)**: verification of a long chain completes via a keyset-paged re-walk (assert it does not load the whole chain at once — a bounded working set).
- [X] T015 Create `apps/api/src/audit/audit-chain.service.ts` (NEW — the verification routine, FR-010…FR-012): `verify(chainKey, { from?, to? }): Promise<AuditChainVerificationResult>` re-walks the chain in `sequence` order via **keyset/cursor paging** (bounded working set — never the whole chain in memory, R-H), recomputing each row's `hash` from its canonical content + the prior `hash` (the shared `computeAuditHash`, T008) and checking: the recomputed hash equals the stored `hash` (else `HASH_MISMATCH`), the row's `prevHash` equals the actual prior event's `hash` (else `PREV_HASH_MISMATCH`), and the sequence is contiguous (else `SEQUENCE_GAP`); it reports `intact: true` + `lastVerifiedSequence`, or `intact: false` + the **first** `brokenAtSequence` + `reason` + the `lastVerifiedSequence` before the break (every later event is the broken segment). Genesis (`prevHash === AUDIT_CHAIN_GENESIS` at sequence 1) is **not** a false break (FR-004). On a detected break, **record** a `system` audit event (org + break sequence + `checkedAt`) through the `AuditRecorder` so the finding is surfaced and recorded, never silently ignored (FR-011), using the `audit.chain_break_detected` / `audit.verification_ran` actions **already defined in the shared catalog by T008** (so the recorded finding itself passes the recorder's taxonomy check, Edge "unknown action rejected" — do **not** re-declare them here). Register the service in `audit.module.ts` (T022 of US1) (depends on T008, T012, T014).
- [X] T016 [P] Create the viewer-role redaction layer `apps/api/src/audit/audit-redaction.ts` (NEW — field-level redaction by viewer profile, FR-022/FR-023; consumed by every read surface in US4/US5/US6/US7): a pure `redactEventForViewer(view, profile)` where `profile ∈ { 'support' | 'auditor' | 'admin' }` derived from the caller's role/permission (support = the metadata-only troubleshooting profile; auditor + admin = full compliance evidence — auditor read-only is enforced by the **absence of any write route**, not by redaction). **support**: strip/redact any content-bearing field (message bodies, file contents, recording-media references) — return action/actor/target/time/session/`sequence` **only**; **default-deny**: a field whose sensitivity is ambiguous/unspecified for the profile defaults to **hidden** for the lower-privilege (support) viewer. The baseline (payloads never carry secrets/tokens/bodies/media — the write-time scrub, FR-016) holds for all roles; content redaction is layered on top. Redaction is applied at the **serialization layer** (here, before the DTO leaves the handler) so a **crafted request** for a redacted field still cannot retrieve it (FR-023). This is a pure function (unit-testable) — no DB, no HTTP; the controllers call it on every item before returning (depends on T008).
- [X] T017 [P] Unit test `apps/api/src/audit/audit-redaction.test.ts` (PURE, no HTTP/DB, CRITICAL PATH (f), SC-009/FR-022/FR-023): assert a **support** profile view retains action/actor/target/time/session/`sequence` but has content-bearing fields **absent/redacted** (a synthetic event carrying a `messageBody`/`fileContent`/`recordingMedia`-shaped field comes back without it); assert an **ambiguous/unknown** content field **defaults to hidden** for support (default-deny); assert an **auditor** and an **admin** profile retain the compliance-evidence fields (more than support's redacted view); and assert the baseline (no secrets/tokens) holds for **every** profile. The crafted-request-bypass case (asking for the redacted field directly) is the integration assertion in US6's suite — this unit test pins the pure redaction rule (depends on T016).
- [X] T018 [P] Create the `AuditRetentionPort` seam `apps/api/src/audit/audit-retention.port.ts` (NEW — feature 014's retention/legal-hold value, Deferred dependency; FR-032): the `AuditRetentionPort` interface (`policyForAuditLog(organizationId): Promise<{ retain: true | { until: Date }; legalHold: boolean }>`) + `AUDIT_RETENTION_PORT` symbol + the default `RetainAuditRetentionAdapter` returning `{ retain: true, legalHold: false }` for every org (the safe long "retain" default — the audit trail is **not** auto-deleted by default; reads `AUDIT_RETENTION_DEFAULT` from env). Document that 014 **REPLACES** this binding with the configured value + the admin hold UI **without reshaping this feature**, that any future audit-retention action is itself **recorded** through the `AuditRecorder`, and that the audit-retention **sweep automation is a later slice** (the default is "retain" — nothing auto-deletes tonight). Bind it in `audit.module.ts` (US1 wiring) so the seam exists; no sweeper is built here.

**Checkpoint**: The hardened store exists — `AuditEvent` has `sequence`/`prevHash`/`hash` + `AuditChainHead`,
migrated **after** 008 with the DB-enforced append-only triggers (audit table + `consent_record` template + 008's
recording tables) reproducibly applied; the shared canonicaliser + genesis sentinel + chain types are exported and
unit-pinned; the recorder/repository assign chain fields under the per-org advisory lock (one fork-free, gap-free
chain per org, atomic with the caller txn) with **no** update/delete path; the verification service detects tampering
and pinpoints the first break (and records the finding); the redaction layer + the retention seam are ready. **The
`AuditPort` contract is unchanged — every event 001–008 already emits now flows through the hardened store.**
User-story phases can begin.

---

## Phase 3: User Story 1 — The audit log is tamper-evident: any after-the-fact alteration is detectable (Priority: P1) 🎯 MVP

**Goal**: Expose the chain-verification result on the contract-first read surface and wire the verification service +
the redaction + retention seams into the audit module, so a permitted viewer can prove on demand that an
organization's chain is **intact** — or see exactly where it **broke** (first `brokenAtSequence` + `reason`). The
hash-chain itself (append + verify + concurrency + atomicity) is delivered in Foundational (T011–T015); this phase
adds the **HTTP verify endpoint** (the on-demand proof) and the module wiring that the later read surfaces compose on.

**Independent Test** (spec US1): record a sequence of events for an org, `GET /orgs/:orgId/audit/verify` → `intact:
true` + `lastVerifiedSequence`; simulate a storage-layer tamper (content edit / deletion / reorder) and confirm the
endpoint returns **200** `intact: false` with the right `brokenAtSequence` + `reason`; confirm an independent second
org still verifies intact; confirm the detected finding is recorded; confirm a non-permitted role gets 403 and another
org's chain is unreachable.

**Why first** (plan: "Tamper-evidence is the entire reason this feature exists and the constitutional mandate,
Article XIV"): the hash chain + verification is the MVP core every other surface (filter/timeline/pack) anchors to —
each carries the chain `sequence` and the pack embeds the verification result. **CRITICAL PATH (a).**

### Tests for User Story 1 (write FIRST — must fail before implementation)

- [X] T019 [P] [US1] Integration test `apps/api/test/us1-audit-verify.spec.ts` (CRITICAL PATH (a), SC-001/SC-012/SC-013, FR-010/FR-011/FR-024/FR-030) — the **HTTP** verify surface over the booted app (the Foundational T014 exercises the service directly; this exercises the route + auth + redaction-irrelevant result + the error envelope): **US1-AS2 (intact)**: an Owner/Admin/Auditor `GET /orgs/:orgId/audit/verify` on an unaltered chain → 200 `{ chainScope: 'ORGANIZATION', intact: true, lastVerifiedSequence, checkedAt }`. **US1-AS3/AS4 (broken)**: after a storage-layer tamper → 200 `{ intact: false, brokenAtSequence, reason, lastVerifiedSequence }` (NOT an HTTP error — the integrity status is the evidence). **US1-AS5 (cross-tenant integrity isolation)**: org B's `verify` is unaffected by org A's tamper. **US1-AS6 (recorded)**: the break is surfaced **and** a `system` finding event is recorded. **Auditor read-only (FR-024)**: an Auditor may call `verify` (it is a read; the system-recorded finding is a side effect, not a user write) and there is **no** write route to call. **Bounded window (FR-012)**: `?from=&to=` bounds the re-walk (still anchored to the prior committed hash). **403/404**: a Host/Assistant/Participant → 403 `PERMISSION_DENIED` (recorded `access.denied`); another org's id is `NOT_FOUND` by tenant scoping.

### Backend implementation for User Story 1

- [X] T020 [P] [US1] Add the verify DTOs to `apps/api/src/audit/dto/audit-events.dto.ts`: `VerifyChainQueryDto` (`from?`/`to?` ISO-8601, `@IsOptional @IsISO8601` — the bounded re-walk window) and `AuditChainVerificationResultDto` (`chainScope: 'ORGANIZATION'`, `organizationId`, `intact: boolean`, `brokenAtSequence?: number`, `reason?: 'HASH_MISMATCH'|'PREV_HASH_MISMATCH'|'SEQUENCE_GAP'`, `lastVerifiedSequence: number`, `checkedAt: string`) — with **explicit `@ApiProperty({ type })`** on every property (repo gotcha — tsx/esbuild emit no decorator metadata) so the OpenAPI 3.1 schema + `@repo/api-client` type is correct; the global ValidationPipe (whitelist + forbidNonWhitelisted) rejects unknown query fields. Shape per [contracts/audit-verify.md](./contracts/audit-verify.md) (depends on T015).
- [X] T021 [US1] Create `apps/api/src/audit/audit-verify.controller.ts` (NEW) per contracts/audit-verify.md: `@ApiTags('audit')`, `@Controller('orgs/:orgId/audit')`, `@OrgScoped()` + `@RequirePermission('audit:read')`, `GET verify` → resolves the caller's `organizationId` (the `@OrgScoped` org), calls `AuditChainService.verify(orgId, { from, to })`, returns `AuditChainVerificationResultDto` (200 even when `intact: false` — the break is a result, not an error). The org chain is read through the tenant-scoped client so another org is `NOT_FOUND` by construction (Article VII); a non-permitted role is 403 (the guard records `access.denied`). Register the controller in `audit.module.ts` (T022) (depends on T020, T015).
- [X] T022 [US1] Wire the new providers + controllers into `apps/api/src/audit/audit.module.ts` (the in-place module upgrade — still `@Global()`, still **one** audit module): add `AuditChainService` (T015), the redaction helper is a pure import (no provider needed), and bind `AUDIT_RETENTION_PORT → RetainAuditRetentionAdapter` (T018); register `AuditVerifyController` (T021) alongside the existing `AuditEventsController`; keep `AuditEventsRepository` + `AuditRecorder` exported (unchanged exports — emitters keep injecting the same `AuditRecorder`). Do **not** create a second module (Article XIV — one store) (depends on T021, T015, T018).

### API client regeneration (after US1 backend)

- [X] T023 [US1] Regenerate the typed client after the verify endpoint lands: `pnpm --filter @repo/api openapi:emit` then `pnpm --filter @repo/api-client generate` (re-emits `apps/api/openapi.json`, regenerates `packages/api-client/src/schema.ts`); commit both; verify `pnpm -r typecheck` stays green (Articles XI/XIX). The `GET /orgs/{orgId}/audit/verify` operation surfaces for `apps/admin`. (US4/US5/US7 add more endpoints; the client is regenerated again after each contract-changing phase — the admin surfaces consume the final contract.)

**Checkpoint**: US1 — the per-organization hash chain is verifiable on demand over the contract-first surface; an
intact chain reports intact, a tampered chain reports the first break point + reason (200, the integrity status is
the evidence), a detected break is recorded, cross-tenant integrity is isolated, and the auditor can verify with no
write route in existence. **The MVP tamper-evidence core.** (The admin verify view + tamper banner land in the
consolidated frontend phase.)

---

## Phase 4: User Story 2 — Audit events cannot be edited or deleted in-band (Priority: P1) 🎯 MVP

**Goal**: Prove the DB-enforced append-only guarantee delivered in Foundational (T006 triggers, applied in T005) —
that a UPDATE or DELETE of an `AuditEvent` row is **refused by the database itself**, that there is **no** application
code path that mutates an audit event, that the **same** template is in place for `consent_record` (012's table), and
that the enforcement is reproducible from versioned migrations. This phase is **almost entirely tests** (the
enforcement mechanism is Foundational; US2 is the negative-test + code-surface proof that locks the guarantee).

**Independent Test** (spec US2): write an audit event, attempt to UPDATE its content and DELETE the row through the
DB path → both **refused** (the trigger raises; the row is unchanged and present); confirm the `consent_record`
template applies when 012's table exists; confirm **no** application code path updates/deletes an audit event; confirm
a normal append still succeeds and is hash-chained; confirm the enforcement is present after a fresh migrate-deploy.

**Why** (plan: "In-band immutability is the second half of the tamper-evidence guarantee, Article XIV"): the hash
chain (US1) **detects** tampering; the DB triggers **prevent** the most common tampering (an in-band edit/delete)
outright. **CRITICAL PATH (b) — requires negative tests.**

### Tests for User Story 2 (write FIRST / lock the guarantee)

- [X] T024 [P] [US2] Integration test `apps/api/test/audit-append-only.spec.ts` (CRITICAL PATH (b), SC-002/SC-003, FR-006/FR-007/FR-009) — **US2-AS1 (UPDATE refused)**: write an `AuditEvent`, then attempt `prisma.$executeRaw\`UPDATE "AuditEvent" SET action='tampered' WHERE id=…\`` (and via the Prisma model API) **without** the replica escape → the database **raises** (assert the error mentions append-only / the trigger); re-read the row → unchanged. **US2-AS2 (DELETE refused)**: attempt `DELETE FROM "AuditEvent" WHERE id=…` → refused; the row remains. **US2-AS6 (append still succeeds)**: a normal `record()` append succeeds and is hash-chained (append-only refuses **mutation/removal**, not **insertion** — the log keeps growing). **US2-AS5 (reproducible)**: assert the triggers exist on the live table (query `pg_trigger` / `information_schema.triggers` for `audit_event_no_update`/`audit_event_no_delete`) — proving the migration-sourced enforcement (Article XVI) is present, not applied ad hoc.
- [X] T025 [P] [US2] Code-surface test `apps/api/test/audit-no-mutation-surface.spec.ts` (SC-002/FR-007) — assert the **structural** guarantee that there is **no** application code path that updates or deletes an audit event: the `AuditEventsRepository` exposes **only** create/read methods (no `update`/`delete`/`updateMany`/`deleteMany` on `auditEvent`); there is **no** `POST/PATCH/DELETE` route under `/audit/**` in the booted app's route table (scan the Nest router or assert the controllers declare only `@Get`); and the `auditEvent` model is **never** addressed with a mutation in the audit module source. This pins FR-007's "append + read only" — the by-convention guarantee 001–008 relied on is now the DB guarantee **and** the code-surface guarantee.
- [X] T026 [P] [US2] Integration test `apps/api/test/consent-record-template.spec.ts` (SC-003, FR-008; US2-AS4) — the **`consent_record` append-only template** authored here for feature 012's table: in a test that **creates a minimal `consent_record` table** matching the agreed shape (or asserts the guarded `DO $$ … to_regclass …` block from `append_only.sql`), apply the trigger block and assert an `UPDATE`/`DELETE` on a `consent_record` row is **refused** by the same `audit_append_only()` function — so 012's records inherit identical in-band immutability when that table lands. Also assert the block is a **no-op** when the table does **not** exist (the `to_regclass` guard) — proving the template applies only when 012 has created it. (Document in the test that 012 owns the consent table/content; this feature owns the enforcement mechanism.)
- [X] T027 [P] [US2] Integration test `apps/api/test/recording-append-only.spec.ts` (SC-002/SC-003, FR-006; the 008 deferred triggers delivered here) — assert 008's recording-table triggers (authored in T006) are live: a `DELETE` on a `"Recording"` row is **refused**; an `UPDATE` of `contentHash`/`integrityVerifiedAt`/`integrityMismatch` **once `contentHash` is set** is **refused**, while a legitimate `status`/`retentionDueAt`/`legalHold` update **succeeds** (the conditional Recording trigger); any `UPDATE`/`DELETE` on `"RecordingLifecycleEvent"` / `"RecordingAccessEvent"` is **refused** (unconditional append-only). This proves 009 delivered the triggers the 008 placeholder explicitly deferred — 008's recording metadata/custody is now DB-immutable, not merely by-convention. (No 008 code changes — only the triggers from T006.)

**Checkpoint**: US2 — in-band UPDATE/DELETE of an audit event is **refused by the database** (and there is no code
path that could try); the `consent_record` template is authored + guarded for 012; 008's deferred recording-table
triggers are delivered; a normal append still succeeds and is hash-chained; the enforcement is reproducible from
versioned migrations. **The DB-enforced append-only half of the tamper-evidence guarantee, with negatives.**

---

## Phase 5: User Story 3 — Events from every feature flow through the hardened, hash-chained store (Priority: P1) 🎯 MVP

**Goal**: Prove the owned-capability replacement is **real and complete** — that representative events emitted by
features 001 (identity), 003 (admission), and 008 (recording) through the **unchanged** `AuditRecorder` now land in
the hardened store with `sequence`+`prevHash`+`hash`, that a mix of features' events forms a single continuous
per-organization chain that verifies intact, that an event commits atomically with the state change it records, and
that there is **exactly one** audit store (the existing table + recorder upgraded, **no parallel/duplicate store**).

**Independent Test** (spec US3): exercise an identity event (001), an admission decision (003), and a recording
lifecycle/access event (008) through their existing emit path; confirm each resulting `AuditEvent` carries a
sequence + prevHash + hash and the org chain including them verifies intact; confirm one store, no fork.

**Why** (plan: "the build-order obligation made concrete — feature 009 owns the backbone 001–008 stubbed/wrote to by
convention, and replacing the stub with the real implementation (and proving the earlier features now flow through
it) is an explicit orchestrator instruction"). **CRITICAL PATH (e) — the single-store + emit-through proof.**

### Tests for User Story 3 (the emit-through-hardened-store proof)

- [X] T028 [P] [US3] Integration test `apps/api/test/us3-emit-through-hardened-store.spec.ts` (CRITICAL PATH (e), SC-005/SC-006, FR-014/FR-017/FR-005) — **US3-AS2 (001 identity)**: drive a real feature-001 identity flow that emits through the `AuditRecorder` (e.g. an invitation accepted or a `membership.role_changed` via the existing 001 service/endpoint), then read the resulting `AuditEvent` and assert it carries a non-null `sequence`, a `prevHash`, and a `hash` = `computeAuditHash(content, prevHash)` (it was hash-chained, not merely appended by convention). **US3-AS3 (003 admission + 008 recording)**: drive a 003 admission decision (admit/deny/lock) and an 008 recording lifecycle/access event through their existing emit paths; assert each lands hash-chained. **US3-AS4 (one continuous per-org chain)**: with a **mix** of events from multiple features in one org, `verify` reports a single continuous chain regardless of which feature emitted each (the chain is per-**organization**, not per-feature). **US3-AS1 (interface unchanged)**: assert the emitters call the **same** `AuditRecorder.record(event)` signature (no emitter source changed) — the contract is frozen. **US3-AS5 (atomic)**: an event emitted within the same transaction as the state change commits atomically with it (a rolled-back state change leaves no event — reuses the T011 atomicity primitive against a real emitter). **US3-AS6 / SC-005 (one store)**: assert there is **exactly one** `AuditEvent` table + **one** `AuditRecorder`/`AuditEventsRepository` (no parallel/duplicate audit store/model was created — grep-style assertion over the module + a single Prisma model).
- [X] T029 [P] [US3] Integration test `apps/api/test/audit-taxonomy-and-scrub.spec.ts` (SC-010, FR-015/FR-016; Edge "unknown action", "forbidden field") — **taxonomy authoritative (FR-015)**: an emit with an **unknown** action is **rejected** at emit time (the recorder's `KNOWN_ACTIONS` throws — no unclassified event enters the immutable log); a known action from each registered catalog (identity/meeting/lobby/media/screen-share/chat/breakout/recording) is accepted. **Payload scrub (SC-010/FR-016)**: an event whose `oldValue`/`newValue` carries a forbidden key (`password`/`token`/`secret`/`sessionId`/…) is stored with that key **stripped** (the `scrub()` backstop runs **before** the hash so the immutable log never contains the secret and the hash is over the scrubbed content); assert the stored row + the recomputed hash both reflect the scrubbed payload. This pins that the append-only log — which can never be redacted after the fact — never ingests sensitive content.

### Implementation for User Story 3

- [X] T030 [US3] No new production code is required for US3 beyond Foundational (T012/T013 already route every `AuditRecorder.record` through `createChained`) — this phase is the **proof** that the upgrade is real. If any earlier-feature emit path is found **not** to flow through the hardened recorder (e.g. a service that wrote `auditEvent.create` directly instead of via `AuditRecorder`), **redirect it through `AuditRecorder.record`** (the single interface) in that feature's service file and note the fix here; otherwise record in this task that an audit of all `auditEvent` write sites confirmed they all go through the recorder (the single-store invariant, FR-017). (The `audit.verification_ran` / `audit.chain_break_detected` taxonomy actions are owned and added by **T008** — this task does not re-add them; verify they are present in `KNOWN_ACTIONS` so the system-recorded verification finding passes the taxonomy check.) (depends on T013, T015).

**Checkpoint**: US3 — representative 001/003/008 events flow through the **unchanged** `AuditRecorder` into the
hardened, hash-chained store; a multi-feature org forms one continuous verifiable chain; events commit atomically;
the taxonomy rejects unknown actions and the scrub strips forbidden fields before write; there is **exactly one**
audit store. **The owned-capability replacement is proven real and complete.**

---

## Phase 6: User Story 6 — Field-level redaction by viewer role: support troubleshoots without seeing private content (Priority: P1) 🎯 MVP

**Goal**: Enforce field-level redaction by viewer role on the read surface — a **support** profile sees event
metadata but never message bodies / file contents / recording media; an **auditor** is read-only (no write route
exists); an **admin** sees the full permitted trail — applied at the data-access/serialization layer (a crafted
request cannot retrieve a redacted field) with **default-deny** on ambiguous fields. The redaction helper is built in
Foundational (T016/T017); this phase wires it into the **explorer/single-event read path** (the first user-facing
read surface) and proves the bypass/default-deny/auditor-write-blocked guarantees over HTTP.

**Independent Test** (spec US6): record events carrying/referencing sensitive content alongside metadata; read the
same events as **support** (metadata visible, content absent/redacted, a crafted request for the redacted field still
omits it), as **auditor** (read-only, every write attempt blocked — no write surface), as **admin** (full permitted
visibility); confirm redaction is at the data-access layer and is default-deny.

**Why** (plan: "Field-level redaction by role is the separation-of-duties guarantee, Article VI, and an explicit
acceptance criterion"). **CRITICAL PATH (f) — requires negative/bypass tests.** Built before the explorer/timeline/
pack content lands so every read surface returns through it.

### Tests for User Story 6 (write FIRST — must fail before the read surfaces wire redaction)

- [X] T031 [P] [US6] Integration test `apps/api/test/us6-redaction-by-role.spec.ts` (CRITICAL PATH (f), SC-009/SC-013, FR-022/FR-023/FR-024/FR-016) over the booted app — **US6-AS1 (support metadata-only)**: a viewer on the **support** profile reading `GET /orgs/:orgId/audit/events` (and `…/events/:id`) on events that reference content sees action/actor/target/time/session/`sequence` but **no** message body / file content / recording-media field. **US6-AS4 (crafted-request bypass)**: a support viewer crafting a request that explicitly asks for a redacted field still receives a 200 **without** that field (redaction is at the serialization layer, not the UI — FR-023). **US6-AS5 (default-deny)**: an event field whose sensitivity is ambiguous/unspecified defaults to **hidden** for support. **US6-AS2 (auditor read-only)**: an Auditor reads every surface (explorer/single/verify) and **every** write attempt is blocked — proven structurally (there is **no** `POST/PATCH/DELETE` route under `/audit/**` to call; reuse the route-table assertion) — Article VI. **US6-AS3 (admin full)**: an Admin sees the full permitted trail (more than support's redacted view), org-scoped. **US6-AS6 (baseline)**: for **every** role the payload carries no secrets/tokens/session-ids regardless (the write-time scrub), with content additionally redacted per role on top. **Tenant isolation**: a viewer of another org sees none of these events.
- [X] T032 [P] [US6] Integration test `apps/api/test/auditor-write-attempts.spec.ts` (extend the existing 001 auditor-write suite if present, SC-009/FR-024) — assert an Auditor (holding `audit:read`, **no** mutating permission per the existing `MUTATING_PERMISSIONS` invariant) is blocked from **every** mutating route across the app and that there is **no** audit-write route on any audit surface (explorer/timeline/verify/pack are all `@Get`); the auditor's `verify`/`export`/`pack` calls are **reads** (the verification-finding system event is a side effect, not a user write). This locks "the read-only auditor can never write on any audit surface" (the absence of the capability is the guarantee).

### Backend implementation for User Story 6

- [X] T033 [US6] Generalize the existing explorer controller into the cross-feature read surface in `apps/api/src/audit/audit-events.controller.ts` (the in-place upgrade of the identity-only list per [contracts/audit-explorer.md](./contracts/audit-explorer.md)). **Rebase the controller class** from `@Controller('orgs/:orgId/audit/identity-events')` to `@Controller('orgs/:orgId/audit')` so it can host the whole catalog, and **move the existing identity list onto a sub-path** so its public URL is **unchanged**: the current `@Get()` list becomes `@Get('identity-events')` and the current `@Get(':eventId')` single becomes `@Get('identity-events/:eventId')` (the `/orgs/:orgId/audit/identity-events` and `…/identity-events/:eventId` URLs are preserved exactly — a stable per-feature subset, now redaction-aware + chain-aware). (NestJS routes are relative to the single class-level `@Controller` base — one class cannot have two bases; rebasing to `…/audit` + per-method sub-paths is how both the identity subset and the general explorer live in the one controller without a route conflict. A second controller class is the alternative, but the existing `enrich()`/`targetFilterFor()` helpers are reused in place here.) **Then add** the general `@Get('events')` cross-feature explorer (`GET /orgs/:orgId/audit/events`) + `@Get('events/:eventId')` single event (`GET /orgs/:orgId/audit/events/:eventId`) — both `@OrgScoped` + `@RequirePermission('audit:read')`, reading through `TenantPrismaService`. Reuse the existing `enrich()` actor/target/erasure resolution (an erased account already renders "Erased user" with a pseudonymous id — FR-029/SC-016) and **add `sequence`** to each returned item (the chain position, anchoring it to the verifiable chain). Resolve the caller's **redaction profile** (support / auditor / admin) from the role/permission and apply `redactEventForViewer` (T016) to **every** item before returning (the serialization-layer enforcement, FR-023). Tenant isolation makes another org's events `NOT_FOUND`/absent (depends on T016, the existing controller). The `sessionRef`/`meetingRef`/`targetType`/`targetId`/`from`/`to` filter widening lands in US4 (T037).
- [X] T034 [US6] Extend `apps/api/src/audit/dto/audit-events.dto.ts`: add `sequence: number` to `AuditEventViewDto` (with explicit `@ApiProperty({ type: 'integer' })`) — the chain position now carried on every returned event; keep the existing actor/target/old/new/correlation/createdAt fields. (The new explorer query params — `sessionRef`/`meetingRef`/`actorGuestId` — are added in US4/T037.) Confirm the generalized list/single responses reuse `AuditEventListResponseDto`/`AuditEventViewDto` (no shape fork) (depends on T033).

**Checkpoint**: US6 — the cross-feature explorer + single-event read surfaces return redaction-aware items carrying
the chain `sequence`; a support profile gets metadata only (crafted-request-proof, default-deny on ambiguous fields);
an auditor is read-only by the absence of any write route; an admin sees the full permitted trail; the secret/token
baseline holds for every role; another org's events are unreachable. **The separation-of-duties redaction guarantee,
with bypass/default-deny negatives.**

---

## Phase 7: User Story 4 — A compliance officer filters and exports the log for a user, session, or event type (Priority: P1)

**Goal**: Make the immutable log **usable** evidence — filter by actor, by session/room/meeting, by event type, and
by time range (combined filters intersect), with stable cursor pagination (newest-first, no duplicates/gaps), and a
**faithful filtered export** anchored to the chain-verification result — all redacted by viewer role and tenant-scoped.

**Independent Test** (spec US4): record a varied set of events across users/sessions/types/times; filter by actor →
only that actor's events; by session/room → only that session's; by type and time range → correct subsets; combined
filters intersect; paginate a large set → stable order, no dup/gap; export a filtered selection → exactly those events
with full fields + the verification result; a viewer of another org sees none.

**Why** (plan: "Filterable retrieval and export are how the immutable log becomes usable evidence … the primary
day-to-day compliance workflow"). Layered on the hardened store (US1–US3) + redaction (US6); the main read/export path.

### Tests for User Story 4 (write FIRST — must fail before implementation)

- [X] T035 [P] [US4] Integration test `apps/api/test/us4-audit-filter.spec.ts` (SC-007/SC-013, FR-018/FR-019/FR-030) — **US4-AS1 (by actor)**: filter `GET …/audit/events?actorAccountId=` (and `?actorGuestId=`) → exactly that actor's events, org-scoped. **US4-AS2 (by session/room)**: `?sessionRef=` → exactly that session's events, stable order. **US4-AS3 (by type / time / combined)**: `?action=recording.viewed&from=&to=` → exactly the matching events; combined filters **intersect**. **US4-AS4 (stable pagination)**: a large result paged via `limit`/`cursor` is newest-first, **no duplicates, no skipped events** across pages (the existing `(createdAt desc, id desc)` keyset). **US4-AS6 (tenant isolation)**: a viewer of another org receives **none** of these events (`NOT_FOUND`/absent). Redaction (US6) still applies to every returned item.
- [X] T036 [P] [US4] Integration test `apps/api/test/us4-audit-export.spec.ts` (SC-007, FR-021/FR-024; US4-AS5/AS6) — **US4-AS5 (faithful export)**: `GET …/audit/events/export` with the same filters returns exactly the filtered events with full fields (actor, action, target, timestamp, before/after where applicable, correlation id, `sequence`) **plus** the chain `verification` result for the org (the export is anchored to the verifiable chain), as `application/json` with `Content-Disposition: attachment`. **US4-AS6 (auditor read-only)**: an Auditor's export is a **read** (no write occurs) and is identical to an Admin's; a viewer of another org's export contains **none** of this org's events. **Redaction**: a support viewer's export carries metadata only. **Bounded**: the server pages internally and streams the full filtered set (no `cursor` param) — bounded composition (a heavy export async job is a designed-for V2 escalation, Deferred dependencies).

### Backend implementation for User Story 4

- [X] T037 [US4] Widen the explorer query in `apps/api/src/audit/dto/audit-events.dto.ts` + `audit-events.controller.ts` per contracts/audit-explorer.md: add to `ListAuditEventsQueryDto` the `actorGuestId?` (uuid), `sessionRef?` (string — the `mediaSessionId`; resolves events for one session via `targetId`/denormalized session columns), and `meetingRef?` (string — events for one meeting) params (all `@IsOptional`, explicit `@ApiPropertyOptional`); extend the controller's `where` builder to intersect them with the existing `action`/`actorAccountId`/`targetType`/`targetId`/`targetAccountId`/`from`/`to` filters (combined filters intersect — FR-018). Keep the existing `targetAccountId` convenience resolution. Every item is redacted (T016) and carries `sequence`. The `sessionRef`/`meetingRef` resolution is the same session-key the timeline (US5) uses — factor the "events for a session" predicate into a small reusable helper so the explorer and the timeline share it (depends on T033, T016).
- [X] T038 [US4] Add the filtered-export endpoint `GET /orgs/:orgId/audit/events/export` to `apps/api/src/audit/audit-events.controller.ts` per contracts/audit-explorer.md: same query params as the explorer (no `cursor`), the server pages internally (bounded) and streams the full filtered set; compose the response `{ exportedAt, organizationId, filter, verification, events[] }` where `verification` = `AuditChainService.verify(orgId)` (the chain anchor) and `events` are the redacted full-field items (with `sequence`); set `Content-Disposition: attachment`. A read for every role (auditor included); tenant-scoped. Add the `AuditExportDto`/`AuditExportResponseDto` (or reuse `AuditEventViewDto[]` + a thin wrapper) to `dto/audit-events.dto.ts` with explicit `@ApiProperty` (depends on T037, T015, T016).

### API client regeneration (after US4 backend)

- [X] T039 [US4] Regenerate the typed client after the generalized explorer + export endpoints land: `pnpm --filter @repo/api openapi:emit` then `pnpm --filter @repo/api-client generate`; commit `apps/api/openapi.json` + `packages/api-client/src/schema.ts`; verify `pnpm -r typecheck` green (Articles XI/XIX). The `GET /orgs/{orgId}/audit/events`, `…/events/{eventId}`, and `…/events/export` operations surface for `apps/admin` (depends on T038).

**Checkpoint**: US4 — a permitted viewer filters by actor / session / meeting / type / time (intersecting), pages
stably (no dup/gap), and exports a faithful filtered selection anchored to the verification result; every surface is
redacted and tenant-scoped; the auditor's read/export performs no write. **The primary day-to-day compliance
retrieval + export workflow.**

---

## Phase 8: User Story 5 — A viewer reconstructs a session's timeline in chronological order (Priority: P2)

**Goal**: Reconstruct, for a given session, a single chronological narrative of its events — correlated by
session/room reference + correlation id, merged across emitting features, ordered `(createdAt asc, sequence asc)`
(the per-org `sequence` is the deterministic tiebreak for equal timestamps), including **only** that session's
events — redacted by viewer role and tenant-scoped.

**Independent Test** (spec US5): drive a session through its lifecycle (invite → lobby → admit → consent → recording
start → file share → recording stop → end) so the events are recorded; request the session's timeline and confirm
chronological single-narrative order, only that session's events, deterministic on equal timestamps; confirm a support
viewer sees the sequence/metadata but not bodies/file contents/recording media; confirm another org cannot see it.

**Why** (plan: "the blueprint's headline evidence affordance … the support/troubleshooting and audit lens that makes
the log comprehensible … composes events that already exist into an ordered view"). Builds on US1–US4 + US6; high-value
enhancement (P2). The tasks note marks timeline as V1 polish — it follows the MVP integrity + filter/export core.

### Tests for User Story 5 (write FIRST — must fail before implementation)

- [X] T040 [P] [US5] Integration test `apps/api/test/us5-session-timeline.spec.ts` (SC-008/SC-013, FR-020/FR-022/FR-030) over the booted app — **US5-AS1/AS3 (chronological multi-feature narrative)**: drive a session whose lifecycle emits lobby/media/screen-share/recording (and, where present, chat-metadata) events, then `GET /orgs/:orgId/audit/sessions/:sessionRef/timeline` → the items are in `(createdAt asc, sequence asc)` order as a **single** narrative merging **all** emitting features. **US5-AS2 (only this session)**: events from other sessions do **not** appear. **US5-AS5 (deterministic tiebreak)**: two events with **identical** `createdAt` are ordered by `sequence` (reproducible — assert a fixed order across repeated requests). **US5-AS4 (redaction)**: a **support** viewer sees the sequence + metadata but **not** message bodies / file contents / recording media (reuses the US6 redaction). **US5-AS6 (tenant isolation)**: a session in another org → `404 NOT_FOUND`. **Pagination**: a large session pages forward chronologically (oldest-first) with no dup/gap.

### Backend implementation for User Story 5

- [X] T041 [P] [US5] Add the timeline DTOs to `apps/api/src/audit/dto/audit-events.dto.ts` per [contracts/audit-timeline.md](./contracts/audit-timeline.md): `SessionTimelineQueryDto extends CursorPaginationQueryDto` (chronological `limit`/`cursor`), and `SessionTimelineResponseDto` (`session: { sessionRef, meetingRef }`, `items: AuditEventViewDto[]` — the same redaction-aware item shape with `sequence`, ordered chronologically, `nextCursor`) — explicit `@ApiProperty({ type })` throughout. Reuse `AuditEventViewDto` (no shape fork — the timeline is a composed read view, not a new entity) (depends on T034).
- [X] T042 [US5] Create `apps/api/src/audit/audit-timeline.service.ts` (NEW — the chronological reconstruction, FR-020): `forSession(sessionRef, { limit, cursor }, profile)` gathers **only** that session's events (correlated by session/room reference **and** correlation id — reuse the "events for a session" predicate factored in T037), merges them across emitting features into one sequence ordered `(createdAt asc, sequence asc)` (the per-org `sequence` is the deterministic tiebreak when timestamps coincide — US5-AS5), pages forward chronologically (keyset on `(createdAt, sequence)`), redacts each item (T016), and reads through `TenantPrismaService` (another org's session → `NOT_FOUND`). It adds **no table** (a read composition over `AuditEvent`, Key Entity "Session Timeline — not a separate stored entity") (depends on T041, T016, T037).
- [X] T043 [US5] Create `apps/api/src/audit/audit-timeline.controller.ts` (NEW) per contracts/audit-timeline.md: `@ApiTags('audit')`, `@Controller('orgs/:orgId/audit')`, `@OrgScoped()` + `@RequirePermission('audit:read')`, `GET sessions/:sessionRef/timeline` → `SessionTimelineResponseDto` (200; `400 VALIDATION_FAILED` bad range, `403 PERMISSION_DENIED` non-permitted role, `404 NOT_FOUND` unknown/foreign session ref). Register the controller in `audit.module.ts` (alongside the existing + verify controllers; add `AuditTimelineService` to the providers). A per-**meeting** timeline (all segments) is the same view filtered by `meetingRef` via the explorer — no separate route (depends on T042).

### API client regeneration (after US5 backend)

- [X] T044 [US5] Regenerate the typed client after the timeline endpoint lands: `pnpm --filter @repo/api openapi:emit` then `pnpm --filter @repo/api-client generate`; commit both; verify `pnpm -r typecheck` green. The `GET /orgs/{orgId}/audit/sessions/{sessionRef}/timeline` operation surfaces for `apps/admin` (depends on T043).

**Checkpoint**: US5 — a session's timeline is a chronological single narrative merging all emitting features, only that
session's events, deterministic on equal timestamps (the `sequence` tiebreak), redacted by role, tenant-scoped, and
paginated. **The human-comprehensible audit lens for a session.**

---

## Phase 9: User Story 7 — A permitted viewer exports a one-click session evidence pack (Priority: P2)

**Goal**: The flagship deliverable — in **one action** export a session's complete, self-describing evidence pack:
its audit **timeline** + **recording metadata** (lifecycle facts, `contentHash`, access trail — composed from 008's
`Recording`/`RecordingLifecycleEvent`/`RecordingAccessEvent` for the `mediaSessionId`) + **seamed** `fileAccess` (010)
and `consent` (012) sections (present-but-empty now so the pack shape is final) + the **chain-verification result**
for the contained events — redacted by viewer role, tenant-scoped, composed server-side at export time.

**Independent Test** (spec US7): drive a session that produces a timeline and (where present) recording metadata;
request the evidence pack in one action; confirm it contains the timeline, the recording metadata that exists,
present-but-empty `fileAccess`/`consent` seams, and the verification result; confirm it is faithful and
self-describing; an auditor exports it read-only; another org cannot; redaction is respected; a detected break is
surfaced in the pack's `verification`.

**Why** (plan: "the blueprint's flagship innovation … the deliverable a regulated customer actually produces in an
audit/dispute"). Composes the timeline (US5) + immutable events (US1–US4) + seamed artifacts; sits atop the core (P2).

### Tests for User Story 7 (write FIRST — must fail before implementation)

- [X] T045 [P] [US7] Integration test `apps/api/test/us7-evidence-pack.spec.ts` (SC-011/SC-012/SC-013, FR-025/FR-026/FR-027/FR-028) over the booted app — **US7-AS1 (one-click)**: a permitted viewer `GET /orgs/:orgId/audit/sessions/:sessionRef/evidence-pack` → in one action a single `application/json` export (`Content-Disposition: attachment; filename="evidence-pack-<sessionRef>.json"`) bundling the session's `timeline` + the trust-relevant artifacts that exist. **US7-AS2 (recording metadata)**: for a session **with** an 008 recording, the pack's `recording.items[]` includes lifecycle facts (status/startedBy/startedAt/stoppedAt/stopReason), the `contentHash`, `integrityVerifiedAt`/`integrityMismatch`, and the **access trail** (URL_ISSUED + each VIEWED/DOWNLOADED) — **facts only, never media content**; `recording.items: []` when not recorded. **US7-AS3 (seams)**: `fileAccess: []` (010) and `consent: []` (012) are **present-but-empty** now (the pack shape is final — they populate automatically when 010/012 land, no reshape). **US7-AS4 (verification embedded)**: the pack carries `verification` (the chain-verification result for the contained events) so its integrity is provable from the export itself; a **detected break** is surfaced here (`intact: false` + `brokenAtSequence`) rather than a clean-looking pack over a tampered chain (SC-012 / Edge "Chain break during pack export"). **US7-AS5 (auditor read-only / tenant isolation)**: an Auditor exports the pack as a **read** (no write); a session in another org → `404 NOT_FOUND`. **US7-AS6 (redaction)**: the pack carries compliance metadata/evidence but **not** the redacted private content a support viewer may not see.

### Backend implementation for User Story 7

- [X] T046 [P] [US7] Add the evidence-pack DTOs to `apps/api/src/audit/dto/audit-events.dto.ts` per [contracts/evidence-pack.md](./contracts/evidence-pack.md): `EvidencePackResponseDto` (`generatedAt`, `organizationId`, `session: { sessionRef, meetingRef }`, `timeline: AuditEventViewDto[]`, `recording: { items: RecordingEvidenceDto[] }`, `fileAccess: FileAccessEvidenceDto[]` (the 010 seam — `@ApiProperty` typed, empty now), `consent: ConsentEvidenceDto[]` (the 012 seam — empty now), `verification: AuditChainVerificationResultDto`), and `RecordingEvidenceDto` (`recordingId`, `status`, `startedBy`, `startedAt`, `stoppedAt`, `stopReason`, `contentHash`, `integrityVerifiedAt`, `integrityMismatch`, `accessTrail: { eventType, actor, capability?, createdAt }[]`) — facts only, **never** a media URL / storage credential. Explicit `@ApiProperty({ type })` on every property (the metadata gotcha) so the OpenAPI schema is correct. The `fileAccess`/`consent` item DTOs are defined now (the seam shape is final) even though they are empty until 010/012 (depends on T020, T034).
- [X] T047 [US7] Create `apps/api/src/audit/evidence-pack.service.ts` (NEW — composed server-side at export time, FR-025…FR-028): `compose(sessionRef, profile)` (1) builds the session **timeline** (reuse `AuditTimelineService.forSession`, T042 — redacted); (2) composes **recording** metadata from 008's `Recording` + `RecordingLifecycleEvent` + `RecordingAccessEvent` for this `mediaSessionId` via the tenant client (lifecycle facts + `contentHash` + the access trail; `items: []` if not recorded — facts only, never media); (3) sets the **seam** sections `fileAccess: []` (010) and `consent: []` (012) (present-but-empty — they populate when those features emit `file.*` actions / land `consent_record`, with **no** pack reshape); (4) embeds `verification = AuditChainService.verify(orgId)` for the contained events (a detected break is surfaced in the pack, not swallowed — FR-027); all redacted by the viewer profile (T016) and tenant-scoped (another org → `NOT_FOUND`). Bounded/paged timeline assembly for a large session (a BullMQ async job for very large sessions is a designed-for V2 escalation — Deferred dependencies; not built) (depends on T042, T015, T016, T046).
- [X] T048 [US7] Create `apps/api/src/audit/evidence-pack.controller.ts` (NEW) per contracts/evidence-pack.md: `@ApiTags('audit')`, `@Controller('orgs/:orgId/audit')`, `@OrgScoped()` + `@RequirePermission('audit:read')`, `GET sessions/:sessionRef/evidence-pack` → `EvidencePackResponseDto` as `application/json` with `Content-Disposition: attachment; filename="evidence-pack-<sessionRef>.json"` (200 even when `verification.intact === false` — the status is the evidence; `403 PERMISSION_DENIED` non-permitted role, `404 NOT_FOUND` unknown/foreign session). Register the controller in `audit.module.ts` (add `EvidencePackService` to providers). The pack download is a typed JSON response from the API, **not** a presigned-URL side channel (Article XIX) (depends on T047).

### API client regeneration (after US7 backend — the final contract)

- [X] T049 [US7] Regenerate the typed client after the evidence-pack endpoint lands (the **final** contract-changing backend phase): `pnpm --filter @repo/api openapi:emit` then `pnpm --filter @repo/api-client generate`; commit `apps/api/openapi.json` + `packages/api-client/src/schema.ts`; verify `pnpm -r typecheck` green (Articles XI/XIX). The `GET /orgs/{orgId}/audit/sessions/{sessionRef}/evidence-pack` operation surfaces for `apps/admin`. After this, the admin frontend consumes the full, stable audit contract (depends on T048).

**Checkpoint**: US7 — a one-click evidence pack bundles the session's timeline + recording metadata/`contentHash`/
access trail + present-but-empty `fileAccess`/`consent` seams + the verification result; it is faithful,
self-describing, redaction-respecting, tenant-scoped, auditor-exportable read-only, and surfaces a detected break.
**The flagship compliance deliverable — complete now and complete the moment 010/012 land.** All backend phases done;
the contract is final.

---

## Phase 10: Frontend (apps/admin) — explorer filters, session timeline, redacted support view, evidence pack export

**Purpose**: Extend the existing `apps/admin` audit surface (the auditor/compliance/support console — **internal,
never `apps/web`**) over the **final** generated `@repo/api-client` (T049) with the new filters, the session timeline,
the redacted support view, the chain-verification status, and the one-click evidence-pack export. All HTTP is MSW-mocked
from the OpenAPI contract (Article XX); all strings are i18n keys (en + hi); the surfaces meet WCAG 2.2 AA (verification
status **not** conveyed by color alone; the timeline is keyboard-navigable). Consolidated **after** the full backend so
the explorer, timeline, redacted view, and pack export ship over a stable contract. Tasks are tagged by the story whose
surface they implement.

### Shared admin plumbing + i18n + mocks

- [X] T050 [P] Add the audit i18n keys to `apps/admin/src/locales/en.ts` **and** `apps/admin/src/locales/hi.ts` (parallel keys — both locales, FR-033): under `audit.*` add `timeline.*` (title, the chronological event descriptions, empty state), `verify.*` (run, `intact`, `tampered`, the non-color-only tamper banner "integrity check failed at sequence {{n}}", `lastVerified`, `checkedAt`), `pack.*` (export button, generating, the seam-section labels `recording`/`fileAccess`/`consent`, the embedded-verification status), `redacted.*` (the "content hidden for your role" notice the support view shows), and the new filter labels (`sessionRef`, `meetingRef`, `actorGuestId`, export). Keep the existing `audit.title`/`audit.action`/`audit.badge.*`/`audit.oldValue`/`audit.newValue` keys. Every viewer-facing audit string is a key — no literal copy in the components.
- [X] T051 [P] Add MSW handlers for the new audit endpoints to `apps/admin/src/test/msw.ts` (the single contract-typed mock layer via `openapi-msw`, Article XX): typed handlers for `GET /orgs/{orgId}/audit/events`, `…/events/{eventId}`, `…/events/export`, `…/sessions/{sessionRef}/timeline`, `…/audit/verify`, and `…/sessions/{sessionRef}/evidence-pack`, plus contract-shaped test fixtures (`testAuditEvent` with `sequence`, a `testVerificationResult` intact + a broken one, a `testEvidencePack` with recording items + empty `fileAccess`/`consent` seams + the verification result) mirroring the existing `testAccount`/`testMember`/`testSessionRoster` factories. Error envelopes go through the existing `apiError` helper. Mocks are typed from the generated schema so they cannot drift from the contract (depends on T049).

### US4 — explorer filters + export (extend the existing page)

- [X] T052 [P] [US4] Create the TanStack Query hooks `apps/admin/src/hooks/use-audit.ts` (NEW — the typed query layer over `@repo/api-client`): `useAuditEvents(orgId, filters)` (infinite query → `GET /orgs/{orgId}/audit/events` with the new `sessionRef`/`meetingRef`/`actorGuestId`/`action`/`actor`/`from`/`to` params, cursor pagination), `useAuditExport(orgId, filters)` (the filtered export → `…/events/export`, triggering a JSON attachment download), `useSessionTimeline(orgId, sessionRef)` (→ `…/sessions/{sessionRef}/timeline`), `useChainVerification(orgId)` (→ `…/audit/verify`), and `useEvidencePack(orgId, sessionRef)` (→ `…/evidence-pack` download). Use the generated `apiClient` + `unwrap`/`ApiErrorAlert` error handling (the existing `apps/admin/src/pages/audit/index.tsx` pattern). Single place the audit endpoints are called from the admin app (depends on T049).
- [X] T053 [US4] Extend the existing audit explorer `apps/admin/src/pages/audit/index.tsx` (the in-place upgrade of the identity-events page): switch the query from `/orgs/{orgId}/audit/identity-events` to the general `/orgs/{orgId}/audit/events` (via `useAuditEvents`, T052); add the new filter inputs (`sessionRef` session/room, `meetingRef`, `actorGuestId`) beside the existing action/actor/target/date filters; add an **Export** button that triggers `useAuditExport` (downloads the filtered JSON attachment). Keep the existing accessible `<form>` + cursor "Load more". Render each item via the extended `AuditEventItems` (T055) which now shows the chain `sequence`. All labels are i18n keys (T050) (depends on T052, T055).
- [X] T054 [US4] Frontend test `apps/admin/src/pages/audit/audit.test.tsx` (extend the existing test, Article XX; SC-007) — with MSW (T051): assert filtering by `sessionRef`/`meetingRef`/`actorGuestId`/action/date issues the right query and renders the returned events (with `sequence` shown); assert the Export button triggers the export request and surfaces the attachment; assert the empty state + error envelope render; assert pagination "Load more" appends without duplicates. (Run this admin package in isolation if the machine is loaded — load flakiness, not a defect: `pnpm --filter @repo/admin test`.) (depends on T053).

### US6 — redaction-aware rendering

- [X] T055 [P] [US6] Extend the shared list component `apps/admin/src/components/audit-event-list.tsx` (redaction-aware rendering, US6): render the chain `sequence` on each item (anchoring it to the verifiable chain), and when a content-bearing field is **absent** from the API response (the server redacted it for the support profile — FR-023) show the `audit.redacted.*` "content hidden for your role" notice instead of an empty gap (so a support viewer sees *that* content exists but not the content). Keep the existing actor (member/guest/system badge), erased-account ("Erased user"), old/new value, and timestamp rendering. The redaction is **server-enforced** (the field never arrives) — the component only labels the absence; it never relies on client-side hiding (depends on T049).
- [X] T056 [US6] Frontend test `apps/admin/src/pages/audit/redacted-view.test.tsx` (NEW, Article XX; SC-009) — with MSW returning a **support-redacted** event payload (metadata present, content fields absent) assert the list renders the metadata + the `audit.redacted.*` notice and **never** renders a message body / file content / recording-media field (the client cannot reveal what the server did not send); and with an **admin/auditor** payload (full fields) assert the fuller view renders. This is the UI half of the separation-of-duties guarantee (the server-side bypass/default-deny proof is the API T031) (depends on T055).

### US5 — session timeline view

- [X] T057 [P] [US5] Create the session timeline page `apps/admin/src/pages/audit/timeline.tsx` (NEW — chronological, accessible, redaction-aware, US5): a route taking a `sessionRef` (e.g. `/audit/sessions/:sessionRef/timeline` or a session picker), querying `useSessionTimeline` (T052), rendering the events in chronological order as a single narrative (reuse `AuditEventItems`, T055, which is redaction-aware). **WCAG 2.2 AA**: the timeline is keyboard-navigable (a proper list/ordered structure, focusable items) and order is **not** conveyed by color alone (a visible position/time on each item). All strings i18n (T050). A support viewer sees the sequence/metadata without bodies/file contents/recording media (the server redacts) (depends on T052, T055).
- [X] T058 [US5] Frontend test `apps/admin/src/pages/audit/timeline.test.tsx` (NEW, Article XX; SC-008/SC-015) — with MSW returning a multi-feature session timeline: assert the events render in chronological order as one narrative; assert a support-redacted timeline shows metadata + the redacted notice but no private content; assert the keyboard-navigability + non-color-only ordering cue (the a11y check); assert the empty/error states. (Isolate the package on load.) (depends on T057).

### US7 — evidence pack export + verification status

- [X] T059 [P] [US7] Create the evidence-pack page `apps/admin/src/pages/audit/evidence-pack.tsx` (NEW — one-click export + verification-status display, US7): a route taking a `sessionRef` with a single **Export evidence pack** button that triggers `useEvidencePack` (T052 — downloads the JSON attachment), and a panel showing the embedded `verification` status — a prominent, **non-color-only** tamper banner (`audit.verify.tampered` "integrity check failed at sequence {{n}}", WCAG 2.2 AA, FR-033) when `verification.intact === false` (the pack still exports — the status **is** the evidence), and an intact indicator otherwise. Show the seam sections (recording / fileAccess / consent) with their i18n labels (empty seams render an "awaiting feature 010/012" or "none" note, not a broken UI). All strings i18n (depends on T052, T050).
- [X] T060 [US7] Frontend test `apps/admin/src/pages/audit/evidence-pack.test.tsx` (NEW, Article XX; SC-011/SC-012) — with MSW: assert the Export button triggers the pack request and surfaces the JSON attachment; assert an **intact** pack shows the intact status and a **broken** pack (`intact: false`) shows the non-color-only tamper banner with the break sequence (and still exports); assert the empty `fileAccess`/`consent` seams render their labels without breaking; assert a support-redacted pack carries metadata not private content. (Isolate the package on load.) (depends on T059).

### Admin navigation wiring

- [X] T061 [US5] Wire the new audit routes + nav into the admin shell `apps/admin/src/components/admin-shell.tsx` (or the router): add the session-timeline and evidence-pack routes (gated behind `audit:read` — hidden from nav for non-permitted roles, the 403 mapping in contracts/errors.md), reusing the existing `AdminNav`/`audit` nav entry. A direct navigation by a non-permitted role shows "you don't have access" (no blank page). All nav labels i18n (T050) (depends on T057, T059).

**Checkpoint**: `apps/admin` — the explorer filters by user/session/meeting/type/date with export; the session timeline
renders a chronological, accessible, redaction-aware narrative; the support view labels server-redacted content; the
evidence-pack export is one-click with a non-color-only verification/tamper banner; all over the generated client with
MSW contract mocks and en+hi i18n. **The internal compliance/auditor/support console is complete.**

---

## Phase 11: Polish & Cross-Cutting Concerns

**Purpose**: Cross-cutting hardening, the consolidated tenant-isolation + attribution-survives-erasure suites, the
accessibility/i18n sweep, the quickstart validation, and the full gate run. No new behavior — these lock the guarantees
that span stories.

- [X] T062 [P] Consolidated tenant-isolation suite `apps/api/test/audit-tenant-isolation.spec.ts` (SC-013, FR-030) — assert **zero cross-organization exposure** across **every** audit surface in one place: the explorer (`/audit/events`), the single event (`/audit/events/:id`), the export, the timeline (`/audit/sessions/:sessionRef/timeline`), verify (`/audit/verify`), and the evidence pack — a viewer of org B never receives org A's events / session / chain / pack (all `NOT_FOUND`/absent via `TenantPrismaService`), and org A's chain tamper never affects org B's verification. This spans the per-surface checks woven through US1/US4/US5/US7 into a single isolation guarantee (depends on T048).
- [X] T063 [P] Attribution-survives-erasure test `apps/api/test/audit-attribution-erasure.spec.ts` (SC-016, FR-029) — record an event attributed to an account, then erase that account (the 001 erasure path), and assert the event remains **attributable** (the pseudonymous actor ref survives; the explorer/timeline/pack render "Erased user" with the pseudonymous id — never re-exposing erased PII) **and** the chain still **verifies intact** (the hash was over the ref, which is unchanged — erasure does not break the chain). This pins that the immutable, append-only log stays attributable across erasure without resurrecting PII.
- [X] T064 [P] Independence + retention-default test `apps/api/test/audit-independence-retention.spec.ts` (SC-014, FR-031/FR-032) — assert the audit log is **independent** of operational logging (the `AuditRecorder`/chain has no dependency on Pino; an operational-log write does not touch the audit chain) and that the audit log's own retention **defaults to "retain"** (the `AuditRetentionPort` default returns `{ retain: true }` — nothing auto-deletes the audit trail; the value is seamed to 014, legal-hold-aware, and any future audit-retention action is recorded). The audit-retention sweep automation is a later slice — assert there is **no** auto-deletion path today.
- [X] T065 [P] Accessibility + i18n sweep across the admin audit surfaces (SC-015, FR-033): verify the explorer, the session timeline, the verification status, and the evidence-pack surfaces meet **WCAG 2.2 AA** (the verification/tamper status carries a **non-color** cue — text + position, not color alone; the timeline is keyboard-navigable; filter inputs are labelled) and that **all** viewer-facing audit strings (filters, timeline event descriptions, verification status, redaction notices, pack labels) are present in **both** `apps/admin/src/locales/en.ts` and `hi.ts` with **no missing key** (extend the existing admin i18n-parity test if present, or add `apps/admin/src/locales/audit-i18n.test.ts` asserting key-set parity). No literal copy in the components.
- [X] T066 Run the quickstart validation ([quickstart.md](./quickstart.md)) end-to-end: apply the migration + confirm the triggers exist (`\d+ "AuditEvent"` shows `audit_event_no_update`/`audit_event_no_delete`); regenerate the contract/client; run the API + admin suites; by hand, exercise the explorer / timeline / verify / evidence-pack and confirm the DB **refuses** an in-band `UPDATE` (the `ERROR: AuditEvent is append-only (feature 009): UPDATE refused`). Confirm every quickstart "what the tests prove" bullet maps to a passing test (SC-001…SC-016). Record any drift.
- [X] T067 Run the full quality gates from the repo root (all must be green before merge — plan Constitution Check XVIII): `pnpm -r typecheck && pnpm -r lint && pnpm -r build`, then with `$env:DATABASE_URL` set to the dev DB run the **sequential** test gate `pnpm -r --workspace-concurrency=1 test` (running the jsdom admin suite concurrently with the api/DB suite thrashes the machine and causes false UI-timeout failures — if an admin/web UI test fails, **re-run that package in isolation** before treating it as a defect), and `pnpm --filter @repo/api-client generate` (contract in sync, no uncommitted drift). Fix any failure that reproduces in an isolated, unloaded re-run; a DB **connection** failure is an environment issue (verify `Test-NetConnection localhost 5434`, `docker start videomeet-pg`), not a code defect.

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: no dependencies — start immediately.
- **Foundational (Phase 2)**: depends on Setup. **BLOCKS every user story** — the hardened store (chain columns +
  `AuditChainHead` + the DB triggers + the recorder/repository chain assignment + the verification service + the
  redaction layer + the retention seam) must exist before any read/evidence/timeline/pack/redaction surface is built.
  Within Phase 2: T003→T004 (schema) → T006 (trigger SQL) → T005 (migration applies both) ; T008→T009→T010 (shared
  canonicaliser, independent of the DB) ; T012 (repo chain assignment, needs T008+T004) → T013 (recorder wiring) ;
  T011 (chain-append test, written before T012/T013) ; T014 (verify test) → T015 (verify service, needs T008+T012) ;
  T016 (redaction) → T017 (its unit test) ; T018 (retention seam) ; T007 (tenant note + export).
- **User Stories (Phases 3–9)**: all depend on Foundational. Built in **priority order** — the **P1** stories first
  (US1 → US2 → US3 → US6 → US4), then the **P2** stories (US5 → US7). US6 is sequenced **before** US4/US5/US7 because
  every read surface returns through the redaction layer it wires in. US5 (timeline) precedes US7 (the pack composes
  the timeline). Each contract-changing phase ends with an `@repo/api-client` regeneration (T023, T039, T044, T049).
- **Frontend (Phase 10)**: depends on the **final** contract (T049) — consolidated after all backend phases so the
  admin surfaces consume a stable client.
- **Polish (Phase 11)**: depends on all desired stories + the frontend being complete.

### User-story dependencies

- **US1 (P1)** — after Foundational. The chain + verification core; everything anchors to it (the `sequence` on every
  item, the verification result in the export/pack). Independently testable (the verify endpoint + the Foundational
  chain tests).
- **US2 (P1)** — after Foundational (the triggers are applied in T005/T006). Almost pure negative tests; independent
  of US1's endpoint. Delivers 008's deferred recording triggers + the 012 consent template.
- **US3 (P1)** — after Foundational (T012/T013). The emit-through-hardened-store + single-store proof; mostly tests
  over the already-upgraded recorder. Independent of the read endpoints.
- **US6 (P1)** — after Foundational (T016). Wires redaction into the explorer/single-event read path; **precedes**
  US4/US5/US7 so they return through it. Independently testable (the redaction + auditor-write-blocked suites).
- **US4 (P1)** — after US6 (the explorer it widens is redaction-aware). Filter + export. Independently testable.
- **US5 (P2)** — after US4 (reuses the "events for a session" predicate factored in T037) + US6 (redaction). Timeline.
  Independently testable.
- **US7 (P2)** — after US5 (composes the timeline) + US1 (embeds verification) + US6 (redaction). Evidence pack.
  Independently testable.

### Within each user story

- API test tasks are written **first** and MUST fail before implementation (Article XV).
- Shared/DTO changes → service → controller → module registration → client regeneration → frontend.
- Story complete (its checkpoint) before moving to the next priority.

### Parallel opportunities

- All Setup `[P]` tasks (T001, T002) run together.
- In Foundational, the **shared-package** track (T008→T009→T010) runs in parallel with the **schema/migration** track
  (T003→T004→T006→T005) and the **redaction/retention** track (T016→T017, T018); they converge at T012/T013 (which
  need both the shared helpers and the schema) and T015 (verify, needs the shared helpers).
- Within a story, the `[P]` test tasks run together; DTO `[P]` tasks run together; the frontend `[P]` page tasks
  (T057, T059) and the `[P]` plumbing (T050, T051, T052, T055) run together.
- The Polish `[P]` suites (T062, T063, T064, T065) run together.
- Because the stories are sequenced by priority (and US6→US4→US5→US7 share the read controller/predicate), they are
  delivered **in order** rather than fully in parallel — but US2 and US3 (mostly tests over Foundational) can proceed
  in parallel with US1 once Foundational is done.

---

## Parallel example: Foundational (Phase 2)

```bash
# Shared-package track (no DB) in parallel with the schema track and the redaction track:
Task T008: "Add canonicaliser + genesis sentinel + chain types to packages/shared/src/audit.ts"
Task T003: "Add sequence/prevHash/hash columns to AuditEvent in schema.prisma"
Task T016: "Create the viewer-role redaction layer apps/api/src/audit/audit-redaction.ts"
Task T018: "Create the AuditRetentionPort seam apps/api/src/audit/audit-retention.port.ts"

# Then the chain-append + verification tests (written before their implementations):
Task T011: "Integration test apps/api/test/audit-hash-chain.spec.ts (append/concurrency/atomicity)"
Task T014: "Integration test apps/api/test/audit-chain-verification.spec.ts (intact/tamper/isolation)"
```

## Parallel example: User Story 6 tests

```bash
Task T031: "Integration test apps/api/test/us6-redaction-by-role.spec.ts (support/auditor/admin, bypass, default-deny)"
Task T032: "Integration test apps/api/test/auditor-write-attempts.spec.ts (no audit-write surface anywhere)"
```

---

## Implementation strategy

### MVP first (the tamper-evidence backbone — US1 + US2 + US3, with US6 redaction)

1. Complete **Phase 1: Setup** (env seam).
2. Complete **Phase 2: Foundational** (CRITICAL — blocks all stories): the chain columns + `AuditChainHead`, the DB
   triggers (audit + consent template + 008 recording), the shared canonicaliser, the recorder/repository chain
   assignment under the advisory lock, the verification service, the redaction layer, the retention seam.
3. Complete **US1** (verify endpoint) → **US2** (DB append-only negatives) → **US3** (emit-through-hardened-store) →
   **US6** (redaction on the read path).
4. **STOP and VALIDATE**: the log is hash-chained, in-band-immutable (DB-refused), every feature's events flow through
   the hardened store, and reads are redacted by role — the constitutional Article XIV backbone is real. This is the
   shippable MVP core (the tasks note: "MVP = write + read + filter").

### Incremental delivery

1. Setup + Foundational → the hardened store is ready (other features already write to it through the frozen interface).
2. US1 → US2 → US3 → US6 → **the tamper-evident, immutable, redacted backbone** (MVP) → validate.
3. US4 → **filter + export** (the V1 day-to-day compliance retrieval) → validate.
4. US5 → **session timeline** (V1 evidence affordance) → validate.
5. US7 → **one-click evidence pack** (the flagship V1 deliverable, seam-complete for 010/012) → validate.
6. Phase 10 frontend → the admin compliance/auditor/support console → validate.
7. Phase 11 polish → tenant-isolation/erasure/independence suites + a11y/i18n + gates.

Each story adds value without breaking the previous; the chain + append-only guarantees established in MVP hold under
every later surface.

### Story → MVP/V1 mapping (blueprint phasing + tasks note)

- **MVP** (core trail): US1 (hash chain + verify), US2 (DB append-only), US3 (emit-through store), US6 (redaction),
  and the write+read+filter spine (US4 filter) — "Sequence the AuditService port + hash-chain + append-only triggers
  first … MVP = write + read + filter".
- **V1** (exportable reports/filters): US4 export, US5 timeline — "evidence packs + timeline polish = V1/V2".
- **V1/V2** (evidence packs): US7 evidence pack — composed now, seam-complete the moment 010/012 land.
- **V2 (designed-for, NOT built tonight, recorded under Deferred dependencies)**: external chain anchoring /
  notarization, evidence-pack org-key signing + PDF certificate, the heavy-session evidence-pack BullMQ async job, and
  the audit-retention sweep **automation** (the default is "retain"; the value/hold is 014's). The chain head + the
  pack format are designed so these add **without** reshape.

---

## Acceptance-criteria → test-task traceability (Article XV)

| Spec criterion | Covered by |
|---|---|
| US1-AS1 (each append: monotonic sequence + prevHash + hash = sha256(canonical content \|\| prevHash)) | T011, T010 |
| US1-AS2 (intact chain → verify reports intact) | T011, T014, T019 |
| US1-AS3 (content edited → detect + pinpoint first broken sequence) | T014, T019 |
| US1-AS4 (event removed / reordered → broken linkage / gap detected) | T014, T019 |
| US1-AS5 (one org tampered → the other org still verifies intact) | T014, T019, T062 |
| US1-AS6 (detected break surfaced + recorded — never silently ignored) | T014, T019 |
| US2-AS1 (UPDATE of an audit row → DB refuses; row unchanged) | T024 |
| US2-AS2 (DELETE of an audit row → DB refuses; row remains) | T024 |
| US2-AS3 (no application code path updates/deletes an audit event — append+read only) | T025 |
| US2-AS4 (consent_record inherits the same append-only template when 012's table exists) | T026 |
| US2-AS5 (enforcement applied via versioned migration — reproducibly present) | T024, T005 |
| US2-AS6 (a normal append still succeeds and is hash-chained) | T024, T011 |
| US3-AS1 (interface unchanged — emitters don't change; every event lands in the hardened store) | T028 |
| US3-AS2 (001 identity event → hash-chained + in the verifiable chain) | T028 |
| US3-AS3 (003 admission + 008 recording events → hash-chained) | T028 |
| US3-AS4 (a mix of features' events → one continuous per-org chain verifies) | T028 |
| US3-AS5 (event commits atomically with the state change; rolled-back leaves none) | T028, T011 |
| US3-AS6 (one audit store — no parallel/duplicate; table + recorder upgraded) | T028, T025 |
| US4-AS1 (filter by actor → exactly that actor's events, org-scoped) | T035 |
| US4-AS2 (filter by session/room → exactly that session's events, stable order) | T035 |
| US4-AS3 (filter by type / time; combined filters intersect) | T035 |
| US4-AS4 (large result → stable pagination, no duplicates/gaps) | T035 |
| US4-AS5 (export of a filtered selection → exactly those events with full fields + verification) | T036 |
| US4-AS6 (auditor export is a read; another org sees none) | T036, T032, T062 |
| US5-AS1 (session lifecycle → chronological single narrative) | T040 |
| US5-AS2 (only that session's events; none leak in) | T040 |
| US5-AS3 (multi-feature events merged into one ordered sequence) | T040 |
| US5-AS4 (support viewer sees sequence/metadata, not bodies/file contents/recording media) | T040, T031 |
| US5-AS5 (equal timestamps → deterministic tiebreak = per-org sequence) | T040 |
| US5-AS6 (another org cannot see the timeline) | T040, T062 |
| US6-AS1 (support sees metadata; sensitive content redacted/absent) | T031, T017 |
| US6-AS2 (auditor read-only; every write blocked — no write surface) | T032, T031, T025 |
| US6-AS3 (admin sees the full permitted trail) | T031 |
| US6-AS4 (crafted request for a redacted field still doesn't return it — serialization-layer) | T031 |
| US6-AS5 (ambiguous field defaults to hidden — default-deny) | T031, T017 |
| US6-AS6 (payload never carries secrets/tokens regardless of role; content redacted on top) | T029, T031 |
| US7-AS1 (one action → a single bundled evidence pack) | T045 |
| US7-AS2 (recording metadata: lifecycle facts, contentHash, access trail) | T045 |
| US7-AS3 (file-access (010) + consent (012) seams present-but-empty; pack complete when they land) | T045 |
| US7-AS4 (pack includes the chain-verification result; break surfaced in the pack) | T045 |
| US7-AS5 (auditor exports read-only; another org → 404) | T045, T062 |
| US7-AS6 (pack respects field-level redaction — metadata/evidence, not private content) | T045, T031 |
| SC-001 (100% hash-chained; verify intact/detect + pinpoint; second-org intact) | T010, T011, T014, T019 |
| SC-002 (100% in-band UPDATE/DELETE refused; no mutation code path) | T024, T025 |
| SC-003 (append-only + chain columns via versioned migration; consent_record template present) | T024, T005, T026 |
| SC-004 (concurrency → zero forks, zero gaps; one well-ordered chain) | T011 |
| SC-005 (001/003/008 events flow through the hardened store via the unchanged interface; one store) | T028 |
| SC-006 (committed change → event; rolled-back → none; no gap) | T011, T028 |
| SC-007 (filter faithful + scoped; stable pagination; export faithful; cross-org none) | T035, T036, T062 |
| SC-008 (timeline only that session, chronological, deterministic tiebreak) | T040 |
| SC-009 (support metadata-only; auditor read-only; serialization-layer; default-deny) | T031, T032, T017 |
| SC-010 (payloads never carry secrets/tokens/bodies/media — scrub before write) | T029, T010 |
| SC-011 (one-click pack: timeline + recording + seams + verification; faithful; auditor read-only; tenant-scoped) | T045 |
| SC-012 (detected break surfaced + recorded + reflected in any pack over the broken segment) | T014, T019, T045 |
| SC-013 (zero cross-org exposure across every surface) | T062 |
| SC-014 (audit log independent of operational logging; not auto-deleted by default) | T064 |
| SC-015 (audit surfaces WCAG 2.2 AA + i18n en+hi) | T065, T058, T060 |
| SC-016 (attribution survives erasure; chain still verifies) | T063 |
| FR-006/FR-007 (DB BEFORE-UPDATE/DELETE triggers; no mutation code path) | T024, T025 |
| FR-008 (consent_record append-only template authored here for 012) | T026 |
| FR-013 (every event records actor/action/target/timestamp/before-after/correlation — the canonical envelope) | T008, T012, T013, T011, T034 |
| FR-014/FR-017 (single frozen interface; one hardened store; emit-through proof) | T028, T013, T025 |
| FR-016 (forbidden-field scrub before write) | T029 |
| FR-022/FR-023/FR-024 (field-level redaction by role; serialization-layer; default-deny; auditor read-only) | T031, T032, T017 |
| FR-025…FR-028 (one-click pack; seams; verification embedded; redaction) | T045 |
| FR-029 (attribution survives erasure — pseudonymous ref) | T063 |
| FR-030 (tenant isolation at the data-access layer across every surface) | T062 |
| FR-031/FR-032 (independent of operational logging; retention defaults to "retain", seamed to 014) | T064 |
| FR-033 (a11y WCAG 2.2 AA + i18n across the audit surfaces) | T065 |

---

## Notes

- [P] tasks = different files, no dependency on an incomplete task.
- [Story] label maps each task to its user story for traceability; Setup / Foundational / Frontend-consolidation /
  Polish carry no story label (per the checklist format), except the consolidated frontend tasks which are tagged by
  the story whose surface they implement.
- Every user story is independently completable and testable; API test tasks are written first and must fail before
  implementation (Article XV). The highest-coverage **critical paths** carry negatives: **(a)** the per-organization
  hash chain + tamper detection (append/concurrency/atomicity + storage-layer-tamper detection pinpointing the first
  break + second-org isolation), **(b)** the DB-enforced append-only (UPDATE/DELETE refused by the trigger + no
  mutation code path), **(c)** serialized-append concurrency (one fork-free/gap-free chain), **(d)** transactional
  atomicity (rolled-back leaves no event/gap), **(e)** emit-through-hardened-store (001/003/008 via the unchanged
  interface + one store), and **(f)** field-level redaction by role (support metadata-only + crafted-request-bypass +
  default-deny + auditor read-only by the absence of a write route); plus the payload scrub, filter/export + tenant
  isolation, timeline determinism, the evidence pack (seam-complete + verification-embedded), and attribution across
  erasure.
- **This feature does NOT create a parallel audit store** (feature-specific standing decision, Article XIV): it
  **UPGRADES** the existing `AuditEvent` table + `AuditRecorder`/`AuditEventsRepository`/`AuditEventsController` that
  feature 001 established — three additive columns + one bookkeeping table + the trigger SQL + chain assignment under
  the advisory lock + the new verification/redaction/timeline/pack services + the generalized read controllers. There
  is **exactly one** audit store (proven by T028/T025).
- **The `AuditPort` recording contract is FROZEN while hardening** (Article XI): `packages/shared/src/audit.ts`'s
  `AuditEventInput`/`AuditPort` are **not** reshaped — emitters 001–008 do **not** change; the chain fields are
  assigned by the recorder, not supplied by callers (the shared file only **adds** the canonicaliser + genesis
  sentinel + chain types + verification-result type). This honors the recorded plan ("Feature 009 replaces the storage
  with the hash-chained tamper-evident backbone WITHOUT changing this contract").
- **The serialization mechanism is a per-organization Postgres advisory lock** taken **inside** the caller's insert
  transaction (`pg_advisory_xact_lock(hashtext(chainKey))` via Prisma `$executeRaw`) — released automatically at
  commit/rollback; the `AuditChainHead` row gives the O(1) tail (next sequence + prevHash) under that lock, and the
  `@@unique([organizationId, sequence])` + the `COALESCE(...)` partial index are the belt-and-suspenders structural
  guard. Different orgs **never** contend (the lock key is the org/`__account__`); org-less account events use the
  dedicated `__account__` chain (R-B/R-C).
- **Append-only is DB-enforced AND applied via versioned migrations** (Article XVI): the `BEFORE UPDATE OR DELETE`
  triggers live in `prisma/migrations-extra/append_only.sql` (the reserved placeholder, **append-only** itself) and
  are pasted into the generated migration's `migration.sql` tail so `migrate deploy` reproduces them in every
  environment. The **same** template is authored for `consent_record` (012's table, `to_regclass`-guarded) and 008's
  recording tables (the placeholder's deferred-to-009 marker) are delivered here.
- **Tamper at the storage layer is simulated for the test** (not a real attack path) by a transaction-local
  `SET LOCAL session_replication_role = 'replica'` that **bypasses** the BEFORE-UPDATE/DELETE trigger, letting the
  test alter/delete/reorder a row and then prove **verification detects it** — the two mechanisms are complementary
  (the triggers prevent in-band mutation, the hash chain detects out-of-band tampering).
- **Redaction is enforced at the data-access/serialization layer** (`audit-redaction.ts`), not the UI — a crafted
  request for a redacted field still cannot retrieve it (FR-023); the admin component only **labels** the
  server-redacted absence (T055). "Support" is a **viewer redaction profile**, not a 7th role — the six-role model
  (001) is fixed; support is modeled as a profile/permission on top of the existing roles (recorded Assumption).
- Backend → `@repo/api-client` regeneration → frontend is a binding order (Articles XI/XIX); `apps/admin` consumes
  `@repo/api-client` **only** and mocks HTTP from the generated OpenAPI via openapi-msw (Articles XIX/XX). The client
  is regenerated after each contract-changing backend phase (T023 verify, T039 explorer+export, T044 timeline, T049
  pack); the recorder/chain hardening (Foundational/US2/US3) changes **no** HTTP contract and carries no regen. The
  evidence-pack **download** is a typed JSON response from the API, **not** a presigned-URL side channel (Article XIX).
- **The write side stays interface-only** — there is deliberately **no** `POST/PATCH/DELETE` under `/audit/**` in the
  contract; audit events arise **only** as a side effect of trust-relevant actions in their owning features through the
  unchanged `AuditRecorder`. The absence of a write route is what makes the read-only auditor's read-onlyness
  **structural** (FR-024) — proven by T032/T025. The **one** place the *system* writes as a side effect of a read is
  the recorded verification finding (T015) — not a user-invokable route.
- **A detected chain break is a result, not an error** (FR-011/FR-027): `GET …/audit/verify` and the evidence pack
  return **200** with `{ intact: false, brokenAtSequence, reason }` — surfaced, recorded, and carried with the
  evidence (the admin shows a non-color-only tamper banner). Over-exposing or swallowing the status would be the harm.
- **Deferred dependencies** (plan): the `consent_record` append-only enforcement (**012** owns the table/content —
  the template is authored + guarded here), the evidence-pack `fileAccess` portion (**010** — seamed present-but-empty,
  populated when 010 emits `file.*` actions), the audit-log retention **value** + legal-hold administration (**014** —
  safe long "retain" default via `AuditRetentionPort`), and the session-timeline ↔ attendance context (**013** owns
  attendance analytics over the same events; this feature owns/serves the timeline). The heavy-session evidence-pack
  async job, external anchoring, pack signing, and PDF certification are **designed-for, not built** (V2) — the chain
  head + pack format accommodate them without reshape. All recorded in plan.md under "Deferred dependencies".
- Tests run against the dev Postgres (`DATABASE_URL` → `postgresql://videomeet:videomeet@localhost:5434/videomeet`)
  with the TEST gate **sequential** (`pnpm -r --workspace-concurrency=1 test`); an admin/web UI-test failure under
  load should be **re-run in isolation** (`pnpm --filter @repo/admin test`) before being treated as a defect, and a DB
  **connection** failure is an environment issue (`docker start videomeet-pg`), not a code defect.
- Commit after each task or logical group; stop at any checkpoint to validate a story independently.
