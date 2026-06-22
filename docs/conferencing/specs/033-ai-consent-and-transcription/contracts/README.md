# Contracts — AI consent & transcription (033)

**OpenAPI-first** (Article XI). Every endpoint below is implemented in NestJS with `class-validator` DTOs + `@nestjs/swagger` decorators (`@ApiProperty({ type })` explicit — the no-decorator-metadata gotcha); the OpenAPI 3.1 document is emitted to `apps/api/openapi.json` and the typed client regenerated into `packages/api-client` (`pnpm --filter @repo/api-client generate`). The SPAs consume **`@repo/api-client` only** (Article XIX). **This README is the human-readable per-feature excerpt; the machine-readable contract is the emitted `apps/api/openapi.json` / `packages/api-client/src/schema.ts`.**

Two surfaces, both under `@ApiTags('transcription')`:

| Controller | Surface | Auth |
| --- | --- | --- |
| `transcription.controller.ts` | The host AI-transcription session surface (US1/US3): start / stop / summary / state | `@Public` — the 002 `meeting_host` token verified IN-HANDLER |
| `transcription-admin.controller.ts` | The admin transcript/summary READ surface (US4): list / read transcript / read summary | `@OrgScoped() + @RequirePermission('consent:read')` |

## Conventions

- **Host surface (`@Public`).** Base path `/session/{meetingId}/transcription/...`. The 002 `meeting_host` session token is carried **in the body** (`sessionToken`) for POST, and as `?sessionToken=` or `Authorization: Bearer <token>` for the GET. The service verifies it in-handler (`TokenService.verifyMeetingJoinToken(token, 'HOST')`) over the **raw** `PrismaClient` scoped by the token's `org` claim — never `@OrgScoped`. A bad/expired/non-host token → **403 INVALID_TOKEN**.
- **Admin surface (`@OrgScoped`).** Base path `/orgs/{orgId}/transcriptions/...`. The `PermissionsGuard` binds `{orgId}` to the actor's ACTIVE membership and requires `consent:read` (REUSED — NO new RBAC permission). A foreign org id / cross-org target → **404 NOT_FOUND** (indistinguishable from nonexistent — Article VII). The LIST is tenant-scoped via `TenantPrismaService`; the CONTENT reads are default-deny + audited.
- **Validation.** Global `ValidationPipe` (whitelist + forbidNonWhitelisted + transform). A bad body/param → **400 VALIDATION_FAILED** (or a specific code below).
- **Audit (Article XIV / FR-008).** Every trust-relevant action emits a typed `transcription.*` event through the 009 `AuditRecorder` AND appends an immutable `AiTranscriptionEvent` row — **PII-free** (ids / outcome / `contentHash` / a reason code only, never transcript/summary text). The host `state` GET and the admin LIST are NOT audited (facts only); the admin CONTENT reads ARE.
- **No-text rule (FR-008).** The ONLY responses that project decrypted text are the two admin CONTENT reads (`TranscriptionContentDto`). Every other response (state/stop/summary/list) is facts only.

## Host surface — `/session/{meetingId}/transcription` (`@Public`)

`{meetingId}` is a uuid path param on every route.

| Method | Path | Request DTO | Response DTO | Notes |
| --- | --- | --- | --- | --- |
| POST | `/start` | `StartTranscriptionDto { sessionToken }` | `TranscriptionStateDto` | AI-consent gate FIRST; ALLOWED → `status:"ACTIVE"`; BLOCKED → 403 + a `BLOCKED_NO_CONSENT` row (nothing produced). HTTP 200. |
| POST | `/stop` | `StopTranscriptionDto { sessionToken }` | `TranscriptionStopResultDto` | Finalize → encrypt-at-rest → sha256 → `status:"FINALIZED"` + `contentHash`. HTTP 200. |
| POST | `/summary` | `GenerateSummaryDto { sessionToken, summaryType? }` | `SummaryResultDto` | RE-checks AI consent (withdraw ⇒ 403). `summaryType` defaults SOAP_NOTE for THERAPY, GENERIC otherwise. Idempotent per (transcript, type). HTTP 200. |
| GET | `/state` | `?sessionToken=` (or Bearer) | `TranscriptionStateDto` | Facts only, NEVER the text; not audited. |

### Request DTO shapes (class-validator)

- `StartTranscriptionDto` / `StopTranscriptionDto`: `{ sessionToken: string }` — `@IsString() @IsNotEmpty()`.
- `GenerateSummaryDto`: `{ sessionToken: string; summaryType?: 'GENERIC' | 'SOAP_NOTE' }` — `summaryType` `@IsOptional() @IsIn(['GENERIC','SOAP_NOTE'])`.

