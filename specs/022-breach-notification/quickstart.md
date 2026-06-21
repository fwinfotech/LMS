# Quickstart: Personal-Data Breach Notification (022)

How to exercise feature 022 against its **real** endpoints. All delivery is **no-live-send** (the 016 transport never sends in dev/tests; the Board address is the synthetic, non-routable `BREACH_BOARD_NOTICE_ADDRESS`, default `dpb@notices.invalid`). References [data-model.md](./data-model.md) and [contracts/README.md](./contracts/README.md); does not duplicate field lists.

All routes are org-scoped under `/orgs/{orgId}`, `@OrgScoped()`. The lifecycle mutations need **`breach:manage`** (Owner/Admin, MFA-gated); the reads need **`breach:read`** (Owner/Admin/Auditor). Auth = the Bearer session token (001). A foreign `:orgId`/`:id` → **404 `BREACH_INCIDENT_NOT_FOUND`** (tenant isolation, indistinguishable from nonexistent).

## Prerequisites

- Postgres dev cluster up on `localhost:5434` (Postgres.app cluster; see `memory/local-db-setup.md`).
- From repo root: `pnpm install` (regenerates the Prisma client).
- `export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"`.

## 1. Apply the migration (additive)

```bash
pnpm --filter @repo/database migrate:dev -- --name 022_breach_notification
```
Adds `breach_incident` (mutable) + `breach_notification` (append-only `@@map`) + the five breach enums + the two `NotificationKind` values + the `Organization` back-relations. The `breach_notification` append-only DO-block (the `breach_notification_no_update` / `breach_notification_no_delete` triggers reusing `audit_append_only()`) is in `migrations-extra/append_only.sql` and pasted into the generated migration tail (Article XVI). `breach_incident` deliberately gets **no** trigger. Verify it is additive:
```bash
pnpm --filter @repo/database exec prisma migrate status
```

## 2. Env (no-live-send default)

`apps/api/.env` — has a safe dev default:
```
BREACH_BOARD_NOTICE_ADDRESS=dpb@notices.invalid   # synthetic, non-routable Board recipient (no-live-send)
```

## 3. Regenerate the API contract + client

```bash
pnpm --filter @repo/api-client generate   # runs openapi:emit first, then regenerates packages/api-client/src/schema.ts
```
The two new `NotificationKind` enum values + the breach DTOs land in the emitted `apps/api/openapi.json`; frontends consume `@repo/api-client` only (Article XIX). Commit `packages/api-client/src/schema.ts`.

## 4. Happy path: file → assess → notify → close (US1–US3, US5)

As an Owner/Admin (with MFA), driving an incident whose affected meeting has one member attendee + one identified-guest attendee:

1. **File** — `POST /orgs/{orgId}/breach-incidents` (`breach:manage`)
   ```jsonc
   {
     "description": "Unauthorized export of session metadata",  // PII-light; never copied into audit/notice
     "discoveredAt": "2026-06-21T09:00:00.000Z",
     "severity": "HIGH",                                        // optional, default MEDIUM
     "affectedDataClasses": ["contact", "attendance"],          // labels only
     "affectedMeetingIds": ["<meetingId>"],                     // the cohort source
     "affectedRecordingIds": []                                 // optional; resolved to meetings at assess
   }
   ```
   → **201** `{ status: "OPEN", reference: "BR-2026-0001", … }` (reference matches `^BR-\d{4}-\d{4}$`). Audit `breach.incident_opened`.

2. **Assess** — `POST /orgs/{orgId}/breach-incidents/{id}/assess` (`breach:manage`)
   → **200** `{ status: "ASSESSED", cohortAccountCount: 1, cohortGuestCount: 1 }`. The cohort is derived from `AttendanceRecord` + `Recording.meetingId` + (non-erased) `GuestIdentity`, scoped to the org. Audit `breach.assessed` (COUNTS only).

3. **Notify** — `POST /orgs/{orgId}/breach-incidents/{id}/notify` (`breach:manage`)
   → **200** `{ status: "NOTIFIED", boardNotifiedAt: <ts>, principalsNotifiedAt: <ts>, notifications: [ … ] }`. The ledger has exactly **3** rows: one `BOARD` + two `PRINCIPAL` (the account + the guest), all `status: "RECORDED"`. One `BREACH_BOARD_NOTICE` + two `BREACH_PRINCIPAL_NOTICE` delivered through 016. Audit `breach.board_notified` + `breach.principals_notified` (COUNTS only).

4. **Close** — `POST /orgs/{orgId}/breach-incidents/{id}/close` (`breach:manage`)
   → **200** `{ status: "CLOSED", closedAt: <ts> }`. Audit `breach.incident_closed`.

5. **Read** — `GET /orgs/{orgId}/breach-incidents` (register; `breach:read`) and `GET /orgs/{orgId}/breach-incidents/{id}` (one incident + its evidence ledger; `breach:read`). An Auditor may read both, mutate nothing.

## 5. Idempotent re-notify (US4)

Re-fire `POST …/{id}/notify` (a retry / double-click) → **200** again, but **no second send and no duplicate ledger row**: still 3 `BreachNotification` rows + 3 `NotificationLog` rows for the incident. The second `breach.board_notified` audit event records `recordedCount: 0, dedupedCount: 1` (the `dedupeKey {incidentId}:{audience}:{recipientRef}` + the 016 `NotificationLog.dedupeKey` both held). Invariant: `IDEMPOTENT-DISPATCH`.

## 6. Key guard / negative cases

- **No-notify-before-assess:** call `notify` on a freshly-filed `OPEN` incident → **409 `BREACH_NOT_ASSESSED`**. Nothing is dispatched (zero ledger rows), the incident stays `OPEN`. Invariant: `NO-NOTIFY-BEFORE-ASSESS`.
- **Erased principal excluded:** if an affected guest's `GuestIdentity.erasedAt` is set, `assess` reports `cohortGuestCount: 0` and `notify` writes NO `recipientKind: "GUEST"` ledger row (never re-contacted). FR-009.
- **Tenant isolation:** org B calling `GET /orgs/{orgBId}/breach-incidents/{orgA-incident-id}` → **404 `BREACH_INCIDENT_NOT_FOUND`**; and org B's attendance never appears in org A's cohort. Invariant: `TENANT-ISOLATED-COHORT`.
- **Append-only evidence:** a raw `breach_notification` UPDATE or DELETE is refused by the DB trigger; a raw `breach_incident` UPDATE (e.g. bump severity) succeeds. Invariant: `APPEND-ONLY-BREACH-NOTIFICATION`.
- **RBAC default-deny:** a PARTICIPANT is **403** on every breach route; an AUDITOR is **200** on the two GETs but **403** on `create`/`assess`/`notify`/`close`. Invariant: `RBAC-DEFAULT-DENY`.

## 7. Run the targeted suite

```bash
export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm --filter @repo/api test breach-notification
```
File: `apps/api/test/breach-notification.spec.ts` (the six named safety-invariant tests + the happy-path lifecycle). Unit cohort/dedupe-key checks: `apps/api/src/breach/breach-cohort.service.spec.ts`.
