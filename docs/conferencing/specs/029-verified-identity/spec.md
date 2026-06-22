# Feature Specification: 029 — Verified Party/Witness Identity

## Summary
Meetings created from a template that requires an IDENTITY_CHECK (tele-law identity verification of a party/witness; high-stakes therapy) MUST NOT admit a participant until that participant's identity is VERIFIED. Verification runs through an IdentityProofingPort (deterministic mock now; live IDV vendor later) and produces an append-only IdentityVerification record. The lobby/media admission boundary and the host required-step checklist both honor a standing VERIFIED record. Default-deny throughout.

## User scenarios
- US1 (party/witness, tele-law): A guest joins a tele-law hearing. The template requires IDENTITY_CHECK. Before any A/V credential is minted, the participant completes the proofing ceremony (POST /session/:meetingId/identity/verify). On VERIFIED, admission proceeds; on REJECTED/PENDING, mintToken is refused 403 IDENTITY_REQUIRED.
- US2 (host): The host's required-step checklist shows IDENTITY_CHECK PENDING. The host cannot mark it SATISFIED (403 REQUIRED_STEP_BYPASS_DENIED) until a subject is VERIFIED; recording-start is transitively gated.
- US3 (auditor): An Owner/Admin/Auditor lists a meeting's identity-verification records (PII-free status/method/verifiedAt) for evidence.

## Functional requirements
- FR-001 A meeting carrying an IDENTITY_CHECK required step MUST refuse media admission for any subject without a standing VERIFIED IdentityVerification (NO-ADMIT-WITHOUT-VERIFIED). 
- FR-002 Verification status transitions PENDING → VERIFIED | REJECTED, server-authoritative, via IdentityProofingPort. Once VERIFIED it is append-only (no revert, no delete; verifiedAt never cleared).
- FR-003 The IDENTITY_CHECK required step is SATISFIED only when the backing identity verdict is ALLOWED (at least one required subject VERIFIED); BLOCKED otherwise (no silent skip).
- FR-004 The proofing port is deterministic and mockable; NO live IDV in dev/tests. The live adapter rebinds the port with no interface change.
- FR-005 Every state change (started/verified/rejected/join_denied) is audited PII-free through the 009 hash-chained recorder; payloads carry ids/status/method only — NEVER document images/numbers/PII.
- FR-006 Tenant-scoped: every row organizationId; one org never reads another's verifications. Idempotent: a duplicate verify for (org, meeting, subject) returns the same row, no duplicate events.
- FR-007 Default-deny: any ambiguity (no record / PENDING / REJECTED) BLOCKS at both the media-mint and the required-step-satisfy seams.
- FR-008 A meeting WITHOUT an IDENTITY_CHECK step is NOT identity-gated (the safe default holds; existing behavior unchanged).

## Out of scope / follow-ups
- Live IDV vendor integration (behind IDENTITY_PROOFING_PORT mock).
- Per-role verification policy nuance beyond per-arriving-subject; richer multi-party witness ceremonies.
- A web/admin UI surface (API + contract only this slice).