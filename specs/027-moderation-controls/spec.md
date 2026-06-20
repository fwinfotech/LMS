# Feature Specification: 027 — In-Meeting Moderation Controls

## Summary
Give a meeting host (and a host-delegated assistant) the in-session controls to keep a live meeting safe and orderly: force-mute a disruptive participant, remove/eject a participant (who cannot then sneak back into a locked room), run a structured hand-raise / request-to-speak queue, and let any participant report abuse to staff for after-the-fact review. The control plane is server-authoritative; the SFU mute/disconnect is a media effect behind a port (mock adapter in dev/tests). DPDP-first: abuse reports are append-only, tenant-isolated, and audit payloads are PII-free.

## User Scenarios
- US1 (Force-mute & eject, host/assistant): As a host I can force-mute a participant whose mic is disrupting the session; the participant sees they are muted and cannot self-unmute until I lift it. I can eject a participant entirely; they are disconnected and, if I have locked the room, cannot rejoin.
- US2 (Hand-raise / request-to-speak): As a participant I can raise my hand to request to speak; the host sees an ordered (FIFO) queue and can acknowledge or dismiss each request; I can lower my own hand.
- US3 (Abuse reporting): As a participant I can report another participant (or the meeting generally) to staff with a category and an optional note; org staff can later review, resolve, or dismiss the report. The report is immutable evidence.

## Functional Requirements
- FR-001 Default-deny: only the meeting host or a host-delegated assistant may force-mute, unmute, eject, acknowledge, or dismiss. Any other actor is refused (403) and the attempt is recorded (moderation.action_denied).
- FR-002 Force-mute sets the participant's mic muted AND a host-mute marker; the participant cannot self-unmute while host-muted. Unmute clears the marker and restores self-control. Idempotent.
- FR-003 Eject transitions the participant to disconnected and marks their lobby arrival EJECTED. An ejected identity is not auto-readmitted; if the room is locked, a re-entry attempt is refused (ROOM_LOCKED).
- FR-004 Hand-raise queue: a connected participant may raise a hand (one live raise per identity; a duplicate is refused). The host/assistant sees a FIFO queue and may acknowledge or dismiss any single request without affecting others. The raiser may lower their own hand.
- FR-005 Abuse report: any connected participant may file a report (category required; note optional). The report is append-only and tenant-isolated. Staff with the moderation read may list and review; review-state changes are recorded as append-only events; the report row is never mutated or deleted.
- FR-006 Every trust-relevant transition is audited (Article XIV) with a PII-free payload — ids, category, reason, new state — never the abuse note, never message content.
- FR-007 All actions are server-authoritative and commit (with their audit + realtime delta) WITHOUT a live SFU; the SFU mute/disconnect is a best-effort media effect behind a port.

## Key Entities
AbuseReport (append-only), AbuseReportEvent (append-only review history), HandRaiseRequest (mutable lifecycle) + HandRaiseEvent (append-only), ParticipantMediaState (additive force-mute/eject columns), LobbyArrivalState (additive EJECTED).

## Success Criteria
- SC-001 A non-host participant can never mute/eject another (proven by default-deny test + audit).
- SC-002 An ejected participant cannot rejoin a locked room (proven end-to-end).
- SC-003 A host-muted participant cannot self-unmute (409).
- SC-004 Abuse reports cannot be updated or deleted (append-only trigger) and are invisible cross-tenant.
- SC-005 The full slice is gate-green with NO live SFU.

## Out of Scope (flagged follow-ups)
Live LiveKit mute/removeParticipant wiring; auto-lower-stale-hands / auto-expire-open-reports sweepers; automated abuse classification; participant-facing report status UI.
