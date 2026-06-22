# Feature 035 — Tele-therapy Clinical Documentation

## Summary
Practitioner-authored clinical documentation for the THERAPY vertical: (1) schema-defined INTAKE/SCREENING questionnaires (PHQ-9, GAD-7) scored server-side; (2) SOAP / progress notes per session, append-only with versioned amendments; (3) treatment plans; (4) ICD-10 diagnosis coding. The patient is the data-subject (subjectKey); the clinician is the author. Free-text clinical content is encrypted-at-rest; access is default-deny and audited.

## Invariants (binding)
- INV-1 APPEND-ONLY: a clinical record is never edited in place. An amendment is a NEW ClinicalNoteVersion (supersedesVersionId + amendmentReason); the original version + its encrypted body + contentHash are retained immutably (DB no_update/no_delete triggers).
- INV-2 DEFAULT-DENY ACCESS: the free-text body is readable ONLY by the authoring clinician (authorAccountId===actor.accountId) or Owner/Admin (consent:manage). consent:read alone sees the metadata index, never the body. Every body access is audited.
- INV-3 TENANT-ISOLATED: every row carries organizationId; every query is org-scoped; a cross-org record is NOT_FOUND.
- INV-4 AUDIT-ON-ACCESS: create/amend/code and every body access/denial emit a hash-chained, PII-FREE AuditRecorder event.
- INV-5 ENCRYPTED-AT-REST: S/O/A/P bodies, treatment-plan narrative, and screening free-text live AES-256-GCM ciphertext behind OBJECT_STORAGE_PORT under clinical/<org>/<recordId>/v<seq>; Postgres holds only facts + storageKey + contentHash + PII-free structured scoring.

## User stories
- US1 (screening): a clinician administers PHQ-9/GAD-7; the server validates answers against the frozen instrument schema, scores totalScore + severityBand, persists v1 + the PII-free structuredScore, audits clinical.screening_scored.
- US2 (SOAP/progress, append-only): a clinician authors a SOAP note for a session; an amendment appends v2 retaining v1; both versions readable; the chain is immutable.
- US3 (treatment plan): a clinician authors/amends a treatment plan (same version-chain).
- US4 (ICD-10): a clinician attaches validated ICD-10 codes to the current version; audited clinical.diagnosis_coded.
- US5 (default-deny audited read): the author or Owner/Admin reads a decrypted body (audited); a consent:read-only actor sees the index but is denied the body (audited denial).
- US6 (retention/legal-hold): the server-authoritative sweep deletes version blobs after the statutory window unless legal-held; the contentHash + ledgers survive.

## Functional requirements (excerpt)
FR-001 instruments are schema-defined + frozen; scoring is server-side only. FR-002 the answer payload is Zod-validated at the boundary. FR-003 free text is encrypted-at-rest; never stored plaintext. FR-004 a record amendment is a new version; the original is retained. FR-005 body access is default-deny (author OR Owner/Admin). FR-006 every create/amend/code/access/deny is audited PII-free. FR-007 ICD-10 codes are validated against the frozen catalog. FR-008 records are tenant-isolated. FR-009 retention is server-authoritative + legal-hold-aware; deletion removes media, retains evidence.

## Success criteria
SC-1 PHQ-9 all-3s -> 27/SEVERE. SC-2 a non-author consent:read actor is 403 on the body + audited. SC-3 a raw UPDATE on clinical_note_version throws. SC-4 on-disk blob is ciphertext; round-trips to plaintext; contentHash matches. SC-5 cross-org read is 404. SC-6 retention sweep deletes blobs, keeps contentHash + ledger.

## Out of scope (follow-ups, not dropped)
Live voice-to-note / whiteboard-to-note (mock SUMMARIZATION_PORT); live ICD-10 lookup service (frozen catalog today); INTAKE required-step auto-satisfaction; 020 erasure + 021 rights-export integration; live S3 binding.