# Phase 0 Research: Personal-Data Breach Notification (022)

Reverse-documented from the **shipped, merged** implementation (`apps/api/src/breach/*`, `apps/api/src/audit/breach-events.ts`, `apps/api/test/breach-notification.spec.ts`, the schema `Feature 022` block, and the `append_only.sql` `Feature 022` block). Each R-item records the design decision **actually taken** in the code, its rationale, and the alternative rejected. No `NEEDS CLARIFICATION` remains.

Conventions reused from the scaffold (so we do not rediscover them):

- The 016 delivery seam (`NotificationDeliveryService.deliver`, `NotificationRecipientsService`) and the 009 audit recorder (`AuditRecorder.record`) are **frozen ports** consumed UNCHANGED — the dispatcher only adds two `NotificationKind` enum values + two `*-events.ts` audit actions additively (Article XI).
- Append-only evidence tables use the shared `audit_append_only()` trigger function authored in `migrations-extra/append_only.sql` and pasted into the generated migration tail (Article XVI; the `audit_event`/`consent_record`/`erasure_execution` precedent).
- The authorization chain is the global `AuthGuard` → `PermissionsGuard`; `@OrgScoped` binds `:orgId` to the actor's ACTIVE membership; `@RequirePermission` checks `ROLE_PERMISSIONS`; default-deny is the mechanism (a non-`@Public` route with no satisfiable permission is 403).

---

## R1 — Reuse-vs-new-module: a NEW sibling org-admin module

**Decision.** A new module `apps/api/src/breach` (`BreachModule`) that OWNS the breach-incident lifecycle + the append-only evidence ledger and CONSUMES the frozen seams. Its imports are one-way: `breach → NotificationsModule + AuditModule + RbacModule + AuthModule`. **Nothing imports `BreachModule`**, so the import graph stays acyclic (the integrations/rights-request precedent).

**Rationale.** Breach notification is a distinct DPDP obligation (s.8(6)) with its own lifecycle, its own evidence table, and its own permissions — it is a peer of the other org-admin compliance planes, not a sub-feature of notifications or audit. Keeping it a leaf in the import graph means it can consume the delivery + audit seams without any risk of a cycle.

**Alternative rejected.** Folding the workflow into `NotificationsModule` — rejected: it would couple a compliance lifecycle (status machine + immutable evidence) to the generic delivery seam and invert the dependency direction (notifications would have to know about incidents), risking a cycle.

---

## R2 — Reuse the 016 delivery port unchanged (no new transport)

**Decision.** The `BreachNotificationDispatcher` delivers BOTH the Board notice and every principal notice through `NotificationDeliveryService.deliver` with two new `NotificationKind` values (`BREACH_BOARD_NOTICE`, `BREACH_PRINCIPAL_NOTICE`) and `auditNotable: true`. Recipients are resolved by the existing `NotificationRecipientsService.accountRecipient` / `guestRecipient`; the raw address is PII-minimized into a `recipientRef` by 016 and never persists in clear. The Board recipient is a single synthetic, non-routable, env-configured address (`BREACH_BOARD_NOTICE_ADDRESS`, default `dpb@notices.invalid`).

**Rationale.** "No-live-send" is the standing decision — the email transport is an adapter that never sends in dev/tests. Reusing 016 inherits its template rendering (en + hi built-ins), its comm-preference handling, its `NotificationLog` dedupe, and its PII-minimization for free; the breach feature adds zero new transport code.

**Alternative rejected.** A bespoke breach mailer — rejected: it would duplicate the delivery log, the dedupe guard, and the redaction discipline, and would bypass the single notification surface.

---

## R3 — Singleton services with explicit `organizationId` (the request-scope discipline)

**Decision.** `BreachService`, `BreachCohortService`, and `BreachNotificationDispatcher` are all **singletons** that inject the RAW `PRISMA` client and scope **every** query by an explicit `organizationId` filter. The controller resolves `organizationId` + the `RequestActor` from the guard-populated request and passes them as explicit arguments to the service.

