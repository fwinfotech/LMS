# Phase 1 — Data Model: Personal-Data Breach Notification (022)

Reverse-documented from the **shipped, merged** schema (`packages/database/prisma/schema.prisma`, the `Feature 022` block) + the append-only trigger (`packages/database/prisma/migrations-extra/append_only.sql`). All changes are **additive**: two new owned models, five new enums, two `NotificationKind` enum values (016), and additive `Organization` back-relations. No existing model is altered.

**Tenant scoping rule (Article VII).** Both owned models carry `organizationId` and an `Organization` relation (`onDelete: Cascade`). The breach module's services are **singletons** (the dispatcher cannot consume the request-scoped `TenantPrismaService`), so they scope **every** query by an explicit `organizationId` filter on the raw `PRISMA` client (the `EntitlementService`/sweeper precedent). A foreign `:orgId`/`:id` is **404** — indistinguishable from nonexistent.

**Mutable-vs-append-only split (the deliberate design).** `BreachIncident` is **MUTABLE** (it carries a status lifecycle that needs `UPDATE`) and gets **no trigger**. `BreachNotification` is **APPEND-ONLY** per-dispatch evidence (compute-then-create, never updated) and is DB-immutable via the shared `audit_append_only()` trigger function — the `audit_event` / `consent_record` / `erasure_execution` template.

**PII-minimization rule (Article XIV).** The `BreachIncident.description` (PII-light free text) is the ONLY narrative field, and it is **never** copied into an audit payload or a notice body. `affectedDataClasses` holds class **labels** (`"contact"`, `"health"`) — never values. The evidence ledger holds ids + an outcome + a PII-free `reason` only; the raw recipient address never persists (016 minimizes it into a `recipientRef`).

---

## 1. Enums (additive)

```prisma
/// The breach-incident lifecycle (DPDP s.8(6)). OPEN (filed) → ASSESSED (cohort derived +
/// counts persisted) → NOTIFYING (dispatch in flight; a crash mid-dispatch is observable)
/// → NOTIFIED (Board + principals dispatched) → CLOSED (resolved). NO-NOTIFY-BEFORE-ASSESS:
/// notify() on an OPEN incident is refused (409 BREACH_NOT_ASSESSED).
enum BreachIncidentStatus {
  OPEN
  ASSESSED
  NOTIFYING
  NOTIFIED
  CLOSED
}

/// Breach severity scale (informational; recorded in audit, never gates dispatch).
enum BreachSeverity {
  LOW
  MEDIUM
  HIGH
  CRITICAL
}

/// The notice audience for an evidence-ledger row. BOARD = the Data Protection Board
/// (one synthetic recipient per incident); PRINCIPAL = one affected Data Principal.
enum BreachAudience {
  BOARD
  PRINCIPAL
}

/// The recipient kind for an evidence-ledger row. BOARD = the synthetic Board recipient;
/// ACCOUNT = an org member principal; GUEST = an identified (non-erased) guest principal.
enum BreachRecipientKind {
  BOARD
  ACCOUNT
  GUEST
}

/// The per-dispatch ledger outcome. RECORDED = delivered through 016 + logged once;
/// SUPPRESSED = 016 returned SUPPRESSED (the reason is PII-free); DEDUPED is the COUNTED
/// outcome of a P2002 re-fire (a duplicate row is never written — so DEDUPED is observed
/// in the audit counts, not persisted as a row status by the happy path).
enum BreachNotificationStatus {
  RECORDED
  DEDUPED
  SUPPRESSED
}
```

Plus two additive members on the existing 016 `NotificationKind` enum (so the dispatcher can deliver through the unchanged 016 seam):

```prisma
enum NotificationKind {
  // … existing kinds …
  BREACH_BOARD_NOTICE       // the single Data Protection Board notice
  BREACH_PRINCIPAL_NOTICE   // one notice per affected Data Principal
}
```

---

## 2. `BreachIncident` — the breach-incident lifecycle (MUTABLE)

**Owns** the s.8(6) workflow record + its derived cohort counts. Mirrors the org-admin lifecycle pattern; status is mutable by design.

