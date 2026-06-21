# Requirements Traceability Checklist: Tele-therapy Clinical Documentation (035)

**Purpose**: Map every binding invariant (INV), functional requirement (FR), and success criterion (SC) in [spec.md](../spec.md) to its SHIPPED status and the safety-invariant test(s) that prove it.
**Feature**: [spec.md](../spec.md) · [plan.md](../plan.md) · [data-model.md](../data-model.md) · [contracts/](../contracts/)
**Status legend**: ✅ DONE/shipped (merged to `main`).

The primary proof suite is `apps/api/test/clinical-documentation.e2e.spec.ts` (the loudly-named cases below); the pure scorer is exercised through it (PHQ-9 all-3s → 27/SEVERE) and the frozen catalogs are in `packages/shared/src/clinical-instruments.ts` + `clinical-icd10.ts`. Tenant registration is asserted by the `tenant.ts` catalog test; the action allowlist by the audit-coverage taxonomy test.

## Binding invariants (INV-1…INV-5)

| ID | Invariant | Status | Proof (test / artifact) |
| --- | --- | --- | --- |
| INV-1 | APPEND-ONLY: an amendment is a NEW `ClinicalNoteVersion` (`supersedesVersionId` + `amendmentReason`); the original + blob + `contentHash` are retained; DB `no_update`/`no_delete` triggers | ✅ | `SOAP-APPEND-ONLY (INV-1/SC-3)` — amend appends v2, v1 retained + record points at v2; a raw `UPDATE`/`DELETE` on `clinical_note_version` REFUSED. Triggers: `migrations-extra/append_only.sql` (`clinical_note_version_no_update/_no_delete`). Service: `ClinicalService.appendVersion` |
| INV-2 | DEFAULT-DENY ACCESS: the body is readable ONLY by the author (`authorAccountId === actor.accountId`) OR `consent:manage`; `consent:read` alone sees the index, never the body; every access audited | ✅ | `DEFAULT-DENY-BODY-ACCESS (INV-2/SC-2)` — Auditor (`consent:read`) → 403 `CLINICAL_BODY_DENIED` + audited; author + Admin read the body. Service: `ClinicalService.readVersionBody` |
| INV-3 | TENANT-ISOLATED: every row carries `organizationId`; every query is org-scoped; a cross-org record is NOT_FOUND | ✅ | `TENANT-ISOLATED (INV-3/SC-5)` — org B → 404 `CLINICAL_RECORD_NOT_FOUND` under its own org id; org B's index empty. All reads/writes via `TenantPrismaService`; 3 models in `tenant.ts` `TENANT_OWNED_MODELS` |
| INV-4 | AUDIT-ON-ACCESS: create/amend/code + every body access/denial emit a hash-chained, PII-free `AuditRecorder` event (+ an append-only `ClinicalAccessEvent`) | ✅ | `AUDIT-PII-FREE (INV-4)` — no body/answers/narrative in any `clinical.*` payload; `clinical_access_event ledger refuses raw UPDATE/DELETE (INV-4 append-only)`. Constructors: `apps/api/src/audit/clinical-events.ts` |
| INV-5 | ENCRYPTED-AT-REST: bodies + screening free-text live AES-256-GCM ciphertext behind `OBJECT_STORAGE_PORT` under `clinical/<org>/<recordId>/v<seq>`; Postgres holds only facts + `storageKey` + `contentHash` + PII-free score | ✅ | `ENCRYPTED-AT-REST (INV-5/SC-4)` — on-disk blob is ciphertext, round-trips, `contentHash` matches. Binding: PRIVATE `FilesystemObjectStorageAdapter` in `clinical.module.ts` |

## Functional requirements (FR-001…FR-009)

