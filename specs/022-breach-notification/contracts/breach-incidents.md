# Contract — Breach incidents (FR-001…FR-009; US1–US5)

The org-admin breach-notification plane (DPDP s.8(6)). All routes `@OrgScoped()`. Reads need `breach:read` (Owner/Admin/Auditor); lifecycle mutations need `breach:manage` (Owner/Admin, MFA-gated). A foreign org/incident id → **404 `BREACH_INCIDENT_NOT_FOUND`**.

Base path: `/orgs/{orgId}/breach-incidents`

Implemented in `apps/api/src/breach/breach.controller.ts`; DTOs in `apps/api/src/breach/dto/breach-incident.dto.ts`.

Shared enums: `severity` ∈ `LOW | MEDIUM | HIGH | CRITICAL`; `status` ∈ `OPEN | ASSESSED | NOTIFYING | NOTIFIED | CLOSED`; ledger `audience` ∈ `BOARD | PRINCIPAL`; `recipientKind` ∈ `BOARD | ACCOUNT | GUEST`; ledger `status` ∈ `RECORDED | DEDUPED | SUPPRESSED`.

---

## `POST /orgs/{orgId}/breach-incidents` — file an incident (`breach:manage`)

**Request** (`CreateBreachIncidentDto`):

| Field | Type | Rules |
| --- | --- | --- |
| `description` | string | required; 1–2000 chars. PII-light — never copied into audit/notice bodies |
| `discoveredAt` | ISO-8601 datetime | required |
| `severity` | `BreachSeverity` | optional; default `MEDIUM` |
| `affectedDataClasses` | string[] | optional; ≤ 50 items, each ≤ 80 chars. LABELS only (e.g. `"contact"`, `"health"`) — never values |
| `affectedMeetingIds` | uuid[] | optional; ≤ 1000 items. The meetings whose participants form the cohort |
| `affectedRecordingIds` | uuid[] | optional; ≤ 1000 items. Resolved to their meetings at assess |

**Response 201** (`BreachIncidentDetailDto`) — `status: "OPEN"`, a freshly allocated per-org `reference` (`BR-YYYY-NNNN`), `cohortAccountCount: 0`, `cohortGuestCount: 0`, `boardNotifiedAt: null`, `principalsNotifiedAt: null`, `closedAt: null`, `notifications: []`.

Audited `breach.incident_opened` (reference, status, severity, dataClassLabels — **no description body**).

---

## `GET /orgs/{orgId}/breach-incidents` — register (`breach:read`)

**Query** (`ListBreachIncidentsQueryDto`): `status` (optional, a `BreachIncidentStatus`).

**Response 200** (`BreachIncidentListDto`): `{ items: BreachIncidentSummaryDto[] }` ordered `createdAt desc`. Each summary = `id, reference, severity, status, cohortAccountCount, cohortGuestCount, discoveredAt, createdAt` (no description, no ledger). Org-scoped. The Auditor can read but not write.

---

## `GET /orgs/{orgId}/breach-incidents/{id}` — one incident + evidence (`breach:read`)

**Response 200** (`BreachIncidentDetailDto`): the full incident (`id, reference, description, severity, status, affectedDataClasses, affectedMeetingIds, affectedRecordingIds, cohortAccountCount, cohortGuestCount, discoveredAt, boardNotifiedAt, principalsNotifiedAt, closedAt, createdAt`) plus `notifications: BreachNotificationDto[]` (the append-only evidence ledger, ordered `createdAt asc`). Each ledger row = `id, audience, recipientKind, notificationLogId, status, reason, createdAt` (**no recipient address, no principal name**). Foreign id → 404.

---

## `POST /orgs/{orgId}/breach-incidents/{id}/assess` — derive the cohort (`breach:manage`)

No body. Derives the affected-principal cohort (distinct accounts + non-erased guests from `AttendanceRecord` + `Recording.meetingId` + scoped `GuestIdentity`, org-scoped) and persists the counts. Flips `OPEN`/`ASSESSED` → **`ASSESSED`** (re-assess refreshes counts in place, idempotent).

**Response 200** (`BreachIncidentDetailDto`) — `status: "ASSESSED"`, `cohortAccountCount`/`cohortGuestCount` populated. Assessing a `NOTIFYING`/`NOTIFIED`/`CLOSED` incident → **409 `BREACH_INVALID_STATE`**.

Audited `breach.assessed` (status + cohort COUNTS only).

---

## `POST /orgs/{orgId}/breach-incidents/{id}/notify` — dispatch (idempotent) (`breach:manage`)

No body. Flips to **`NOTIFYING`**, dispatches the single Board notice + one notice per affected principal (re-deriving the cohort at dispatch time so an erased guest is excluded), then flips to **`NOTIFIED`** stamping `boardNotifiedAt` + `principalsNotifiedAt`. Each dispatch writes ONE append-only `BreachNotification` row keyed by `dedupeKey = {incidentId}:{audience}:{recipientRef}`.

**Response 200** (`BreachIncidentDetailDto`) — `status: "NOTIFIED"`, the timestamps set, `notifications` populated (1 BOARD + 1 per non-erased principal).

**Idempotency:** a re-fire produces no second send (016 `NotificationLog.dedupeKey`) and no duplicate ledger row (a P2002 → DEDUPED no-op); the second `breach.board_notified` audit records `recordedCount: 0, dedupedCount: 1`.

**Errors:**
- `OPEN` (un-assessed) incident → **409 `BREACH_NOT_ASSESSED`** (nothing dispatched, no ledger row, status stays `OPEN`).
- `CLOSED` incident → **409 `BREACH_INVALID_STATE`**.

Audited `breach.board_notified` + `breach.principals_notified` (COUNTS only — recorded/deduped[/suppressed]).

---

## `POST /orgs/{orgId}/breach-incidents/{id}/close` — close (`breach:manage`)

No body. Flips not-`CLOSED` → **`CLOSED`** stamping `closedAt`. Closing an already-`CLOSED` incident is an idempotent 200 no-op.

**Response 200** (`BreachIncidentDetailDto`) — `status: "CLOSED"`, `closedAt` set. Audited `breach.incident_closed`.

---

## Authorization matrix (negative tests, `RBAC-DEFAULT-DENY`)

| Actor | file/assess/notify/close (`breach:manage`) | list/get (`breach:read`) |
| --- | --- | --- |
| Owner (MFA) | ✅ | ✅ |
| Admin (MFA) | ✅ | ✅ |
| Auditor | ❌ 403 | ✅ |
| Host / Assistant / Participant | ❌ 403 | ❌ 403 |
| Cross-org actor | ❌ 404 | ❌ 404 |
