# Quickstart: AI consent & transcription (033)

How to exercise feature 033 locally. All AI is **mock/no-live**: no live SFU/ASR, no live LLM — the `MockTranscriptionAdapter` produces a DETERMINISTIC transcript and the `MockSummarizationAdapter` a deterministic GENERIC/SOAP draft, so the control plane (consent gate → encrypt-at-rest → retention) is fully exercisable. References [data-model.md](./data-model.md), [contracts/](./contracts/), and the [plan](./plan.md); does not duplicate field lists or implementation bodies. The endpoint method/path/DTO fields below are read from `transcription.controller.ts` / `transcription-admin.controller.ts` / `dto/transcription.dto.ts`.

## Prerequisites

- Postgres dev cluster up on `localhost:5434` (see the local-db-setup memory; no Docker on this machine).
- From repo root: `pnpm install` (regenerates the Prisma client).
- `export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"` for DB-hitting commands.

## 1. Apply the additive migration

```bash
pnpm --filter @repo/database migrate:dev -- --name 033_ai_transcription
```
Adds `AiTranscriptionSession`, `AiTranscriptionEvent` (`@@map ai_transcription_event`), `AiSummary` + the four enums + the `Organization`/`Meeting`/`MediaSession` back-relations, and the `ai_transcription_event_no_update` / `ai_transcription_event_no_delete` append-only triggers (hand-added to the migration tail + `migrations-extra/append_only.sql`). Verify additive:
```bash
pnpm --filter @repo/database exec prisma migrate status
```

## 2. Configure env (mock/no-live defaults — all have safe dev defaults)

```
TRANSCRIPTION_ENABLED=false                     # mock ASR/LLM always used today; gates the future live binding
TRANSCRIPTION_RETENTION_SWEEP_ENABLED=false     # tests invoke the sweeper directly (Article X)
TRANSCRIPTION_RETENTION_DEFAULT_DAYS=30         # finalize + N days (FR-006)
TRANSCRIPTION_RETENTION_DEFAULT_BY_VERTICAL={}  # optional per-vertical override map (JSON); malformed -> safe empty map
# Encrypt-at-rest reuses the 008 recording keys under a DISTINCT transcripts/ + summaries/ namespace:
RECORDING_ENC_KEY=<base64 32 bytes>             # AES-256-GCM (dev default = 32 zero bytes)
RECORDING_STORAGE_DIR=<dir>                      # filesystem object store (dev fallback)
```

## 3. Regenerate the API contract + client (after the controllers exist)

```bash
pnpm --filter @repo/api-client generate   # runs openapi:emit first, then regenerates packages/api-client/src/schema.ts
```
The public host surface + the admin read are added to the one OpenAPI 3.1 document (Article XI); the admin/web SPAs consume `@repo/api-client` only (Article XIX). Commit `packages/api-client/src/schema.ts`.

## 4. Author the DISTINCT AI-consent policy (US2)

The AI gate keys on a SEPARATE `ConsentPolicy.key` resolved from the meeting's `appliedTemplateConfig.ai.consentNoticeKey` (NOT recording's key). Create an AI-processing consent policy for the `PARTICIPANT` audience (e.g. key `ai.notice`) and make a meeting whose template config sets `ai.consentNoticeKey = 'ai.notice'`. Bring a non-host participant CONNECTED on the meeting's media session (the applicable subject the gate evaluates).

## 5. The host AI-transcription happy path (US1 → US3)

All four host endpoints are `@Public` and carry the 002 `meeting_host` session token (in the body for POST, `?sessionToken=` or `Authorization: Bearer` for GET). Path base: `/session/{meetingId}/transcription/...`.

1. **Accept AI consent** for the connected participant (the latest effective version of `ai.notice`).
2. `POST /session/{meetingId}/transcription/start` `{ sessionToken }` → the AI-consent gate runs FIRST; ALLOWED → **200** `{ transcriptionSessionId, status: "ACTIVE", consentNoticeKey, consentGateOutcome: "ALLOWED", contentHash: null }`.
3. `POST /session/{meetingId}/transcription/stop` `{ sessionToken }` → finalize → mock transcript → **encrypt-at-rest** under `transcripts/{org}/{id}` → sha256 → **200** `{ transcriptionSessionId, status: "FINALIZED", contentHash }`. The on-disk bytes are ciphertext (never the plaintext fragment `Transcript (mock ASR)`).
4. `POST /session/{meetingId}/transcription/summary` `{ sessionToken, summaryType? }` → RE-checks AI consent → summarize → encrypt → **200** `{ summaryId, summaryType, status: "FINALIZED", contentHash }`. For a `THERAPY` meeting `summaryType` defaults to `SOAP_NOTE`; otherwise `GENERIC` (an explicit `summaryType` overrides).
5. `GET /session/{meetingId}/transcription/state?sessionToken=…` → **200** facts only (`status`, `consentNoticeKey`, `consentGateOutcome`, `contentHash`) — NEVER the transcript text; this read is not audited.

