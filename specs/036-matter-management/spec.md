# Feature Specification: 036 — Tele-Law Matter / Case Management

## Summary
A LEGAL-vertical Matter (Case) entity that unifies a tele-law engagement: it links the meetings, recordings, files, and the 030 privilege intervals + sealed sessions of a case under one record; manages an EXHIBIT lifecycle (introduce + sequential per-matter marking, no gaps); records OATH/witness-testimony markers on the session timeline (reusing the 030 privilege-interval custody ledger as the timeline substrate — see Assumptions); produces a §65B "true & accurate electronic record" CERTIFICATION for a recording (pinned to its immutable contentHash); and supports legal-hold-at-scale (list + bulk-place a hold across a whole matter, reusing the 014 legal-hold seam). Exhibit + certification records are APPEND-ONLY. Every matter is TENANT-ISOLATED. Every trust-relevant action is audited.

## User Scenarios
- US1 (Aggregate a case): An Owner/Admin opens a Matter with a case number, then links existing meetings/recordings/files/sealed-sessions to it; the matter view shows the whole evidentiary set. Cross-org links are refused (404).
- US2 (Exhibit lifecycle): Staff introduce a recording or file as an exhibit; it is assigned the next sequential exhibit number for that matter (no gaps, no duplicates), recorded append-only with a snapshot of the source's integrity hash.
- US3 (§65B certification): Staff certify a FINALIZED recording as a true & accurate electronic record; the certification snapshots the recording's contentHash, is append-only + immutable, and re-certifying is refused (409).
- US4 (Bulk legal-hold): Staff place a legal hold across an entire matter; every linked session/file scope is held (reusing 014); the bulk action and each per-scope hold are audited.
- US5 (Auditor read-only): An Auditor can read matters/exhibits/certifications but can mutate nothing.

## Functional Requirements
- FR-001 Matter is org-scoped; caseNumber unique per org; create is idempotent on caseNumber.
- FR-002 A Matter links to MEETING/RECORDING/FILE/MEDIA_SESSION/SEALED_SESSION targets; each target is ownership-verified through the tenant client (foreign → 404); links are idempotent.
- FR-003 Exhibit numbers are server-authoritative, sequential, gap-free, unique per matter; introduction is append-only.
- FR-004 An Exhibit snapshots the source recording/file integrity hash at introduction.
- FR-005 A RecordingCertification snapshots Recording.contentHash; certification is refused unless the recording is FINALIZED with a contentHash and no integrity mismatch.
- FR-006 Certification is append-only + immutable; one standing certification per recording (re-certify → 409).
- FR-007 Bulk legal-hold over a matter places a hold per linked SESSION/FILE scope by REUSING the 014 LegalHoldsService.place (no new mechanism); idempotent.
- FR-008 Every action (create/update/close/link/unlink/exhibit_introduced/recording_certified/legal_hold_bulk_placed) is audited PII-free in the same transaction as the state change.
- FR-009 matter:read = OWNER/ADMIN/AUDITOR; matter:manage = OWNER/ADMIN (mutating + privileged, MFA-gated). Default-deny.

## Key Entities
Matter, MatterLink, Exhibit (append-only), RecordingCertification (append-only); reuses LegalHold (014).

## Success Criteria
- SC-001 N exhibit introductions yield numbers 1..N with no gaps under concurrency.
- SC-002 Direct UPDATE/DELETE on an exhibit or certification is DB-refused.
- SC-003 A certification's hash equals the recording's contentHash; an un-finalized recording cannot be certified.
- SC-004 A cross-org matter/link/exhibit/certification is unreachable (404).
- SC-005 A bulk-place holds every linked scope and is fully audited.

## Assumptions
- OATH/witness markers reuse the 030 privilege-interval label/reason custody (an i18n key — e.g. an 'OATH_ADMINISTERED' marker) on the session timeline rather than a new ledger; a dedicated witness-testimony marker model is a follow-up if the i18n-key reuse proves insufficient.
- Exhibit-stamp-into-bytes + a cross-matter exhibit-bundle PDF export are DESCOPED follow-ups.

## Out of Scope (V2)
Participant-facing exhibit viewer; byte-burned exhibit watermark; signed exhibit-bundle export.