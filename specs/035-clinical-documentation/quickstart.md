# Quickstart: Tele-therapy Clinical Documentation (035)

How to exercise feature 035 locally. All surfaces are `@OrgScoped` admin routes under `/orgs/{orgId}/clinical-records` — there is **no `@Public` participant plane** (clinical records are practitioner-authored). The free-text body is encrypted-at-rest (filesystem-fallback adapter in dev; no live S3). References [data-model.md](./data-model.md), [contracts/](./contracts/), and the [plan](./plan.md); does not duplicate field lists or implementation bodies.

## Prerequisites

- Postgres dev cluster up on `localhost:5434` (see `memory/local-db-setup.md`).
- From repo root, install + generate the Prisma client: `pnpm install`.
- Set the DB URL for DB-hitting commands:
  `export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"`.

## 1. Apply the migration

```bash
pnpm --filter @repo/database migrate:dev -- --name 035_clinical_documentation
```
Adds `ClinicalRecord`, `ClinicalNoteVersion`, `ClinicalAccessEvent` + the 3 enums (`ClinicalRecordType`, `ClinicalRecordStatus`, `ClinicalAccessEventType`) + the `Organization` / `Meeting` back-relations, plus the four append-only triggers (`clinical_note_version_no_update/_no_delete`, `clinical_access_event_no_update/_no_delete`) and `@@unique([recordId, versionSequence])`. Migration dir: `packages/database/prisma/migrations/20260620172242_035_clinical_documentation/`.

## 2. Configure env (safe dev defaults)

In `apps/api/.env` (all have safe defaults):
```
CLINICAL_RETENTION_SWEEP_ENABLED=false    # tests invoke sweepDueClinicalRecords() directly (Article X)
CLINICAL_RETENTION_DEFAULT_DAYS=3650      # ~10y statutory default when no 014 policy supplies one
RECORDING_ENC_KEY=<base64 32 bytes>       # REUSED for clinical blobs at clinical/<org>/<recordId>/v<seq>
RECORDING_STORAGE_DIR=.recordings         # filesystem-fallback object store in dev
```

## 3. Regenerate the API contract + client (after the controller exists)

```bash
pnpm --filter @repo/api-client generate   # runs openapi:emit first, then regenerates packages/api-client/src/schema.ts
```

## 4. Author a SCREENING and read its server-side score (US1)

`POST /orgs/{orgId}/clinical-records` — **`@RequirePermission('consent:manage')`** (Owner/Admin), `201 Created`.
```json
{
  "subjectKey": "guest:7f0b…",
  "recordType": "SCREENING",
  "instrumentId": "PHQ-9",
  "answers": { "phq9_1": 3, "phq9_2": 3, "phq9_3": 3, "phq9_4": 3, "phq9_5": 3, "phq9_6": 3, "phq9_7": 3, "phq9_8": 3, "phq9_9": 3 },
  "body": "Administered at intake; client engaged."
}
```
The response (`ClinicalWriteResultDto`) carries `recordId`, `versionId`, `versionSequence: 1`, `contentHash`, and `structuredScore: { instrumentId: "PHQ-9", totalScore: 27, severityBand: "SEVERE", itemScores }`. The raw answers + narrative are encrypted-at-rest; only the PII-free score is in Postgres + audited (`clinical.screening_scored`). All-3s → **27 / SEVERE** (SC-1).

Guard case: a SCREENING with a missing/out-of-range item → **422 `CLINICAL_INSTRUMENT_INVALID`** (the answers are not valid integers in [0,3], or an item is missing/unknown).

## 5. Author a SOAP note, amend it (append-only), confirm immutability (US2, INV-1)

1. `POST /orgs/{orgId}/clinical-records` `{ subjectKey, recordType: "SOAP_NOTE", body: "S:… O:… A:… P:…" }` → `versionSequence: 1`.
2. `POST /orgs/{orgId}/clinical-records/{recordId}/amendments` — **`consent:manage`**, `201`.
   ```json
   { "body": "S: setback after job loss. … P: increase to twice-weekly.", "amendmentReason": "clinical_update" }
   ```
   → `versionSequence: 2`; the new version's `supersedesVersionId` = v1's id; `record.currentVersionId` now points at v2. v1 is RETAINED.