### Response DTO shapes

- `TranscriptionStateDto`: `{ transcriptionSessionId: string; status: AiTranscriptionStatus; consentNoticeKey: string | null; consentGateOutcome: string | null; contentHash: string | null }`.
- `TranscriptionStopResultDto`: `{ transcriptionSessionId: string; status: AiTranscriptionStatus; contentHash: string | null }`.
- `SummaryResultDto`: `{ summaryId: string; summaryType: 'GENERIC' | 'SOAP_NOTE'; status: AiSummaryStatus; contentHash: string | null }`.

`AiTranscriptionStatus` = `PENDING | ACTIVE | FINALIZED | FAILED | BLOCKED_NO_CONSENT | DELETED_BY_RETENTION`. `AiSummaryStatus` = `PENDING | FINALIZED | FAILED | BLOCKED_NO_CONSENT`.

## Admin surface — `/orgs/{orgId}/transcriptions` (`@OrgScoped`, `consent:read`)

`{orgId}` is a uuid path param on every route.

| Method | Path | Query / Param | Response DTO | Audited? |
| --- | --- | --- | --- | --- |
| GET | `/orgs/{orgId}/transcriptions` | `?meetingId=&limit=` | `TranscriptionLibraryPageDto` | No (facts only) |
| GET | `/orgs/{orgId}/transcriptions/{transcriptionSessionId}/transcript` | `transcriptionSessionId` (uuid) | `TranscriptionContentDto` | Yes — `transcription.transcript_accessed` / `access_denied` |
| GET | `/orgs/{orgId}/transcriptions/summaries/{summaryId}` | `summaryId` (uuid) | `TranscriptionContentDto` | Yes — `transcription.transcript_accessed` / `access_denied` |

### Response DTO shapes

- `TranscriptionLibraryPageDto`: `{ items: TranscriptionSummaryRowDto[] }` where `TranscriptionSummaryRowDto = { id; meetingId; status: AiTranscriptionStatus; consentGateOutcome: string | null; contentHash: string | null; legalHold: boolean; createdAt: string(date-time) }`.
- `TranscriptionContentDto` (the ONLY DTO projecting decrypted text): `{ transcriptionSessionId: string; content: string; contentHash: string }`.

`limit` is clamped to `[1, 200]` (default 50).

## Error codes

| Code | HTTP | Where | Meaning |
| --- | --- | --- | --- |
| `AI_CONSENT_NOT_SATISFIED` | 403 | start, summary | The AI-consent gate returned BLOCKED (opt-in default-deny; a blocked start persists `BLOCKED_NO_CONSENT` and produces nothing) |
| `INVALID_TOKEN` | 403 | every host route | The 002 `meeting_host` session token is missing/invalid/expired/not-host |
| `NO_MEDIA_SESSION` | 409 | start | No 004 media session exists for the meeting |
| `NO_ACTIVE_TRANSCRIPTION` | 409 | stop | No `PENDING`/`ACTIVE` transcription to stop |
| `TRANSCRIPTION_FAILED` | 500 | stop | The ASR/finalize failed (the session is flipped to `FAILED`, audited — never a silent success) |
| `NO_FINALIZED_TRANSCRIPT` | 404 | summary | No `FINALIZED` transcript to summarize |
| `TRANSCRIPT_UNAVAILABLE` | 410 | summary, read transcript | The encrypted transcript media is no longer present (e.g. retention-deleted) |
| `SUMMARY_UNAVAILABLE` | 410 | read summary | The encrypted summary media is no longer present |
| `NOT_FOUND` | 404 | admin reads | The target transcript/summary is missing OR belongs to another org (tenant isolation; records `access_denied`) |
| `PERMISSION_DENIED` | 403 | admin routes | The caller lacks `consent:read` (default-deny at the RBAC guard) |
| `VALIDATION_FAILED` | 400 | all | A bad/extra body field or malformed param |

## Audit actions (009 chain) — `TRANSCRIPTION_ACTIONS`

`transcription.consent_decision` · `transcription.started` · `transcription.finalized` · `transcription.failed` · `transcription.blocked_no_consent` · `transcription.summary_generated` · `transcription.transcript_accessed` · `transcription.access_denied` · `transcription.retention_deleted` · `transcription.legal_hold_suppressed`. Each carries ids / outcome / `contentHash` / a reason code only — never transcript/summary text.
