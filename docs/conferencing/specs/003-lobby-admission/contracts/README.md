# Contracts: Lobby, Waiting Room & Admission Control (003)

OpenAPI 3.1 is the single source of truth (Article XI): these files document **what the
`@nestjs/swagger`-emitted contract MUST contain**; `@repo/api-client` is regenerated from it and
consumed by frontends (Article XIX). Conventions, the error envelope, and 403/409 semantics are
inherited from features 001/002 (`specs/001-identity-orgs-access/contracts/README.md`,
`specs/002-meetings-scheduling/contracts/README.md`) and restated here only where 003 adds codes or
semantics.

The real-time channel (socket.io `/lobby` namespace) is **not** part of the OpenAPI contract (it
carries no mutations — R1/R2). Its event shapes are documented in [realtime.md](./realtime.md) for
implementers and frontends; all authoritative reads/writes are the REST endpoints below.

## Conventions (inherited from 001/002)

- **Two actor classes.**
  - *Member control plane* (host/assistant/owner/admin): Bearer **access token**
    (feature-001 `AuthGuard`) + a permission (`PermissionsGuard`, default-deny). Endpoints are
    `@OrgScoped()` under `/orgs/:orgId/meetings/:meetingId/lobby/...`; a foreign `:orgId` is **404**.
  - *Participant/guest + link-joined host*: the feature-002 session tokens (`guest_session` /
    `meeting_host`). These endpoints are `@Public()` and verify the token **in the handler** via
    `TokenService` (the 002 `/join/*` pattern, R6); they scope by the token's `org`/`meetingRef`
    claims, never by member membership.
- **Error envelope**: `{ "code": <ErrorCode>, "message": string, "details"?: object }`. Clients
  branch on `code`, never `message`.
- **Timezones / instants**: every instant is **UTC ISO-8601**; durations as integers.
- **Validation**: class-validator DTOs + global `ValidationPipe` (whitelist + forbidNonWhitelisted).
- **Audit**: every trust-relevant action and every denial emits through the existing `AuditPort`
  (R9, FR-029) — storage hardening is feature 009.

## Error codes (NEW for this feature — added to `apps/api/src/common/error-codes.ts`)

| Code | HTTP | Meaning |
|---|---|---|
| `ROOM_LOCKED` | 409 | New arrival refused because the room is locked — a typed state distinct from denied/ended (FR-012, US2-AS2, C6). |
| `INVALID_LOBBY_STATE` | 409 | Action requires an incompatible arrival/room state (admit an arrival who left; lock without host presence) — Article XII (FR-028). |
| `LOBBY_CAPACITY_REACHED` | 409 | Admitting would exceed a configured per-meeting capacity (FR-034, C8). |
| `NOT_WAITING` | 409 | Decision targets an arrival not in `WAITING` (already admitted/denied/left), with no override applicable. |
| `PRESCREEN_NOT_GRANTED` | 403 | Assistant attempted a queue action without a live pre-screening grant (FR-019b, US4-AS2). |
| `ADMISSION_POLICY_OPEN` | 409 | A waiting-room-only action attempted on a meeting whose policy is `OPEN` (no waiting room) (FR-003). |

Reused from 001/002: `VALIDATION_FAILED`, `PERMISSION_DENIED`, `NOT_FOUND`, `NOT_IN_ORGANIZATION`,
`MFA_ENROLLMENT_REQUIRED`, `INVALID_TOKEN`, and the join codes
(`JOIN_LINK_INVALID`/`_REVOKED`/`_EXPIRED`, `LINK_SCOPE_MISMATCH`, `MEETING_NOT_STARTED`,
`MEETING_ENDED`, `MEETING_CANCELLED`) on the participant arrival path.

## Permissions (NEW — added to `packages/shared/src/rbac.ts`, R5)

`lobby:read`, `lobby:admit`, `lobby:lock`, `lobby:policy:manage`. Grants (FR-031):

| Permission | OWNER | ADMIN | HOST | ASSISTANT | PARTICIPANT | AUDITOR |
|---|---|---|---|---|---|---|
| `lobby:read` | ✓ | ✓ | ✓ (own) | ✓ | | |
| `lobby:admit` | ✓ | ✓ | ✓ (own) | ✓ (grant-gated at service) | | |
| `lobby:lock` | ✓ | ✓ | ✓ (own) | | | |
| `lobby:policy:manage` | ✓ | ✓ | ✓ (own meeting grants) | | | |

HOST "own meeting" scope and the ASSISTANT live-grant requirement are **service/data-layer** gates,
not guard concerns (the 002 pattern). AUDITOR holds none — any write attempt is denied **and recorded**
(`lobby.action_denied`, FR-031/SC-010-AS5). None of these are in `PRIVILEGED_PERMISSIONS` (no MFA
step-up — locking is an instant in-session control; R5).

## Contract files

| File | Surface |
|---|---|
| [arrivals.md](./arrivals.md) | **Public** — begin waiting, read own status, leave (participant/host session tokens). |
| [admission.md](./admission.md) | **Member** — list queue, admit/deny/re-admit, flag, host override. |
| [room.md](./room.md) | **Member** — read room state, lock/unlock, host-present mark. |
| [policy.md](./policy.md) | **Member** — auto-admit rule CRUD; pre-screening grant/revoke. |
| [realtime.md](./realtime.md) | socket.io `/lobby` namespace event shapes (push only; non-OpenAPI). |

## 403 vs 409 vs 404 (Article XII, inherited)

- **403** = authenticated but not permitted (role/permission, MFA, missing pre-screening grant) or an
  invalid/revoked/expired join token on the participant path.
- **409** = a valid actor attempting an operation incompatible with current **state**: `ROOM_LOCKED`
  (new arrival to a locked room), `INVALID_LOBBY_STATE` / `NOT_WAITING` (bad transition),
  `LOBBY_CAPACITY_REACHED`, `ADMISSION_POLICY_OPEN`. Never silently coerced.
- **404** = unknown id **or** a resource in another organization (tenant invisibility, FR-032).
