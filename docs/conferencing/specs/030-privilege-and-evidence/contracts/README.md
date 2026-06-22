# Contracts — Tele-Law Privilege & Evidence (030)

**OpenAPI-first** (Article XI). Every endpoint below is implemented in NestJS with
`class-validator` DTOs + `@nestjs/swagger` decorators in
[`apps/api/src/privilege`](../../../apps/api/src/privilege); the OpenAPI 3.1 document is emitted
to `apps/api/openapi.json` and the typed client regenerated into `packages/api-client`
(`pnpm --filter @repo/api-client generate`). The frontends consume **`@repo/api-client` only**
(Article XIX). **The machine-readable contract is the emitted `openapi.json` /
`packages/api-client/src/schema.ts`** — this README is the human-readable per-feature excerpt.

## Surfaces

| Group | Controller | Surface |
| --- | --- | --- |
| Privilege / seal control | [`privilege.controller.ts`](../../../apps/api/src/privilege/privilege.controller.ts) (`@ApiTags('session')`, base `/session`) | Host mark-start / mark-stop, seal / unseal, the room privilege/seal state read |
| Served manifest read | [`privilege-manifest.controller.ts`](../../../apps/api/src/privilege/privilege-manifest.controller.ts) (`@ApiTags('recordings')`, base `/recordings`) | The recording manifest = captured span MINUS privileged spans; sealed default-deny |

## Conventions

- **All routes are `@Public()`** (no `@OrgScoped`, no `@RequirePermission`). Authentication is
  the **002 session token verified in-handler** (the 004/008 public-path split). No new RBAC
  permission is introduced.
- **Token transport:** the write DTOs carry the 002 `meeting_host` session token **in the body**
  (`sessionToken`). The state GET and the manifest GET take the caller token as a
  `Authorization: Bearer <token>`. The manifest read accepts a **dual token** — a host/guest
  session token OR an org member access token (an org ADMIN/OWNER).
- **Tenant scoping (Article VII / FR-008):** every query is scoped by the verified token's `org`
  claim via the RAW `PrismaClient`. A cross-org token / recording → **404 NOT_FOUND**
  (indistinguishable from nonexistent).
- **Validation:** global `ValidationPipe` (whitelist + forbidNonWhitelisted + transform). A bad
  body → **400 VALIDATION_FAILED**. `label` / `reason` are `@MaxLength(120)` strings documented
  as an i18n key / short code only — **never PII / free text**.
- **PII-freeness (Article XIV / FR-007):** no DTO ever projects content, a name, or the
  privilege label free text beyond an i18n key. The mappers
  ([`privilege.mappers.ts`](../../../apps/api/src/privilege/privilege.mappers.ts)) are the
  single projection point.
- **Audit (Article XIV):** every mark / close / resolve / seal / unseal / access-decision emits
  a 009 `AuditRecorder` event (`privilege.*`) AND an append-only custody row (the per-session /
  per-meeting timeline).
- **Correlation:** every request carries `x-correlation-id` (or one is generated) flowing to
  logs + the audit + custody rows.

---

## Privilege / seal control — `/session/:meetingId/…`

### `POST /session/:meetingId/privilege/mark/start`
- **Auth:** `@Public()`; host session token (in body). Default-deny re-checked server-side.
- **Request** `MarkPrivilegeStartDto`: `{ sessionToken: string; label?: string (≤120, i18n key);
  reason?: string (≤120, short code) }`
- **Response 200** `PrivilegeIntervalDto`:
  `{ id, meetingId, recordingId: string|null, label: string|null, reason: string|null,
  startedAt, endedAt: string|null }` (`endedAt: null` = OPEN).
- **Errors:** `403 PRIVILEGE_NOT_PERMITTED` (non-host; audited `privilege.mark_denied`),
  `409 PRIVILEGE_ALREADY_OPEN` (one already open), `404 NOT_FOUND` (cross-org / not live).

### `POST /session/:meetingId/privilege/mark/stop`
- **Auth:** `@Public()`; host session token (in body).
- **Request** `MarkPrivilegeStopDto`: `{ sessionToken: string }`
- **Response 200** `PrivilegeIntervalDto` (now with `endedAt` set).
- **Errors:** `403 PRIVILEGE_NOT_PERMITTED`, `409 PRIVILEGE_NOT_OPEN` (none open),
  `404 NOT_FOUND`.