```prisma
model BreachIncident {
  id                   String               @id @default(uuid())
  organizationId       String               // tenant scope (Article VII)
  reference            String               // human reference, e.g. BR-2026-0001 (unique per org)
  description          String               // PII-light free text — NEVER copied into audit/notice
  discoveredAt         DateTime
  affectedDataClasses  String[]             // data-class LABELS only (e.g. 'contact', 'health') — never values
  affectedMeetingIds   String[]             // the meetings whose participants form the cohort
  affectedRecordingIds String[]             // affected recordings (resolved to their meetings during assess)
  severity             BreachSeverity       @default(MEDIUM)
  status               BreachIncidentStatus @default(OPEN)
  cohortAccountCount   Int                  @default(0)  // persisted by assess (no notify before assess)
  cohortGuestCount     Int                  @default(0)
  boardNotifiedAt      DateTime?
  principalsNotifiedAt DateTime?
  closedAt             DateTime?
  openedByAccountId    String
  correlationId        String               // Article XIII
  createdAt            DateTime             @default(now())
  updatedAt            DateTime             @updatedAt

  organization  Organization         @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  notifications BreachNotification[]

  @@unique([organizationId, reference])
  @@index([organizationId, status, createdAt])
  @@map("breach_incident")
}
```

- **Tenant-scoping field:** `organizationId`.
- **Append-only?** No — **intentionally mutable** (the status flips through the lifecycle; `assess` writes cohort counts; `notify`/`close` stamp the timestamps). The `APPEND-ONLY-BREACH-NOTIFICATION` test proves a raw `breachIncident.update` **succeeds** (e.g. setting `severity: 'CRITICAL'`), confirming there is no trigger here.
- **`@@unique([organizationId, reference])`:** the human `BR-YYYY-NNNN` reference is unique per org. `BreachService.nextReference` allocates it by counting existing rows for the year-prefix and retrying on a P2002 collision (server-authoritative).
- **`@@index([organizationId, status, createdAt])`:** the register list query (`list`) filters by org (+ optional status) ordered `createdAt desc`.
- **Lifecycle (guarded flips, all via org-scoped `updateMany`):**
  - `create` → `OPEN` (allocates `reference`, snapshots the affected-meeting/recording id arrays + class labels + severity).
  - `assess` → `OPEN`/`ASSESSED` → `ASSESSED` (idempotent re-assess refreshes counts in place); persists `cohortAccountCount` + `cohortGuestCount`.
  - `notify` → `ASSESSED`/`NOTIFYING`/`NOTIFIED` → `NOTIFYING`, dispatch, then → `NOTIFIED`; stamps `boardNotifiedAt` + `principalsNotifiedAt`. **Guard:** an `OPEN` incident → 409 `BREACH_NOT_ASSESSED` (nothing dispatched); a `CLOSED` incident → 409 `BREACH_INVALID_STATE`.
  - `close` → not-`CLOSED` → `CLOSED`; stamps `closedAt`. Closing an already-`CLOSED` incident is an idempotent 200 no-op.
- **Key invariant:** `NO-NOTIFY-BEFORE-ASSESS` — the cohort counts MUST be persisted (status ≥ `ASSESSED`) before any dispatch.

---

## 3. `BreachNotification` — the per-dispatch evidence ledger (APPEND-ONLY)

**Owns** one immutable row per `(incident, audience, recipient)` dispatch — the s.8(6) "who was notified" evidence. Written compute-then-create, never updated.

```prisma
model BreachNotification {
  id                 String                   @id @default(uuid())
  organizationId     String                   // tenant scope (Article VII)
  incidentId         String
  audience           BreachAudience
  recipientKind      BreachRecipientKind
  recipientAccountId String?
  recipientGuestId   String?
  notificationLogId  String?                  // the 016 NotificationLog row id (the delivery-log evidence)
  dedupeKey          String                   @unique  // `{incidentId}:{audience}:{recipientRef}` — idempotency guard
  status             BreachNotificationStatus
  reason             String?                  // PII-free reason for a DEDUPED/SUPPRESSED outcome
  correlationId      String
  createdAt          DateTime                 @default(now())

  incident     BreachIncident @relation(fields: [incidentId], references: [id], onDelete: Cascade)
  organization Organization   @relation(fields: [organizationId], references: [id], onDelete: Cascade)

  @@index([organizationId, incidentId])
  @@map("breach_notification")
}
```

