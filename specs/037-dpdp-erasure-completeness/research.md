# Research: DPDP Erasure & Export Completeness

**Feature ID:** `037-dpdp-erasure-completeness`

Brief record of the key decisions made building the slice, and the alternatives weighed. This feature
extends three already-built modules — 009 (`SubjectDataRegistry`, `ExportFulfiller`, `ErasureExecutor`,
`CryptoShredService`), 025 (`PrismaAuditAdapter` hash-chained `audit_log`), and 026
(`RetentionService`, `APPEND_ONLY_TABLES`) — rather than building from scratch, so several entries note
where it reuses an existing primitive instead of inventing a new one.

## Decisions

### D1 — A central, version-controlled manifest is the authoritative store enumeration (Clarification)
The completeness check cannot trust each feature to self-declare — a feature that *forgets* to register a
provider/eraser would silently pass. **Chosen:** a single version-controlled `PERSONAL_DATA_STORES`
manifest (a TypeScript constant array under `apps/api/src/modules/data-rights-completeness/domain/`),
treated as the authoritative list of every personal-data-bearing store on the platform; the check reads
it and cross-references it against the `SubjectDataRegistry`'s registered providers/erasers and a
parallel `PERSONAL_DATA_EXEMPTIONS` list. A store in the manifest with no registered contributor **and**
eraser, and not covered by a declared exemption, **fails closed**. **Alternative:** self-declaration only
(each feature asserts its own coverage). **Why:** self-declaration is fail-open for the exact bug we must
catch (a forgotten registration); the manifest is the cross-check that makes a forgotten feature visible.
This mirrors 026's `PURGEABLE_TABLES` / `APPEND_ONLY_TABLES` pattern — hard rules as data, not prose.
(Clarification 2026-06-20.)

### D2 — Coverage is a registered property, proven by a test:invariants:gate suite
**Chosen:** the completeness check is realized as a pure domain function `checkCompleteness(manifest,
registeredSources, exemptions)` returning a structured `CompletenessReport` (covered, uncovered,
exempt, orphan-exemption), wired both into a startup assertion and into a dedicated invariant test
`erasure-completeness.invariant.test.ts` in `test:invariants:gate`. The provider/eraser contracts
(`SubjectDataProvider`, `SubjectDataEraser`) gain a `storeKey()` so a registration maps to a manifest
entry by key. **Alternative:** a CI lint over source files. **Why:** the constitution requires safety
invariants proven by `test:invariants:gate` (Art. II/XX); a runtime check over the real registry catches
a store whose registration was removed, which a static lint would miss. (FR-002, FR-014, SC-003.)

### D3 — Generalize 009's registry, do not replace it
**Chosen:** the nine personal-data features (enrollments, submissions, grading, certificates,
discussions, progress, gamification, billing, calendar) each register a `SubjectDataProvider` +
`SubjectDataEraser` against the **existing** `SubjectDataRegistry` at module init, exactly as 009's
`AccountPiiAdapter` / `ConsentDataProvider` do today. **Alternative:** a new registry owned by this
feature. **Why:** 009 already inverts the dependency correctly (registry never imports the features);
duplicating it would fork the contract. This slice only *adds* the `storeKey()` discriminator and the
completeness cross-check. (FR-001.)

### D4 — Move fulfilment to a worker via the existing outbox relay + BullMQ, not inline
009 fulfils export/erasure **inline on the request path** (its own plan flags this). **Chosen:** the
request endpoints stay (accept → persist `pending` → emit a domain event via `appendToOutbox`), and a
new single-owner subscriber (registered on the worker's `InMemoryEventBus` and/or a BullMQ
`data-rights.export` / `data-rights.erasure` queue) drives `ExportFulfiller.fulfill` /
`ErasureExecutor.execute` off the request path. The relay already does FOR UPDATE SKIP LOCKED claim +
retry/backoff + dead-letter (`OutboxRepository.markFailed` routes to `status='dead'`; BullMQ
`removeOnFail:false` keeps the failed job as the DLQ). **Alternative:** keep inline fulfilment.
**Why:** FR-005 requires fulfilment off the request path; the 003 relay already gives durable retry +
DLQ, so we reuse it rather than build a second mechanism. (FR-005, FR-007, SC-007.)

### D5 — Idempotency reuses the existing once-per-subject + status guards
**Chosen:** retry-safety relies on the primitives already in place — `ErasureRequest`
`@@unique(tenant_id, subject_id)` (once-per-subject), the `status === 'completed'` short-circuits at the
top of `ExportFulfiller.fulfill` / `ErasureExecutor.execute`, and per-eraser idempotency (crypto-shred is
an upsert; pseudonymize/scrub are by-subject overwrites). A re-run after a partial attempt re-invokes the
erasers (safe to repeat) and only then marks `completed`. **Alternative:** a generic Idempotency-Key
store keyed on the job. **Why:** the per-subject unique + status guard already gives exactly-once-effect
without a second dedup table; the erasers are inherently convergent. (FR-006, SC-004.)

