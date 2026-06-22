# Feature 033 — AI consent & transcription

## Summary
Extends feature 012 (consent) with an AI-PROCESSING consent gate, then adds live captions / transcription behind a TranscriptionPort (mock, deterministic) and a post-session AI summary / SOAP-note draft behind a SummarizationPort (mock). Transcript + summary are encrypted-at-rest (008 precedent), retention-governed, and gated on AI consent.

## User stories
- US1 (Host) Start AI transcription for a session — only after the AI-processing consent gate passes for every applicable participant.
- US2 (Participant) See the AI-processing notice + my AI-consent standing on join; AI is opt-in.
- US3 (Host) Generate a post-session summary / SOAP-note draft from the transcript — only while AI consent holds.
- US4 (Admin/Auditor) Read a stored transcript/summary (default-deny, audited).
- US5 (System) Retention-delete transcripts/summaries on schedule, honoring legal hold; preserve the tamper-evidence hash + audit trail.

## Functional requirements
- FR-001 NO-AI-PROCESSING-WITHOUT-CONSENT: the system MUST NOT produce or persist any transcript or summary unless the AI-consent gate returns ALLOWED for all applicable connected non-host participants. A blocked start persists BLOCKED_NO_CONSENT and produces nothing.
- FR-002 AI consent is a DISTINCT decision from recording consent (separate ConsentPolicy.key, resolved from appliedTemplateConfig.ai.consentNoticeKey).
- FR-003 No-AI-policy path is BLOCKED (AI is opt-in), unlike recording's allowed default.
- FR-004 Transcript + summary bytes MUST be stored encrypted-at-rest (AES-256-GCM, the 008 OBJECT_STORAGE_PORT) with a sha256 contentHash over the plaintext.
- FR-005 Transcript/summary read is DEFAULT-DENY and AUDITED (transcription.transcript_accessed) and tenant-isolated.
- FR-006 Retention is server-authoritative + idempotent, honoring legal hold; contentHash + audit/lifecycle facts survive media deletion.
- FR-007 Summary type is vertical-aware (SOAP_NOTE for THERAPY, GENERIC otherwise); generation is idempotent per (transcript, type).
- FR-008 Every trust-relevant action is audited PII-FREE (ids/outcome/contentHash/reason only — never transcript/summary text).

## Out of scope (follow-ups)
- Live ASR/caption streaming into the realtime gateway (behind TranscriptionPort + TRANSCRIPTION_ENABLED).
- Live Claude summarization adapter (behind SummarizationPort).
- Frontend caption opt-out UX (apps/web, apps/mobile).

## Success criteria
- SC-001 A meeting with unaccepted AI consent yields zero transcript/summary artifacts.
- SC-002 Stored blobs are never plaintext and decrypt back equal.
- SC-003 Cross-org/unpermitted reads are refused; every read is on the 009 chain.
- SC-004 The retention sweep is exactly-once and hold-respecting.