- **Tenant-scoping field:** `organizationId` (denormalized for org-scoped ledger reads).
- **Append-only?** **Yes (DB-enforced).** The `append_only.sql` block installs `breach_notification_no_update` (BEFORE UPDATE) + `breach_notification_no_delete` (BEFORE DELETE) triggers, both running the shared `audit_append_only()` function which raises and aborts. The `APPEND-ONLY-BREACH-NOTIFICATION` test proves a raw `breachNotification.update` AND `breachNotification.delete` both **reject**.
- **`dedupeKey @unique`:** the idempotency guard. Shape = `{incidentId}:{audience}:{recipientRef}` (`BreachNotificationDispatcher.dedupeKey`), where `recipientRef` is `board` (Board), `acct:{accountId}`, or `guest:{guestId}`. A P2002 on insert means a prior `notify` already recorded this recipient → **DEDUPED no-op** (the existing row IS the evidence). This is the `IDEMPOTENT-DISPATCH` invariant at the ledger layer.
- **`notificationLogId`:** the resolved 016 `NotificationLog` row id from `deliver()` — links the evidence row to the delivery-log evidence (nullable when the 016 outcome carried none).
- **`recipientAccountId` / `recipientGuestId`:** exactly one is set for a `PRINCIPAL` row (both null for the synthetic `BOARD` row).
- **`@@index([organizationId, incidentId])`:** the per-incident ledger read (`include: { notifications }` ordered `createdAt asc`).
- **Key invariants:** exactly one row per recipient per incident (the `IDEMPOTENT-DISPATCH` test asserts 3 rows — 1 Board + 1 account + 1 guest — after two `notify` calls); an erased guest yields NO `GUEST` row (the erased-guest exclusion test asserts zero `recipientKind: 'GUEST'` rows).

---

## 4. Models READ (not owned) for cohort derivation

`BreachCohortService.derive` reads — never writes — these existing models, all org-scoped, to compute the affected-principal blast radius (FR-002, FR-009):

| Model | Read | Role in cohort |
| --- | --- | --- |
| `Recording` | `id ∈ affectedRecordingIds`, `organizationId` → `meetingId` | resolves affected recordings to their meetings, folded into the affected-meeting set |
| `AttendanceRecord` | `meetingId ∈ {meetings}`, `organizationId` → `accountId` / `guestIdentityId` | every attendee of an affected meeting becomes a candidate principal |
| `GuestIdentity` | `meetingRef ∈ {meetings}`, `organizationId`, `erasedAt: null` | identified guests scoped to the affected meetings; **erased guests excluded** (FR-009) |
| `Organization` | `id = organizationId` → `name` | the org name placeholder in the notice (no PII) |

The cohort de-duplicates account ids and guest ids into DISTINCT sets, then drops any guest id whose `GuestIdentity` has since been erased (a second `erasedAt: null` pass). Accounts are not soft-erased here (account erasure removes the row), so an account id present in attendance is a live principal. The dispatcher additionally resolves-away an account/guest with no deliverable recipient (`accountRecipient`/`guestRecipient` returning `null`) — never re-contacted, never a silent drop into a duplicate.

---

## 5. `Organization` back-relations (additive)

`Organization` gains two additive list back-relations only (no field change): `breachIncidents BreachIncident[]` and `breachNotifications BreachNotification[]`.

---

## Cross-references

- API surface (the human-readable excerpt of the emitted contract): [contracts/README.md](./contracts/README.md).
- Design decisions + rationale: [research.md](./research.md).
- A concrete end-to-end walkthrough: [quickstart.md](./quickstart.md).
- FR/SC → status + proving test: [checklists/requirements.md](./checklists/requirements.md).
