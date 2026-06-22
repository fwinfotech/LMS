# Contracts — Crisis Safety (031)

**OpenAPI-first** (Article XI). Every endpoint below is implemented in NestJS with `class-validator`
DTOs + `@nestjs/swagger` decorators; the OpenAPI 3.1 document is emitted to `apps/api/openapi.json`
and the typed client regenerated into `packages/api-client` (`pnpm --filter @repo/api-client
generate`). Frontends consume **`@repo/api-client` only** (Article XIX). **The machine-readable
contract is the emitted `openapi.json` / `packages/api-client/src/schema.ts`; this README is the
human-readable per-feature excerpt** read from the real controllers + DTOs
(`apps/api/src/crisis/crisis-session.controller.ts`, `crisis-admin.controller.ts`,
`dto/crisis.dto.ts`).

## Surfaces

| Controller | Base path | Auth | Surface |
| --- | --- | --- | --- |
| `CrisisSessionController` | `session/:meetingId/crisis` | `@Public` (002 session token in-body) | Patient capture (location, emergency contact) + host one-tap escalation |
| `CrisisAdminController` | `orgs/:orgId` | `@OrgScoped` + `@RequirePermission` | The org/meeting crisis register read + admin-on-behalf escalation |

The participant media join-gate (403 `CRISIS_SAFETY_REQUIRED`) is enforced **inside the media
`mintToken`** (the additive `CRISIS_READINESS_GATE_PORT`), not a separate crisis route — see the
[media](../../004-media/) contract; it is documented under "the gate" below.

---

## Participant surface — `CrisisSessionController` (`@Public`)

All three routes verify the 002 `meeting_host` / `guest_session` token **in the request body**
(`sessionToken`), scoped by the token's `org` claim. An invalid/foreign token → **403
`INVALID_TOKEN`**.

### `POST /session/{meetingId}/crisis/location`  → 200
Capture the patient's physical location (US1); flips the LOCATION required step. Records
`crisis.location_captured`.

- **Request** `CaptureLocationDto`: `{ sessionToken: string, physicalLocationText: string (1..2000),
  correlationId?: string }`
- **Response** `SafetyContextResultDto`: `{ safetyContextId: uuid, meetingId: uuid, subjectKey:
  string, hasLocation: boolean, hasEmergencyContact: boolean, allSatisfied: boolean }`

### `POST /session/{meetingId}/crisis/emergency-contact`  → 200
Capture the emergency contact (US1); flips the EMERGENCY_CONTACT step. Records
`crisis.emergency_contact_captured`.

- **Request** `CaptureEmergencyContactDto`: `{ sessionToken: string, emergencyContactName: string
  (1..200), emergencyContactPhone: string (1..40), emergencyContactRelationship?: string (≤120),
  correlationId?: string }`
- **Response** `SafetyContextResultDto` (as above)

### `POST /session/{meetingId}/crisis/escalate`  → 201
A host one-tap escalation (US3). **Default-deny:** only a HOST session token may escalate — a
participant/guest is **403 `PERMISSION_DENIED`**. Writes the append-only `CrisisEvent`, records
`crisis.escalated`, invokes the (mock) `CRISIS_NOTIFY_PORT`.

- **Request** `EscalateDto`: `{ sessionToken: string, escalationKind: CrisisEscalationKind, severity:
  CrisisSeverity, subjectKey?: string (≤200), note?: string (≤8000), idempotencyKey?: string (≤200),
  correlationId?: string }`
- **Response** `CrisisEventResultDto`: `{ crisisEventId: uuid, meetingId: uuid, subjectKey: string |
  null, escalationKind, severity, notifyAttempted: boolean, createdAt: date-time }`

---

## Admin surface — `CrisisAdminController` (`@OrgScoped`)

`@OrgScoped()` binds `{orgId}` to the actor's ACTIVE membership; a foreign org id → **403/404**
(indistinguishable from nonexistent — Article VII). Reuses the **consent** RBAC permissions (no new
permission). PII-free responses (ids / subjectKey / kind / severity / escalatedByAccountId /
timestamps only).

### `GET /orgs/{orgId}/crisis-events`  → 200  (`consent:read`)
The org-wide crisis register, newest-first.
- **Response** `CrisisRegisterDto`: `{ events: CrisisRegisterEntryDto[] }` where
  `CrisisRegisterEntryDto = { crisisEventId: uuid, meetingId: uuid, subjectKey: string | null,
  escalationKind, severity, escalatedByAccountId: uuid, createdAt: date-time }`.

### `GET /orgs/{orgId}/meetings/{meetingId}/crisis-events`  → 200  (`consent:read`)
A single meeting's crisis events, newest-first. **Response** `CrisisRegisterDto`.

### `POST /orgs/{orgId}/meetings/{meetingId}/crisis-events`  → 201  (`consent:manage`)
Record a crisis escalation on behalf (append-only), attributed to the acting account. A foreign/
unknown `:meetingId` → **404 `NOT_FOUND`**.
- **Request** `EscalateDto` (`sessionToken` ignored on this plane; the actor is the authenticated
  account)  •  **Response** `CrisisEventResultDto`.

---

## The media join-gate (enforced in `mintToken`, not a crisis route)

A participant `mintToken` on a meeting carrying unsatisfied LOCATION/EMERGENCY_CONTACT steps is
refused **403 `CRISIS_SAFETY_REQUIRED`** before any credential is minted, and records
`crisis.readiness_blocked` (PII-free). The HOST token is never gated; a meeting without those steps is
never gated (ALLOWED). The `mintToken` response shape is UNCHANGED.

---

## Enums (wire = Prisma)

| Enum | Values |
| --- | --- |
| `CrisisEscalationKind` | `DUTY_TO_WARN`, `SAFETY_CONCERN`, `EMERGENCY_SERVICES_CONTACTED`, `SELF_HARM_RISK` |
| `CrisisSeverity` | `LOW`, `MEDIUM`, `HIGH`, `CRITICAL` |

## Permissions used (NONE added)

| Permission | Roles | Used by |
| --- | --- | --- |
| `consent:read` (reused) | Owner, Admin, Auditor | the two register GETs |
| `consent:manage` (reused) | Owner, Admin | the admin-on-behalf escalation POST |

Machine/participant escalation uses no RBAC permission — it is default-denied to non-HOST session
tokens in the service. `rbac.test.ts` is unchanged.

## Error codes

| Code | HTTP | Meaning |
| --- | --- | --- |
| `CRISIS_SAFETY_REQUIRED` (NEW) | 403 | A participant `mintToken` on a THERAPY meeting with an unsatisfied LOCATION/EMERGENCY_CONTACT step (default-deny); records `crisis.readiness_blocked` |
| `PERMISSION_DENIED` (reused) | 403 | A non-HOST session token attempted `/escalate`; or an admin lacking `consent:read`/`consent:manage` |
| `INVALID_TOKEN` (reused) | 403 | The 002 session token did not verify / org/meeting mismatch |
| `NOT_FOUND` (reused) | 404 | An admin escalation on a foreign/unknown meeting; a foreign register `:orgId` resolves empty / not-found |
| `VALIDATION_FAILED` (reused) | 400 | A bad body/param (global `ValidationPipe`, whitelist + forbidNonWhitelisted) |

## Audit actions (registered as `CRISIS_ACTIONS`)

`crisis.location_captured` · `crisis.emergency_contact_captured` · `crisis.readiness_blocked` ·
`crisis.escalated` — all PII-free (typed constructors in `apps/api/src/audit/crisis-events.ts`
structurally omit the location text / contact name+phone / responder note).