| ID | Requirement | Status | Proof (test / artifact) |
| --- | --- | --- | --- |
| FR-001 | Instruments schema-defined + frozen; scoring server-side only | ✅ | `SCREENING-SCORED-SERVER-SIDE` (PHQ-9 all-3s → 27/SEVERE). `scoreInstrument` (pure) in `clinical-instruments.ts`; `ClinicalScoringService.score` |
| FR-002 | The answer payload is Zod-validated at the boundary | ✅ | `instrumentAnswerSchema` (int 0..3 per item) in `ClinicalScoringService` → 422 `CLINICAL_INSTRUMENT_INVALID` on invalidity |
| FR-003 | Free text encrypted-at-rest; never stored plaintext | ✅ | `ENCRYPTED-AT-REST` — on-disk blob is ciphertext (does not contain the plaintext body) |
| FR-004 | A record amendment is a new version; the original is retained | ✅ | `SOAP-APPEND-ONLY` — both v1 + v2 present; `record.currentVersionId` → v2 |
| FR-005 | Body access is default-deny (author OR Owner/Admin) | ✅ | `DEFAULT-DENY-BODY-ACCESS` + `AUTHORING-IS-CONSENT-MANAGE` (a HOST cannot author → 403) |
| FR-006 | Every create/amend/code/access/deny is audited PII-free | ✅ | `AUDIT-PII-FREE`; `CLINICAL_ACTIONS` in `@repo/shared/src/audit.ts` spread into `AuditRecorder.KNOWN_ACTIONS` |
| FR-007 | ICD-10 codes validated against the frozen catalog | ✅ | `ICD-10-VALIDATED` — `A00.0`/`F99` → 422 `CLINICAL_ICD10_INVALID`; `F32.1`/`F41.1` accepted + audited. `validateIcd10` in `clinical-icd10.ts` |
| FR-008 | Records are tenant-isolated | ✅ | `TENANT-ISOLATED` (see INV-3) |
| FR-009 | Retention server-authoritative + legal-hold-aware; deletion removes media, retains evidence | ✅ | `RETENTION-PRESERVES-EVIDENCE` — sweep deletes blobs, keeps record + ledger + `contentHash`; held record suppressed. `ClinicalRetentionSweeper` (`@Cron` gated by `CLINICAL_RETENTION_SWEEP_ENABLED`) |

## Success criteria (SC-1…SC-6)

| ID | Criterion | Status | Proof (test) |
| --- | --- | --- | --- |
| SC-1 | PHQ-9 all-3s → 27 / SEVERE | ✅ | `SCREENING-SCORED-SERVER-SIDE (SC-1)` — `totalScore: 27`, `severityBand: 'SEVERE'`, persisted on the version |
| SC-2 | A non-author `consent:read` actor is 403 on the body + audited | ✅ | `DEFAULT-DENY-BODY-ACCESS (INV-2/SC-2)` — 403 `CLINICAL_BODY_DENIED` + `clinical.access_denied` |
| SC-3 | A raw UPDATE on `clinical_note_version` throws | ✅ | `SOAP-APPEND-ONLY (INV-1/SC-3)` — raw `update`/`delete` reject; `clinical_access_event` ledger likewise |
| SC-4 | On-disk blob is ciphertext; round-trips to plaintext; `contentHash` matches | ✅ | `ENCRYPTED-AT-REST (INV-5/SC-4)` |
| SC-5 | Cross-org read is 404 | ✅ | `TENANT-ISOLATED (INV-3/SC-5)` — 404 `CLINICAL_RECORD_NOT_FOUND` |
| SC-6 | Retention sweep deletes blobs, keeps `contentHash` + ledger | ✅ | `RETENTION-PRESERVES-EVIDENCE (INV-5/SC-6)` — record `RETENTION_DELETED`, version + `contentHash` + access ledger survive; body read → 410; held record untouched |

## Notes / boundary (out of scope — flagged follow-ups, not regressions)

Per [spec.md](../spec.md) "Out of scope" + [plan.md](../plan.md) follow-ups F1–F5 — these are deliberately deferred, NOT shipped, and are not failures of any FR/SC above:

- **F1** Live voice-to-note / whiteboard-to-note (mock `SUMMARIZATION_PORT`).
- **F2** Live ICD-10 lookup service (the frozen curated catalog is authoritative today).
- **F3** INTAKE required-step auto-satisfaction (avoids touching the media join gate).
- **F4** 020 erasure + 021 rights-export integration for clinical records (keyed by `subjectKey`).
- **F5** Live S3 binding (the filesystem-fallback `FilesystemObjectStorageAdapter` is used in dev/tests behind the same `OBJECT_STORAGE_PORT`).