**Rationale.** The dispatcher is a singleton collaborator of the service; a singleton CANNOT inject the request-scoped `TenantPrismaService` (that would either fail DI or silently capture the wrong request). So the breach plane follows the `EntitlementService`/sweeper precedent: be a singleton, take `organizationId` explicitly, and never trust a caller-supplied id list to cross the tenant boundary. The `TENANT-ISOLATED-COHORT` test proves org B's attendance never appears in org A's cohort and a foreign incident id is 404.

**Alternative rejected.** Making the services request-scoped to reuse `TenantPrismaService` — rejected: request-scope is contagious (it would force the dispatcher request-scoped too) and is unnecessary once every query carries an explicit org filter.

---

## R4 — Idempotent dispatch: compute-then-create, two unique guards

**Decision.** `dispatchOne` is **compute-then-create**:
1. **Compute** — call the 016 `deliver()` FIRST. The 016 `NotificationLog.dedupeKey @@unique` makes the send exactly-once: a retry returns the SAME log id with NO second send.
2. **Create** — write ONE append-only `BreachNotification` row carrying the resolved `notificationLogId` + outcome, keyed by `dedupeKey = {incidentId}:{audience}:{recipientRef}` (`@unique`). A P2002 on insert means a prior `notify` already recorded this recipient → **DEDUPED** (counted, no second row, no exception propagated). The row is never updated afterwards (the append-only trigger refuses UPDATE/DELETE).

**Rationale.** Two layered unique guards make a re-fired `notify` (a retry, a double-click) a no-op at BOTH the send layer (016) and the evidence layer (breach). The `IDEMPOTENT-DISPATCH` test proves notify-twice → exactly one `NotificationLog` AND one `BreachNotification` per recipient (3 each), with the second board audit event recording `recordedCount: 0, dedupedCount: 1`. Delivering before recording (not the reverse) guarantees the ledger never claims a send that did not happen.

**Alternative rejected.** Record-then-send, or an in-memory "already notified" flag — rejected: record-then-send could leave a ledger row for a send that failed; an in-memory flag does not survive a restart or a second process and is not crash-safe. The `NOTIFYING` status flip exists precisely so a crash mid-dispatch is observable and a re-fire safely resumes.

---

## R5 — No-notify-before-assess (default-deny posture)

**Decision.** `notify()` on an `OPEN` (un-assessed) incident throws **409 `BREACH_NOT_ASSESSED`** — dispatching NOTHING and writing NO ledger row. The cohort counts MUST be persisted by `assess` (status ≥ `ASSESSED`) first. A `CLOSED` incident → 409 `BREACH_INVALID_STATE`.

**Rationale.** Default-deny (Article XII): the safe default for a dispatch action is to refuse until the precondition (an assessed cohort) is provably met. The `NO-NOTIFY-BEFORE-ASSESS` test proves a premature `notify` is 409, leaves zero ledger rows, and the incident still `OPEN`.

**Alternative rejected.** Auto-assessing inside `notify` — rejected: it would conflate the deliberate "I have understood the blast radius" admin step with the irreversible "I have notified the Board + every principal" step, removing the human checkpoint.

---

## R6 — Re-derive the cohort at dispatch time; exclude erased principals (FR-009)

**Decision.** `notify` re-derives the cohort **at dispatch time** (not reusing the assess-time snapshot), and the dispatcher resolves-away any account/guest with no deliverable recipient. `BreachCohortService` excludes any `GuestIdentity` with `erasedAt` set — both at the `meetingRef` query (`erasedAt: null`) AND via a second pass that drops any attendance-referenced guest since erased.

**Rationale.** An erased Data Principal must NEVER be re-contacted (DPDP erasure right). A guest may be erased between `assess` and `notify`; re-deriving at dispatch time and double-checking `erasedAt` guarantees the erasure wins. The erased-guest exclusion test proves an erased guest is excluded from the cohort count AND yields zero `GUEST` ledger rows.

**Alternative rejected.** Notifying the assess-time snapshot — rejected: it could re-contact a principal erased after assess, violating the erasure right.

---

## R7 — PII-free audit (Article XIV)