### `POST /session/:meetingId/seal`
- **Auth:** `@Public()`; host session token (in body). Host-only (default-deny).
- **Request** `SealSessionDto`: `{ sessionToken: string; reason?: string (≤120, short code) }`
- **Response 200** `SealedSessionDto`:
  `{ id, meetingId, status: "SEALED"|"UNSEALED", sealedAt, unsealedAt: string|null }`.
  Idempotent (a re-seal flips status back to SEALED).
- **Errors:** `403 SEAL_NOT_PERMITTED` (non-host), `404 NOT_FOUND`.

### `POST /session/:meetingId/unseal`
- **Auth:** `@Public()`; host session token (in body). Host-only.
- **Request** `SealSessionDto`: `{ sessionToken: string; reason? }`
- **Response 200** `SealedSessionDto` (`status: "UNSEALED"`, `unsealedAt` set). Restores access.
- **Errors:** `403 SEAL_NOT_PERMITTED`, `409 SESSION_NOT_SEALED` (never sealed), `404 NOT_FOUND`.

### `GET /session/:meetingId/privilege`
- **Auth:** `@Public()`; caller token as `Bearer`. Requires an admitted caller. No audit.
- **Response 200** `PrivilegeStateDto`:
  `{ privilegeOpen: boolean; activeIntervalId: string|null; sealed: boolean }` — the room-level
  indicator truth (drives the indicator on join). Returns all-false when no session exists yet.
- **Errors:** `404 NOT_FOUND` (cross-org / wrong meeting).

---

## Served manifest read — `/recordings/:recordingId/manifest`

### `GET /recordings/:recordingId/manifest`
- **Auth:** `@Public()`; dual token as `Bearer` — a host/guest session token OR an org member
  access token (ADMIN/OWNER/AUDITOR).
- **Response 200** `RecordingManifestDto`:
  `{ recordingId, capturedStartedAt, capturedEndedAt, segments: ManifestSegmentDto[],
  hasPrivilegedExclusion: boolean }`, where `ManifestSegmentDto = { startedAt, endedAt }`.
  The `segments` are the DISCOVERABLE spans — **a privileged span is NEVER present** (US2). An
  OPEN interval at read time excludes **fail-closed** to the captured end.
- **Errors:**
  - `403 SEALED_SESSION_ACCESS_DENIED` — a non-host non-admin read of a SEALED session's
    manifest (default-deny; audited `privilege.seal_access_denied` + an `ACCESS_DENIED` custody
    row before the 403).
  - `403 INVALID_TOKEN` — a member access token whose session/membership cannot be resolved.
  - `404 NOT_FOUND` — the recording is absent or belongs to another org.

---

## Error codes (typed `AppException` `code` clients branch on)

| Code | HTTP | Meaning |
| --- | --- | --- |
| `PRIVILEGE_NOT_PERMITTED` | 403 | A non-host attempted to mark privilege (default-deny; audited) |
| `PRIVILEGE_ALREADY_OPEN` | 409 | A second mark-start while an interval is already OPEN (one-open guard) |
| `PRIVILEGE_NOT_OPEN` | 409 | mark-stop with no OPEN interval to close |
| `SEAL_NOT_PERMITTED` | 403 | A non-host attempted to seal / unseal |
| `SESSION_NOT_SEALED` | 409 | unseal of a never-sealed session |
| `SEALED_SESSION_ACCESS_DENIED` | 403 | A non-host non-admin read of a SEALED session's manifest (default-deny; audited) |
| `INVALID_TOKEN` | 403 | The manifest member access token could not be resolved |
| `NOT_FOUND` | 404 | Cross-org / nonexistent meeting or recording (tenant isolation) |

## Audit actions (`@repo/shared/src/audit.ts` → `PRIVILEGE_ACTIONS`)

`privilege.marked`, `privilege.mark_closed`, `privilege.mark_denied`,
`privilege.resolved_on_end`, `privilege.redaction_failed`, `privilege.sealed`,
`privilege.unsealed`, `privilege.seal_access_denied`. Typed constructors:
[`apps/api/src/audit/privilege-events.ts`](../../../apps/api/src/audit/privilege-events.ts).
PII-free by construction (ids / status / short reason code only).