3. `GET /orgs/{orgId}/clinical-records/{recordId}` — **`consent:read`** → the metadata + the full version chain (`versions[]`), **NO body**.
4. INV-1 at the DB: a raw `UPDATE`/`DELETE` on `clinical_note_version` (or `clinical_access_event`) is REFUSED by the append-only trigger (SC-3).

## 6. Attach ICD-10 codes (US4)

`POST /orgs/{orgId}/clinical-records/{recordId}/diagnoses` — **`consent:manage`**, `201`.
```json
{ "icd10Codes": ["F32.1", "F41.1"] }
```
Codes are trimmed/uppercased/de-duped and validated against the frozen catalog; this APPENDS a new version (the body carried forward unchanged, the `contentHash` preserved) and records `clinical.diagnosis_coded`.

Guard case: a code outside the frozen tele-therapy subset (e.g. `["A00.0"]` cholera, or `["F99"]`) → **422 `CLINICAL_ICD10_INVALID`** (nothing written).

## 7. The DEFAULT-DENY audited body read (US5, INV-2/INV-4)

`GET /orgs/{orgId}/clinical-records/{recordId}/body[?versionId=…]` — route-gated by **`consent:read`** but SERVICE-gated default-deny.
- The **authoring clinician** (`authorAccountId === actor.accountId`) reads the decrypted body → `200` (`ClinicalBodyDto`: `body`, `contentHash`, `structuredScore`, `icd10Codes`); audited `clinical.record_accessed` (basis `AUTHOR`).
- An **Owner/Admin** (`consent:manage`) reads it even when not the author → `200` (basis `CONSENT_MANAGE`).
- A **non-author `consent:read`-only actor** (e.g. an Auditor) → **403 `CLINICAL_BODY_DENIED`**, audited `clinical.access_denied`. The Auditor CAN still read the index/detail (metadata only) but NEVER the body (SC-2).
- The blob round-trips to the exact plaintext; the persisted `contentHash` = `sha256(plaintext)` (SC-4). The on-disk blob is ciphertext.

## 8. The metadata index (US5)

`GET /orgs/{orgId}/clinical-records?subjectKey=…&meetingId=…&limit=…` — **`consent:read`** → `ClinicalRecordIndexDto` (`records[]` of PII-free summaries: `id`, `subjectKey`, `recordType`, `authorAccountId`, `status`, `currentVersionSequence`, `legalHold`, timestamps). NEVER the body. `limit` is clamped to [1, 200] (default 50).

## 9. Tenant isolation + authoring guard (INV-3 / RBAC)

- Org B's owner reading org A's record under org A's `:orgId` → 403/404; addressing it under org B's OWN `:orgId` → **404 `CLINICAL_RECORD_NOT_FOUND`** (cross-tenant invisible, SC-5); org B's index does not contain org A's record.
- A **HOST** (no `consent:manage`) attempting to author → **403** (`PERMISSION_DENIED` from the guard).

## 10. Retention sweep (US6, FR-009)

Set a record's `retentionDueAt` in the past, then drive the sweep directly (dev/test):
```ts
const sweeper = app.get(ClinicalRetentionSweeper);
await sweeper.sweepDueClinicalRecords();
```
- A DUE+unheld record: every version blob is deleted, `status` flips ACTIVE → `RETENTION_DELETED`; the version rows + their `contentHash` + the append-only access ledger SURVIVE (SC-6); a later body read → **410 `CLINICAL_BODY_UNAVAILABLE`**; audited `clinical.retention_deleted` (SYSTEM, carrying the surviving `contentHash`).
- A DUE+HELD record (`legalHold: true`): UNTOUCHED (still ACTIVE); audited `clinical.legal_hold_suppressed` (the hold delays, never cancels).

## 11. Run the targeted spec + the gates

```bash
export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm --filter @repo/api test -- clinical-documentation.e2e
pnpm -r typecheck && pnpm -r lint && pnpm -r build
```
The invariants are proven in `apps/api/test/clinical-documentation.e2e.spec.ts` (the loudly-named `SCREENING-SCORED-SERVER-SIDE`, `SOAP-APPEND-ONLY`, `DEFAULT-DENY-BODY-ACCESS`, `ENCRYPTED-AT-REST`, `ICD-10-VALIDATED`, `RETENTION-PRESERVES-EVIDENCE`, `TENANT-ISOLATED`, `AUTHORING-IS-CONSENT-MANAGE`, `AUDIT-PII-FREE` cases).