**Decision.** Five typed audit constructors in `breach-events.ts` (`breach.incident_opened`, `breach.assessed`, `breach.board_notified`, `breach.principals_notified`, `breach.incident_closed`), each recorded through the 009 hash-chained `AuditRecorder`. The parameter shapes structurally EXCLUDE the description body, any recipient address, and any affected-principal identity list — payloads carry only ids / the human `reference` / status / severity / class **labels** / cohort + dispatch **counts**.

**Rationale.** The breach description and the principal identities are exactly the sensitive data an audit trail must NOT amplify. Encoding the exclusion in the constructor signatures (not just convention) means a future caller cannot accidentally pass a forbidden field. The `AUDIT-COVERAGE-PII-FREE` test files a breach with a `SECRET-XYZ` description + a named member + a named guest, then asserts none of those strings (nor the guest id, nor the synthetic notice address) appears in any audit payload, and that all five actions are recorded.

**Alternative rejected.** A generic "dump the changed row" audit event — rejected: it would carry the description body + recipient identifiers straight into the immutable hash chain.

---

## R8 — The mutable-lifecycle / append-only-evidence split (encryption + immutability posture)

**Decision.** Two tables with opposite mutability: `BreachIncident` is MUTABLE (a status lifecycle needs UPDATE) and gets NO DB trigger; `BreachNotification` is APPEND-ONLY (per-dispatch evidence) and is DB-immutable via `breach_notification_no_update` + `breach_notification_no_delete` triggers (the shared `audit_append_only()` function). There is **no field-level encryption-at-rest** in this feature — the only narrative field (`description`) is PII-light by contract and is never propagated; the raw recipient address never persists (016 minimizes it).

**Rationale.** A lifecycle and its evidence have genuinely different integrity needs: the lifecycle must transition; the evidence must be tamper-evident. Splitting them lets each get the right guarantee at the DB level (the `erasure_execution` compute-then-create precedent). The `APPEND-ONLY-BREACH-NOTIFICATION` test proves both: a `breach_notification` UPDATE/DELETE rejects while a `breach_incident` UPDATE succeeds.

**Alternative rejected.** One table with a status column made append-only — rejected: an append-only status row cannot transition (you would need a new row per transition + a "latest" projection), which is heavier than a mutable lifecycle plus a separate immutable evidence ledger.

---

## R9 — RBAC: two new permissions, Auditor read-only (default-deny + least privilege)

**Decision.** Two permissions added to `packages/shared/src/rbac.ts`: `breach:read` (Owner, Admin, Auditor — non-mutating, mirrors `audit:read`) and `breach:manage` (Owner, Admin only — in BOTH `MUTATING_PERMISSIONS` and `PRIVILEGED_PERMISSIONS`, so it is MFA-gated). The reads (`list`, `get`) require `breach:read`; the lifecycle mutations (`create`, `assess`, `notify`, `close`) require `breach:manage`.

**Rationale.** Filing/assessing/notifying/closing a breach mutates trust-relevant org state and is privileged; viewing the register + an incident's evidence is a read an Auditor must have. The `RBAC-DEFAULT-DENY` test proves a PARTICIPANT is 403 everywhere, and an AUDITOR is 200 on the two GETs but 403 on every manage route. The shared `rbac.test.ts` proves `breach:read` is absent from `MUTATING_PERMISSIONS`/`PRIVILEGED_PERMISSIONS` (Auditor stays read-only) and `breach:manage` is held by `{OWNER, ADMIN}` only.

**Alternative rejected.** A single `breach:manage` covering reads too — rejected: it would deny the Auditor the read it needs and over-grant the write to anyone who can read.

---

## Deferred (recorded, not built tonight)

- **`@Cron` 72h-deadline reminder sweeper** (`BREACH_DEADLINE_SWEEP_ENABLED`) flagging un-notified incidents — deferred; not needed for a correct, idempotent, request-driven slice (the analytics-refresh sweeper pattern: env-gated, directly-invocable, `SKIP LOCKED`, idempotent).
- **Live Board / email transport** — stays behind the existing no-live-send adapter (an operational swap, no interface change).
- **A web/admin UI surface** — API + contract only (the per-feature build cadence).
- **Per-principal localized notice content beyond the en/hi built-ins.**