### D6 — Erased-subject references resolve via a per-subject pseudonym, audit rows are never rewritten
The hash-chained `audit_log` (025) is append-only — its `actorId`/`resourceId` cannot be UPDATEd without
breaking the chain. **Chosen:** an `ErasedSubjectReference` table maps `(tenant_id, subject_id)` to a
stable opaque pseudonym minted at erasure; the audit *read* path (`AuditService.list`) resolves any
`actorId` belonging to an erased subject to that pseudonym at projection time, leaving the stored row
(and its hash) untouched. The chain still verifies; identity no longer resurfaces. **Alternative:**
overwrite `actorId` in place. **Why:** overwriting would break the tamper-evidence hash chain
(`verifyAuditChain`) and violate the append-only invariant (Art. II/IX); resolve-on-read keeps both the
chain and the erasure guarantee. The pseudonym is minted from the destroyed crypto-shred key context so
it is stable and non-reversible. (FR-008, FR-009, SC-005.)

### D7 — Legal hold is an org-scoped authority that blocks erasure, never auto-expires (Clarification)
**Chosen:** a `LegalHold` entity placed/lifted only by an actor with org-scoped compliance authority
(`PolicyService` — `org_admin`+ within the org, or `super_admin`), enforced in the application layer.
`requestErasure` and the erasure worker both check for an active hold: a hold present ⇒ the erasure is
recorded/resumed as `held` rather than executed. Holds carry no expiry column and are lifted only by an
explicit `liftHold`. Lifting an active hold re-enqueues any `held` erasure for the subject. **Alternative:**
auto-expiring holds, or any-admin authority. **Why:** the clarification fixes explicit-lift-only (legal
duty is fail-closed) and org-scoped authority (per 008). (FR-010, FR-011, FR-016, SC-006.)

### D8 — A configurable 30-day suspension SLA escalates held erasures, scheduled like 026's purge
**Chosen:** a scheduled sweep (`HeldErasureEscalationJob`, run in the worker like 026's purge) finds
erasures in `held` state whose `heldAt` is older than `HELD_ERASURE_SLA_DAYS` (default 30, env-overridable)
and writes a `data_rights.erasure_hold_escalated` audit record + notifies the compliance operator
(via the outbox), so an indefinite hold is never silent. The hold itself stays in place. **Alternative:**
no escalation, or auto-lift at SLA. **Why:** the clarification fixes "escalate, do not auto-lift"; auto-
lifting would defeat the legal hold. (FR-016, SC-006.)

### D9 — In-flight export is cancelled and its copy scrubbed as part of erasure (Clarification)
**Chosen:** `ErasureExecutor.execute` first cancels any in-flight (`pending`/`processing`)
`DataExportRequest` for the subject (marking it `cancelled`) and calls `DataExportRepository.scrubForSubject`
— which already exists and nulls the cleartext `result` snapshot — **before** marking the erasure
`completed`. The erasure is not `completed` while any cleartext export copy of the subject survives.
**Alternative:** let the export finish then scrub. **Why:** the clarification fixes cancel-and-scrub-first
(never leave a fresh cleartext copy of an erased subject — fail-closed for privacy). 009 already exposes
`scrubForSubject`; this adds the cancel + ordering guarantee. (FR-015.)

### D10 — Dead-letter state is observable to the requester via the request status
**Chosen:** the export/erasure `status` enum gains terminal `dead` (DLQ) alongside `held`; `getExport`/
`getErasure` surface it so the requester sees "set aside for operator attention". The worker routes a
repeatedly-failing job to `dead` (outbox `markFailed` → `status='dead'`; BullMQ failed-retention) and
mirrors that onto the request row. **Alternative:** a separate operator-only DLQ view. **Why:** FR-007
requires the dead-letter state remain observable to the requester, not just the operator. (FR-007, SC-007.)

### D11 — Every sensitive action writes a redacted append-only audit record (reuse 025)
**Chosen:** placing/lifting a hold, accepting a request, completing an export/erasure, routing to the DLQ,
escalating a held erasure, and resolving audit references all call the existing `AuditRecordPort`
(`PrismaAuditAdapter`) with subject-ref/resource only — never the personal data. **Alternative:** new
audit surface. **Why:** 025 already hash-chains and redacts; reuse keeps one audit owner. (FR-013.)

## Open follow-ups (carried, not blocking)
- Field-level envelope encryption under the crypto-shred key (009 deferred it; pseudonymize/scrub still
  satisfies the erasure guarantee for the current data set). (D6)
- A dedicated admin/compliance UI for the legal-hold queue and DLQ review (apps/admin) — backend-first;
  UI ships with the admin compliance surface.
- Pulling the manifest into a build-time codegen check in addition to the runtime invariant, once the
  store list stabilizes. (D2)
- A BullMQ-native (vs. outbox-relay) path for export/erasure if fan-out latency becomes a concern; both
  are available from `@repo/jobs`. (D4)