## 6. The guard / negative cases (US1/US3)

- **NO-AI-PROCESSING-WITHOUT-CONSENT (FR-001/FR-003):** with the participant's AI consent NOT accepted, `start` → **403** `{ code: "AI_CONSENT_NOT_SATISFIED" }`; a `BLOCKED_NO_CONSENT` session is persisted with `consentGateOutcome='BLOCKED'`, `storageKey=null`, `contentHash=null` — **no transcript produced**. Two evidence events (`CONSENT_GATE_DECISION` + `BLOCKED_NO_CONSENT`) + the `transcription.consent_decision` / `transcription.blocked_no_consent` audit events are written.
- **RECORDING-CONSENT-DOES-NOT-GRANT-AI-CONSENT (FR-002):** accepting a recording-consent policy (a different key) does NOT satisfy the AI policy → `start` stays **403 AI_CONSENT_NOT_SATISFIED**.
- **SUMMARY-REQUIRES-CONSENT-TOO (FR-007):** withdraw AI consent after the transcript exists, then `summary` → **403 AI_CONSENT_NOT_SATISFIED**; a `BLOCKED_NO_CONSENT` summary marker is upserted, no `FINALIZED` summary.
- **No live transcription to stop:** `stop` with no `PENDING`/`ACTIVE` session → **409 NO_ACTIVE_TRANSCRIPTION**.
- **No finalized transcript to summarize:** `summary` before a `FINALIZED` transcript → **404 NO_FINALIZED_TRANSCRIPT**.
- **Bad/expired/non-host token:** any host endpoint → **403 INVALID_TOKEN**.

## 7. The admin read (US4) — default-deny + audited + tenant-isolated

Base path `/orgs/{orgId}/transcriptions`, `@OrgScoped() + @RequirePermission('consent:read')` (Owner/Admin/Auditor — the reused permission, NO new RBAC permission). Caller uses the Bearer session token (001).

1. `GET /orgs/{orgId}/transcriptions?meetingId=&limit=` → **200** `{ items: [...] }` — facts only (id, meetingId, status, consentGateOutcome, contentHash, legalHold, createdAt), NEVER the text; NOT audited.
2. `GET /orgs/{orgId}/transcriptions/{transcriptionSessionId}/transcript` → **200** `{ transcriptionSessionId, content, contentHash }` — the DECRYPTED text (decrypts back equal; `contentHash` matches the stop result); records `transcription.transcript_accessed`.
3. `GET /orgs/{orgId}/transcriptions/summaries/{summaryId}` → **200** the decrypted summary; records `transcription.transcript_accessed` (capability `SUMMARY`).
4. **Default-deny:** a member without `consent:read` (e.g. a HOST) → **403** at the RBAC guard.
5. **Tenant isolation (FR-005):** org B addressing org A's transcript id under `/orgs/{orgB}/…` → **404 NOT_FOUND** (records `transcription.access_denied`); org A's library is empty for org B.

## 8. Retention sweep (US5) — server-authoritative, exactly-once, hold-respecting

Tests/dev drive the sweep directly (the `@Cron` is off unless `TRANSCRIPTION_RETENTION_SWEEP_ENABLED`):
```ts
const n = await app.get(TranscriptionRetentionSweeper).sweepDueTranscriptions();
```
1. Set a FINALIZED session `retentionDueAt` in the past with `legalHold=true` → the sweep deletes **0** and logs `transcription.legal_hold_suppressed` (the hold delays, never cancels).
2. Lift the hold → re-run → deletes **1**: the transcript + every related summary media are removed (`storageKey` nulled), the session → `DELETED_BY_RETENTION`, and `transcription.retention_deleted` + a `RETENTION_DELETED` event are written.
3. The `contentHash`, the append-only `AiTranscriptionEvent` ledger, and the consent records are **PRESERVED** (FR-006).
4. **EXACTLY-ONCE:** a second sweep returns **0** (the row is no longer FINALIZED-due).

## 9. Append-only + PII-free guarantees (FR-008)

- A direct `prisma.aiTranscriptionEvent.update(...)` / `.delete(...)` **throws** at the DB (the `ai_transcription_event_no_update` / `_no_delete` triggers) — the ledger is tamper-evident.
- No `transcription.*` audit payload contains any transcript/summary text fragment (`Transcript (mock ASR)`, `Host:`, `Subjective:`, `Key points`) — only ids / outcome / `contentHash` / a reason code.

## 10. Run the gate (all green before report)

```bash
export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm gate   # typecheck && lint && test && build && gate:security
```
Targeted spec: `apps/api/test/transcription.e2e.spec.ts` (the LOUDLY-named invariants), helpers in `apps/api/test/transcription-helpers.ts`.
