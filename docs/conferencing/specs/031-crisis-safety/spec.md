# Feature Specification: Tele-Therapy Crisis Safety (031-crisis-safety)

## Why
Tele-therapy carries duty-of-care and telemedicine-emergency obligations: a clinician running a remote session must know WHERE the patient physically is (to dispatch help) and WHO to contact in a crisis, and must be able to record a duty-to-warn / safety escalation as tamper-evident evidence. Today the THERAPY template requires INTAKE + CONSENT only; there is no location/emergency-contact capture and no crisis record.

## User Stories
- US1 (Patient capture, @Public session token): Before joining a therapy session, the patient supplies their current physical location and an emergency contact. The join is GATED until both are captured.
- US2 (Clinician readiness, host token): The host sees which safety steps are outstanding (host checklist reuse) and is NOT blocked from joining (must run the session).
- US3 (One-tap escalation, host/staff): During or after a session the clinician taps "Crisis" choosing an escalation kind + severity; an append-only CrisisEvent is recorded (duty-to-warn evidence), snapshotting the patient location + emergency contact, and a notify port is invoked (mock in dev).
- US4 (Admin safety register, @OrgScoped): Owner/Admin/Auditor view the org's crisis register and a meeting's events for compliance/audit; no other org can see them.

## Functional Requirements
- FR-001 THERAPY template requiredSteps gains LOCATION and EMERGENCY_CONTACT; existing materialization creates MeetingRequiredStep rows PENDING.
- FR-002 PatientSafetyContext captures physicalLocationText + emergencyContact{name,phone,relationship?} per (meeting, subjectKey); idempotent upsert; capture flips the matching required step PENDING→SATISFIED.
- FR-003 A PARTICIPANT mintToken is refused 403 CRISIS_SAFETY_REQUIRED while any LOCATION/EMERGENCY_CONTACT step is unsatisfied; a HOST token is never crisis-gated; a non-therapy meeting is never gated.
- FR-004 One-tap escalation writes an append-only CrisisEvent{escalationKind,severity,subjectKey?,snapshots,note?}; UPDATE/DELETE are DB-rejected.
- FR-005 Default-deny: only a host session token or an @OrgScoped consent:manage actor may escalate.
- FR-006 Tenant isolation: every row organizationId-scoped; cross-org access is NOT_FOUND/empty.
- FR-007 Audit: crisis.location_captured / emergency_contact_captured / readiness_blocked / escalated — PII-free payloads (no location text/phone/name/note).
- FR-008 (Follow-up, flagged) CRISIS_NOTIFY_PORT delivery is mocked in dev; live paging binds to 025 later.

## Non-Functional / Constraints
- @Public capture uses the 002 session token verified in-handler + raw PRISMA (no request-scope).
- Append-only via audit_append_only() trigger (consent_record precedent).
- No new RBAC permission (reuse consent:read/manage) → rbac.test.ts unchanged.
- No live SFU dependency; control-plane only.

## Out of Scope (Follow-ups)
- Live duty-officer paging / SMS (behind CRISIS_NOTIFY_PORT).
- In-session realtime crisis banner (SESSION_REALTIME gated).
- DPDP erasure registration of the safety-context PII linkage (flag to 020/021).
- Mobile/web UI (apps/web, apps/mobile) — API + contract first.

## Success Criteria
- A therapy participant cannot mint a media token until safety captured; a non-therapy participant is unaffected (no media-test regression).
- A CrisisEvent is append-only, tenant-isolated, audited, default-deny.
- Gate-green: pnpm -r typecheck && lint && test && build; openapi + api-client regenerated.

## Audit Actions Added
CRISIS_SAFETY_ACTIONS = [crisis.location_captured, crisis.emergency_contact_captured, crisis.readiness_blocked, crisis.escalated].

## Clarifications (assumed; confirm)
- Location is free-text (telemedicine reality: patient states where they are), NOT geocoded.
- One PatientSafetyContext per (meeting, subjectKey); a guest and an account participant each have their own.
- Escalation may be whole-room (subjectKey null) or patient-targeted.