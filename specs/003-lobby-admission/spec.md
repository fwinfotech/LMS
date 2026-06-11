# Feature Specification: Lobby, Waiting Room & Admission Control

**Feature Branch**: `003-lobby-admission`

**Created**: 2026-06-11

**Status**: Draft

**Input**: User description: "Build the lobby, waiting room, and admission controls so hosts decide exactly who enters a session and when — a safety guarantee for regulated workflows. Waiting room before entry; per-participant admit/deny by the host; room lock after the host joins; role-based auto-admit rules; join approvals can consider invite status (invited vs unknown link-holder); arrival notifications to the host and a visible queue with order; late-join handling and re-admission rules. Innovative additions: 'reason for visit' shown to the host before admission; intake summary visible to the host before admitting (links to feature 010/011); optional Assistant pre-screening mode."

## Overview

This feature is the gate between a join link and a live session. Feature 002 decides *that* a meeting exists, *who* may join, and *which link* each person uses; this feature decides *whether and when* each arriving person actually enters the room. For VideoMeet's regulated customers — a therapist who must never let the wrong person into a confidential session, a lawyer protecting attorney-client privilege, a clinic enforcing controls before entry — the waiting room and admission controls are not a convenience but a core safety guarantee.

The lobby is **default-deny by construction** (constitution Article I, Article VI): an arrival is held in a waiting state and never reaches the session until an explicit decision admits them — either a host/assistant acting on them individually, or a pre-configured auto-admit rule that matches them. A host who has joined can **lock the room** so that no new arrival can enter, no matter how valid their link. Every arrival, admission, denial, lock, re-admission, and pre-screening hand-off is recorded in the organization's tamper-evident audit trail so an organization can later prove exactly who entered a session and on whose authority.

The lobby is a **real-time, multi-actor surface**: arrivals must appear to the host promptly, decisions must take effect promptly, and a waiting person must see their status change without re-loading. Hosts, assistants, and waiting participants each see a different, role-appropriate view of the same queue — and critically, an assistant pre-screening the queue sees *less* about each waiting client than the host does, so that delegating queue triage never becomes a privacy leak.

This specification defines the *behavior* of the lobby and admission control. It does not define the media/session experience the admitted person enters (feature 004), the contents or authoring of intake forms (features 010/011), the mechanics of delivering an out-of-app notification such as a push or email (feature 016), or the hash-chained storage of the audit log (feature 009) — those are referenced as seams, not built here.

### Scope

- **Waiting room before entry** — every arrival at a meeting whose policy requires admission is placed in a held "waiting" state and is not connected to the session until an admission decision is made about them.
- **Per-participant admit / deny** — a host (or a granted assistant) admits or denies each waiting person individually; a denied person cannot enter without a fresh, explicit approval.
- **Room lock** — once the host has joined, the host can lock the room; while locked, no new arrival can enter and arrivals are told the room is locked (a typed, distinct outcome).
- **Auto-admit rules** — an organization/meeting can configure rules that admit certain arrivals automatically (e.g., staff members, or invited users) so the host is not asked to triage people who are unambiguously expected; everything not matched by an admit rule is held (default-deny).
- **Invite-status-aware decisions** — admission can consider whether an arrival is a known invitee versus an unknown link-holder, and surface that distinction to the host and to auto-admit rules.
- **Visible queue with order and arrival notifications** — the host sees a live, ordered list of who is waiting (FIFO) with each person's claimed identity and reason, and is notified (in-app, at minimum) when someone arrives.
- **Late join & re-admission** — a person who arrives late is queued normally; a person who *was already admitted* and then dropped (network loss, accidental leave) is re-admitted automatically within the meeting's join window without re-queueing, unless the room has since been locked, in which case they re-queue (or are refused while locked).
- **Assistant pre-screening mode** — when granted, an assistant can pre-screen and act on the queue (admit/deny/annotate) on the host's behalf; the host can always override an assistant's decision, and the host's decision always wins.
- **Reason-for-visit and intake summary, pre-admit** — a host sees, before admitting, the arrival's claimed name, an optional "reason for visit," arrival/wait timestamps, invite status, and (where available) a read-only intake *summary*; assistants see a privacy-reduced subset so they do not over-see client PII while triaging.

### Out of Scope

- **The media / session experience** — audio, video, layout, reconnect mechanics inside the room (feature 004). This feature decides *admission*; the act of being admitted hands off to feature 004 to establish media. Admission gates media entry via a seam.
- **Intake-form authoring and intake content** — the questions, the form, and the full intake record (features 010/011). This feature *displays a read-only summary* of intake via a port and never authors, stores, or exposes the full intake content. The summary's source of truth is owned by 010/011.
- **The hash-chained audit storage** — the append-only, tamper-evident audit log itself (feature 009). This feature *emits* admission events with the required fields through the audit interface; the storage/verification backbone is feature 009.
- **Out-of-app notification delivery** — composing and sending a push notification, email, or SMS to alert a host that someone is waiting (feature 016). This feature owns the in-app, real-time arrival signal and emits a "someone waiting" intent; delivery over other channels is feature 016.
- **Meeting creation, join links, the join window, and the meeting's admission-policy default value** — feature 002. This feature *consumes* the meeting, its already-validated join links, the join-window bounds, and the admission-policy default carried onto the meeting; it does not create meetings or links.
- **Identity, roles, guest identity, and tenant isolation** — feature 001. This feature *uses* the role model for who-may-admit, the guest-identity model to attribute anonymous arrivals, and tenant scoping; it does not define them.
- **Consent capture as a gate to entry** — feature 012. A template may declare consent as a required pre-entry step (features 011/012); this feature does not author or store consent, though it respects that an admitted person may still face a required step owned by another feature before reaching media.
- **Knock-to-request on already-locked rooms (as a host-notifying re-request queue), breakout-room admission, and waiting-room chat** — explicitly deferred (see Assumptions); a locked room simply refuses entry in this feature.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Therapist holds clients in a waiting room and admits them one by one (Priority: P1)

A therapist starts (or joins) a session and a client opens their participant link. The client lands in a waiting state — they are told they are waiting for the host and are not connected to the session. The therapist sees the client appear in a live waiting list, with the client's claimed name, an optional reason for visit, and how long they have been waiting, and receives an in-app notification that someone is waiting. The therapist admits the client when ready; the client's state flips to admitted and they proceed toward the session. If the wrong person or an unexpected arrival appears, the therapist denies them, and that person cannot enter unless explicitly approved later.

**Why this priority**: This is the MVP core and the entire reason the feature exists — a held waiting room with explicit per-person admit/deny is the minimum that delivers the safety guarantee for every regulated vertical. Every other story builds on this held-then-decided foundation. (Per the tasks note, waiting room + admit/deny + room lock + audit is the MVP slice; auto-admit, queue ordering polish, and pre-screening layer on top.)

**Independent Test**: Can be fully tested by joining a meeting as a participant via a valid link and confirming a waiting state, signing in as the host and confirming the arrival appears in the queue with claimed name/reason/wait-time plus an arrival notification, admitting the participant and confirming their state becomes admitted (handed off toward the session), and denying a second arrival and confirming they remain blocked.

**Acceptance Scenarios**:

1. **Given** a meeting whose policy requires admission and a valid participant join link, **When** an arrival opens the link within the join window, **Then** they are placed in a waiting state, shown a clear "waiting for the host" status, and are NOT connected to the session.
2. **Given** an arrival is waiting, **When** the host views the lobby, **Then** the arrival appears in the host's waiting list with the arrival's claimed display name, optional reason for visit, invite status, and time-waiting, and the host receives an in-app arrival notification.
3. **Given** a waiting arrival, **When** the host admits them, **Then** the arrival's state changes to admitted, they proceed toward the session (handoff to media, feature 004), the host's waiting list updates to remove them, and the admission is recorded with actor, target, and timestamp.
4. **Given** a waiting arrival, **When** the host denies them, **Then** the arrival is moved to a denied state, is shown a clear "not admitted" message, is NOT connected to the session, and the denial is recorded.
5. **Given** a denied arrival, **When** they attempt to enter again with the same valid link, **Then** they are returned to a waiting state (not auto-admitted) and require a fresh explicit approval; they never silently slip in on the strength of the original link.
6. **Given** multiple arrivals waiting, **When** the host views the queue, **Then** the arrivals are listed in arrival order (FIFO) so the longest-waiting person is clearly identifiable.

---

### User Story 2 - Lawyer locks the room so no one else can enter (Priority: P1)

A lawyer admits their client into a confidential consultation, then locks the room. From that moment, no further arrival can enter — even someone holding a valid participant link is refused with a clear "the room is locked" message rather than being placed in a waiting queue that the lawyer might absent-mindedly admit. The lock is a deliberate, recorded action; the lawyer can unlock later if they choose, which returns the room to normal admission.

**Why this priority**: "Ensure the wrong person is never admitted by accident" is a headline acceptance criterion and a constitutional security-by-default guarantee (Article I); for privileged/confidential sessions a hard lock is the strongest safety control and is part of the MVP slice.

**Independent Test**: Can be fully tested by joining as host, locking the room, then attempting to join with a fresh valid participant link and confirming entry is refused with a distinct "locked" outcome (not a generic error and not a silent hold), confirming the lock action is recorded, then unlocking and confirming a new arrival can again wait and be admitted.

**Acceptance Scenarios**:

1. **Given** a host who has joined the meeting, **When** the host locks the room, **Then** the room enters a locked state and the lock is recorded with actor and timestamp.
2. **Given** a locked room, **When** a new arrival opens a valid participant link, **Then** entry is refused with a clear, distinct "the room is locked" outcome; the arrival is NOT placed in the waiting queue and is NOT connected to the session.
3. **Given** a locked room, **When** the host views the lobby, **Then** the host sees that the room is locked and that new arrivals are being refused.
4. **Given** a locked room, **When** the host unlocks it, **Then** the room returns to normal admission, subsequent arrivals are again held in the waiting room, and the unlock is recorded.
5. **Given** a room that is NOT locked, **When** an arrival opens a valid link, **Then** they are held in the waiting room as normal (locking is the only state that converts a held arrival into a refusal for new arrivals).
6. **Given** a meeting before the host has joined, **When** the lock action is attempted, **Then** it is handled per the defined rule (lock is a host-present control; see Clarifications C6) and any disallowed attempt is rejected with a clear reason and recorded.

---

### User Story 3 - Staff are auto-admitted while clients are held (Priority: P2)

A practice configures an auto-admit rule so that its own staff (e.g., the host's assistant, or any member of the organization with an appropriate role) are admitted automatically and never made to wait, while clients and unknown link-holders continue to be held for explicit admission. When a staff member arrives, they pass straight through; when a client arrives, they wait. The host can see which arrivals were auto-admitted (versus manually admitted) for accountability.

**Why this priority**: Auto-admit removes needless friction for trusted insiders (Article V — workflow over bloat) while preserving default-deny for everyone else; it is a V1 enhancement over the manual core (US1) and is explicitly the first item on the clarify focus list. It is not part of the MVP slice but is in scope for this feature.

**Independent Test**: Can be fully tested by configuring an auto-admit rule for a role, having a matching staff member arrive and confirming they are admitted automatically (no host action) and the auto-admission is recorded as auto, then having a non-matching client arrive and confirming they are still held for explicit admission.

**Acceptance Scenarios**:

1. **Given** an auto-admit rule that admits a specified role, **When** an arrival whose role matches the rule joins an unlocked room, **Then** they are admitted automatically without any host action, and the admission is recorded as an automatic admission (with the matching rule identified).
2. **Given** an auto-admit rule keyed to invite status (e.g., "auto-admit invited users"), **When** a known invitee arrives, **Then** they are auto-admitted, while an unknown link-holder for the same meeting is held.
3. **Given** no auto-admit rule matches an arrival, **When** they join, **Then** they are held in the waiting room (default-deny), never auto-admitted by the mere absence of a rule.
4. **Given** conflicting rules where one would admit and one would not (or a deny condition and an admit condition both match), **When** an arrival is evaluated, **Then** the conflict resolves by the defined precedence (an explicit hold/deny outcome wins over an admit; see Clarifications C1) deterministically, and the outcome is recorded.
5. **Given** a locked room, **When** an arrival who would otherwise match an auto-admit rule joins, **Then** the lock takes precedence and they are refused (lock overrides auto-admit; see Clarifications C1/C6).
6. **Given** auto-admit is active, **When** the host reviews the session timeline, **Then** auto-admitted and manually-admitted arrivals are distinguishable (who/what authorized each entry).

---

### User Story 4 - Assistant pre-screens the queue before the host admits (Priority: P2)

An assistant who supports a practitioner is granted pre-screening for a meeting. The assistant watches the queue, can admit or deny arrivals on the host's behalf, and can flag or annotate an arrival for the host's attention (e.g., "client says they have the wrong appointment time"). The assistant, however, sees a privacy-reduced view of each waiting client — claimed name, reason for visit, and timestamps, but not the deeper intake summary fields reserved for the host. The host can always override: a host decision supersedes a pending or prior assistant decision, and the host always retains full control.

**Why this priority**: Pre-screening reflects how real front-desk operations work (a coordinator triages arrivals) and is a differentiator (Article II), but it is an enhancement over direct host control and introduces a field-level privacy boundary (Article VI, Article IX) that must be precise; it is V1/V2 and explicitly on the clarify focus list.

**Independent Test**: Can be fully tested by granting an assistant pre-screening for a meeting, having the assistant admit one arrival and deny another and confirming both take effect and are attributed to the assistant, confirming the assistant's view omits the host-only intake fields, and confirming a host override of an assistant's decision wins and is recorded.

**Acceptance Scenarios**:

1. **Given** an assistant granted pre-screening for a meeting, **When** they view the lobby, **Then** they see the waiting queue and may admit or deny arrivals, and each action they take is recorded attributing the assistant as actor.
2. **Given** an assistant without a pre-screening grant, **When** they attempt to act on the queue, **Then** the action is denied with a clear "not permitted" reason and the denial is recorded (default-deny).
3. **Given** an assistant viewing a waiting client, **When** the assistant inspects that client's details, **Then** the assistant sees only the permitted subset (claimed name, reason for visit, invite status, timestamps) and does NOT see host-only intake summary fields (field-level access control; see Clarifications C2).
4. **Given** an assistant has admitted or denied (or has a pending decision on) an arrival, **When** the host makes a different decision on the same arrival, **Then** the host's decision wins, supersedes the assistant's, and is recorded as a host override.
5. **Given** an assistant flags/annotates an arrival for the host, **When** the host views that arrival, **Then** the host sees the assistant's flag/annotation alongside the arrival's details.
6. **Given** a host and an assistant both acting on the queue concurrently, **When** their actions race on the same arrival, **Then** the outcome is deterministic (host override precedence; otherwise last-write-wins for distinct arrivals), no arrival ends in an ambiguous state, and both actions appear in the audit trail with their actors.

---

### User Story 5 - A dropped participant is re-admitted without re-queueing (Priority: P2)

A client who was already admitted loses their connection (network blip) or accidentally closes the tab, and rejoins within the meeting's join window. Because they were already admitted, they are returned straight to the session without being put back at the end of the queue and without troubling the host for another decision — *unless* the host has locked the room in the meantime, in which case they are treated like any new arrival (re-queued for explicit admission, or refused if locked).

**Why this priority**: Re-admission after a transient drop is essential to a usable experience (a therapy client should not be stranded in a queue because their WiFi hiccuped), but it is a refinement over the core admit flow and depends on it; it is explicitly on the clarify focus list (re-admission: automatic for previously-admitted vs re-queue).

**Independent Test**: Can be fully tested by admitting a participant, simulating a drop, and having them rejoin within the join window — confirming they re-enter directly without re-queue; then repeating after the host locks the room and confirming the dropped participant is re-queued (or refused while locked) rather than silently re-admitted.

**Acceptance Scenarios**:

1. **Given** a participant who was admitted and then dropped, **When** they rejoin within the meeting's join window and the room is NOT locked, **Then** they are re-admitted directly to the session without being placed back in the waiting queue and without requiring a new host decision, and the re-admission is recorded.
2. **Given** a participant who was admitted and then dropped, **When** they rejoin but the room has since been locked, **Then** they are NOT silently re-admitted; they are refused per the lock (or held for explicit re-approval per the locked-room rule), and the outcome is recorded.
3. **Given** a participant who was admitted and then dropped, **When** they attempt to rejoin after the join window has closed, **Then** re-entry is refused with a clear "meeting/window ended" outcome (window bounds owned by feature 002).
4. **Given** a participant who was denied (not admitted) and then returns, **When** they rejoin, **Then** they are treated as a new arrival and held for explicit admission (denial does not grant the re-admission fast-path).
5. **Given** the re-admission window, **When** a previously-admitted participant rejoins, **Then** the system distinguishes re-admission from a first admission in the record (so the timeline shows a reconnect, not a duplicate first-entry).

---

### User Story 6 - Invite status informs the host's decision (Priority: P3)

When deciding whether to admit, the host can see whether each waiting arrival is a recognized invitee for this meeting or an unknown link-holder (someone who has a valid link but was not specifically invited). This lets the host quickly admit expected invitees and scrutinize unknown arrivals, and lets auto-admit rules treat the two differently.

**Why this priority**: Distinguishing invited from unknown link-holders sharpens the safety guarantee (the lawyer scenario) and feeds auto-admit precedence, but the lobby is fully functional without it surfaced; it is a refinement on the queue display and on rule inputs and is on the clarify focus list (admission may consider invite status).

**Independent Test**: Can be fully tested by having a known invitee and an unknown link-holder both arrive for the same meeting and confirming the host's queue clearly labels each, and confirming an invite-status-keyed auto-admit rule treats them differently.

**Acceptance Scenarios**:

1. **Given** a meeting with a list of invitees (from features 002/001), **When** a waiting arrival matches an invitee, **Then** the host's queue labels them as an invited/recognized arrival.
2. **Given** the same meeting, **When** a waiting arrival is a valid link-holder who is not a recognized invitee, **Then** the host's queue labels them as an unknown/unrecognized link-holder.
3. **Given** an auto-admit rule keyed to invite status, **When** arrivals of each invite status join, **Then** the rule admits/holds each according to its invite-status condition (consistent with US3).
4. **Given** invite status cannot be determined for an arrival, **When** they are evaluated, **Then** they are treated as unknown (default-deny posture) rather than assumed invited.

---

### User Story 7 - Every admission decision is recorded for compliance (Priority: P2)

For any session, a compliance officer or admin can later see exactly who was admitted, denied, auto-admitted, re-admitted, who locked/unlocked the room, and who pre-screened — each with the acting person, the target, and the timestamp — so the organization can prove the room's access history. The record cannot be edited or deleted through the application.

**Why this priority**: A tamper-evident record of admission decisions is a constitutional requirement (Article XIV) and the evidentiary value is a primary reason regulated customers choose the product; it is part of the MVP slice (audit is in the MVP cut for this feature) but is framed as its own story because it cuts across all the others.

**Independent Test**: Can be fully tested by performing each admission action (admit, deny, auto-admit, re-admit, lock, unlock, assistant override, pre-screen action) and confirming each produces an audit event carrying actor, target, action, timestamp, and a correlation identifier, and that no application path can edit or delete those events.

**Acceptance Scenarios**:

1. **Given** any admission decision (admit, deny, auto-admit, re-admit, lock, unlock, pre-screen action, host override), **When** it completes, **Then** an audit event is emitted through the organization's tamper-evident audit interface carrying actor (the deciding person, or "system/rule" for an auto-admission), target (the arrival or room), action, timestamp, before/after state where applicable, and a correlation identifier.
2. **Given** a sequence of admission events for a meeting, **When** an authorized auditor or admin reconstructs the session timeline, **Then** the events appear in chronological order and reconstruct the room's access history (who arrived, who was admitted/denied, when it was locked).
3. **Given** the audit record of admission events, **When** any application user attempts to edit or delete one, **Then** the attempt is impossible through the application (records are append-only; storage backbone is feature 009).
4. **Given** an auto-admission performed by a rule, **When** it is recorded, **Then** the record identifies the rule/policy that authorized entry (not a human actor), so automated entries remain attributable.
5. **Given** a denied arrival or a denied out-of-role action (e.g., an ungranted assistant trying to admit), **When** it occurs, **Then** the denial itself is recorded (default-deny is observable in the trail).

---

### Edge Cases

- **Arrival on a meeting that does not require admission**: if a meeting's admission policy is "open" (no waiting room), an arrival within the join window proceeds directly without being held; the lobby still records entry for the timeline. (The admission-policy default value is carried from the meeting/template, features 002/011; this feature honors it.)
- **Arrival before the host has joined**: an arrival is held in the waiting room and waits; the host receives the arrival notification upon joining if not already present. (Whether arrivals may be auto-admitted before any host is present is governed by the auto-admit rule and lock state; see Clarifications C6.)
- **Arrival outside the join window**: refused with a clear "not yet started" or "meeting ended" outcome (window bounds owned by feature 002); never placed in a perpetual waiting state.
- **Duplicate arrival / same person opens the link twice**: the lobby de-duplicates by the arrival's resolved identity (feature 001 guest model) so one person appears once in the queue; a second concurrent open does not create a duplicate queue entry or two admission prompts.
- **Host denies, then changes their mind**: the host can subsequently admit a previously-denied arrival (denial is not permanent); the later admission is recorded and supersedes the denial.
- **Host admits, then wants to remove**: removing/ejecting an already-admitted participant from the session is a session-control action (feature 004); this feature governs the *entry* decision. A re-arrival after removal is treated as a new arrival (held), and the lobby records the re-arrival.
- **Assistant grant revoked mid-session**: if an assistant's pre-screening grant is revoked while they have a pending decision, their authority ends immediately; pending un-acted decisions do not take effect, and the host retains control. The revocation is recorded.
- **Two hosts (co-hosts) acting on the same arrival**: deterministic resolution (last-write-wins for the same arrival; both actions audited); an arrival never lands in an ambiguous admitted-and-denied state.
- **Room locked while arrivals are already waiting**: locking does not retroactively deny people already in the waiting room; it prevents *new* arrivals from entering. Already-waiting arrivals can still be admitted or denied by the host. (See Clarifications C6.)
- **Auto-admit rule matches but room is locked**: lock wins; the arrival is refused (lock is the strongest control).
- **Auto-admit admit condition and a deny condition both match**: the deny/hold outcome wins (default-deny precedence; see Clarifications C1).
- **Intake summary unavailable**: when the intake summary source (features 010/011) is not yet available or returns nothing, the host's pre-admit panel still shows claimed name, reason, invite status, and timestamps, and clearly indicates no intake summary is available (the absence never blocks admission).
- **Reason for visit not provided**: optional; its absence is shown plainly and never blocks admission or queueing.
- **Notification channel unavailable**: if an out-of-app notification channel (push/email, feature 016) is unavailable, the in-app real-time arrival signal still functions; arrival visibility never depends solely on an external channel.
- **Participant abandons the waiting room**: if a waiting arrival closes their tab/leaves before a decision, their waiting entry is cleared/marked left after defined idle handling, the host's queue updates, and the leave is recorded (so a stale "waiting" entry does not linger).
- **Concurrent admit of the last capacity slot**: if a per-meeting capacity/plan limit applies (value owned by features 015/002), admitting beyond capacity is refused with a clear capacity reason; admission decisions respect a configured capacity and behave permissively when none is configured.
- **Re-admission attempt after the join window closed**: refused as "window/meeting ended" (window owned by 002); the re-admission fast-path is bounded by the join window.

## Requirements *(mandatory)*

### Functional Requirements

**Waiting Room & Held State**

- **FR-001**: System MUST place every arrival at a meeting whose admission policy requires admission into a held "waiting" state and MUST NOT connect them to the session until an explicit admission decision (human or matching auto-admit rule) is made about them.
- **FR-002**: System MUST show a waiting arrival a clear status indicating they are waiting for the host (or being pre-screened), updated in real time as their state changes, without requiring them to reload.
- **FR-003**: System MUST honor the meeting's admission-policy value (carried from the meeting/template, features 002/011): when the policy requires a waiting room, arrivals are held; when the policy is open, an arrival within the join window proceeds directly while the entry is still recorded for the timeline.
- **FR-004**: System MUST resolve each arrival to an attributable identity consistent with feature 001's identity/guest model and MUST de-duplicate arrivals so a single person appears at most once in the waiting queue regardless of duplicate or concurrent link opens.
- **FR-005**: System MUST clear a waiting entry when the arrival abandons the waiting room (leaves before a decision) so the queue reflects only currently-waiting people, and MUST record the leave.

**Admit / Deny**

- **FR-006**: System MUST allow a host (and a granted assistant, per FR-019b) to admit or deny each waiting arrival individually.
- **FR-007**: On admit, system MUST change the arrival's state to admitted and hand them off toward the session (media entry, feature 004), removing them from the waiting queue.
- **FR-008**: On deny, system MUST move the arrival to a denied state, refuse session entry, and present a clear "not admitted" outcome to the arrival.
- **FR-009**: A denied arrival MUST NOT be able to enter on the strength of their original valid link; a subsequent attempt MUST return them to a waiting state requiring a fresh explicit approval — they are never silently admitted.
- **FR-010**: System MUST allow a host to admit a previously-denied arrival later (denial is reversible by a fresh decision); the later decision MUST supersede the denial and be recorded.

**Room Lock**

- **FR-011**: System MUST allow a host who is present in the meeting to lock the room, after which no new arrival can enter.
- **FR-012**: When the room is locked, system MUST refuse a new arrival with a clear, distinct "the room is locked" outcome (a typed state distinct from "denied," "not yet started," "ended," or a generic error), and MUST NOT place the arrival in the waiting queue or connect them to the session.
- **FR-013**: Locking MUST NOT retroactively deny arrivals already waiting; already-waiting arrivals remain actionable by the host. Locking affects only new arrivals.
- **FR-014**: System MUST allow a host to unlock a locked room, returning it to normal admission (subsequent arrivals are again held), and MUST record both lock and unlock with actor and timestamp.
- **FR-015**: The room lock MUST take precedence over auto-admit rules: an arrival that would otherwise be auto-admitted MUST be refused while the room is locked.

**Auto-Admit Rules & Invite Status**

- **FR-016**: System MUST support configurable auto-admit rules that automatically admit arrivals matching specified conditions — at minimum by role and by invite status (invited vs unknown link-holder) — so matching arrivals are admitted without host action.
- **FR-017**: System MUST default-deny: any arrival not matched by an applicable auto-admit rule MUST be held in the waiting room; the absence of a matching rule MUST NEVER result in automatic admission.
- **FR-018**: When auto-admit rules conflict for an arrival, system MUST resolve the conflict by a single deterministic precedence in which an explicit hold/deny condition and the room lock both override an admit condition (lock > deny/hold > admit; see Clarifications C1), and MUST record the resolved outcome and the matched rule.
- **FR-018a**: System MUST determine and surface each waiting arrival's invite status (recognized invitee vs unknown link-holder, derived from the meeting's invite data in features 001/002); when invite status cannot be determined, the arrival MUST be treated as unknown (default-deny posture), never assumed invited.

**Visible Queue, Order & Notifications**

- **FR-019**: System MUST present the host (and a granted assistant) a live, ordered waiting list. Queue order MUST be FIFO (earliest arrival first); the list MUST update in real time as arrivals join, are admitted/denied, or leave.
- **FR-019b**: System MUST allow an assistant who has been granted pre-screening for a meeting to view and act on the waiting queue (admit, deny, flag/annotate) on the host's behalf; an assistant WITHOUT a grant MUST be denied any queue action (default-deny) and the denial MUST be recorded.
- **FR-020**: For each waiting arrival, the host's view MUST show the arrival's claimed display name, optional reason for visit, invite status, arrival/time-waiting timestamps, and (where available) a read-only intake summary; an assistant's view MUST show a reduced subset that excludes host-only intake fields (field-level access control, FR-024).
- **FR-021**: System MUST notify the host, in real time and in-app at minimum, when an arrival begins waiting, and MUST emit a "someone waiting" notification intent that the delivery feature (016) may fan out to other channels (push/email); in-app arrival visibility MUST NOT depend solely on an external channel.

**Re-Admission & Late Join**

- **FR-022**: System MUST place a late arrival (joining within the join window) into the waiting queue normally; the join-window bounds are owned by feature 002 and an arrival outside the window MUST be refused with the appropriate "not yet started"/"ended" outcome rather than held indefinitely.
- **FR-023**: System MUST re-admit a previously-admitted participant who dropped and rejoins within the join window directly to the session — without re-queueing and without a new host decision — UNLESS the room has since been locked, in which case the participant is treated per the locked-room rule (refused, or held for explicit re-approval); the system MUST distinguish a re-admission from a first admission in the record. A previously-*denied* (not admitted) returner does NOT receive the re-admission fast-path and is held as a new arrival.

**Assistant Pre-Screening & Field-Level Privacy**

- **FR-024**: System MUST enforce field-level access control on waiting-arrival details such that an assistant in pre-screening sees only the permitted subset (claimed name, reason for visit, invite status, timestamps, and assistant-visible flags) and does NOT see host-only intake summary fields; the host sees the full permitted set.
- **FR-025**: The host MUST always be able to override an assistant's pending or prior decision on any arrival; a host decision MUST supersede the assistant's and be recorded as a host override. The host MUST retain ultimate control regardless of any pre-screening grant.
- **FR-025a**: System MUST end an assistant's pre-screening authority immediately when the grant is revoked; any of that assistant's un-acted/pending decisions MUST NOT take effect after revocation, and the revocation MUST be recorded.

**Reason for Visit & Intake Summary (composition seam — intake content owned by 010/011)**

- **FR-026**: System MUST allow a waiting arrival to present an optional "reason for visit" and MUST display it to the host (and, in the reduced subset, to a granted assistant) before an admission decision; its absence MUST be shown plainly and MUST NEVER block queueing or admission.
- **FR-027**: System MUST display, to the host pre-admit, a read-only intake *summary* sourced via a port from the owning feature (010/011); the system MUST NOT author, store, or expose the full intake content here. When no summary is available, the host's panel MUST still function and clearly indicate the summary is unavailable, and the absence MUST NEVER block admission.

**Lifecycle, State & Audit**

- **FR-028**: System MUST model arrival/room state with explicit, valid transitions (e.g., arriving → waiting → admitted | denied; waiting → left; room unlocked → locked → unlocked; admitted → dropped → re-admitted) and MUST reject any action requiring an incompatible state (e.g., admitting an arrival who already left, locking when not permitted) with a clear outcome and no change.
- **FR-029**: System MUST emit an audit event for every trust-relevant admission action — admit, deny, auto-admit, re-admit, room lock, room unlock, assistant pre-screen action, host override, ungranted/denied action, and waiting-room leave — each carrying actor (the deciding person, or the rule/policy for an automatic admission), target (arrival or room), action, timestamp, before/after state where applicable, and a correlation identifier, through the organization's tamper-evident audit interface (storage backbone owned by feature 009; until it lands, events are captured through the same recording interface so none is lost).
- **FR-030**: Admission events MUST be recorded such that an authorized auditor/admin can reconstruct a session's access history in chronological order, and MUST NOT be editable or deletable through any application path (append-only; storage/verification owned by feature 009).

**Roles, Gating & Tenant Isolation**

- **FR-031**: System MUST gate admission control by role with default-deny: Host/Practitioner (the meeting's host) MAY admit/deny/lock/unlock for their own meetings AND MAY manage admission policy for their own meetings (configure meeting-scoped auto-admit rules and grant/revoke pre-screening for that meeting — the host is the actor who grants an assistant pre-screening per US4); an Assistant MAY act on the queue only within an explicit per-meeting pre-screening grant (FR-019b); Owner/Admin MAY administer org-wide and meeting auto-admit policy and MAY act on admission per organization policy; Participant/Client MAY NOT perform any admission control; Read-only Auditor MAY NOT perform any write and any write attempt MUST be denied and recorded. Anything not explicitly permitted is denied. (The four lobby permissions and their role grants are the executable encoding of this rule — `lobby:read`, `lobby:admit`, `lobby:lock`, `lobby:policy:manage`; HOST holds all four scoped to own meetings, the own-meeting restriction being a data-layer filter, not a guard concern.)
- **FR-032**: System MUST scope every lobby, waiting queue, admission decision, auto-admit rule, and recorded event to its owning organization, and MUST NEVER allow the lobby/queue/decisions/rules of one organization to be visible or actionable by another (tenant isolation enforced at the data-access layer).

**Real-Time Behavior**

- **FR-033**: System MUST propagate lobby state changes (new arrival, admit, deny, lock/unlock, leave, assistant action, host override) to all entitled viewers (host, granted assistants, the affected arrival) in real time and consistently, so that no two entitled viewers see contradictory states for the same arrival and a waiting person's status reflects decisions promptly.

**Capacity (enforcement seam — limit value owned by 015/002)**

- **FR-034**: System MUST respect a configured per-meeting capacity limit when admitting: when admitting an arrival would exceed a configured capacity, the admission MUST be refused with a clear capacity reason; when no capacity limit is configured, admission MUST proceed. The numeric capacity/plan-limit values are owned by features 015/002.

### Key Entities

- **Waiting Arrival (Admission Request)**: a single person's request to enter a specific meeting — the resolved (guest or member) identity, claimed display name, optional reason for visit, invite status (invited | unknown | indeterminate→unknown), arrival timestamp and time-waiting, current state (waiting | admitted | denied | left | re-admitted), and which actor/rule decided it. The unit of admission decision and audit. De-duplicated per identity per meeting.
- **Room (Lobby) State**: the admission state of a meeting's room — locked flag (with who locked/unlocked and when), the meeting's effective admission policy (open vs waiting-room, carried from 002/011), presence of a host, and any configured capacity. Governs whether new arrivals are held, auto-admitted, or refused.
- **Admission Policy / Auto-Admit Rule**: a configured rule set that determines automatic outcomes for arrivals by condition — at minimum role and invite status — with a deterministic precedence (lock > deny/hold > admit) and default-deny for unmatched arrivals. Owned at the organization and/or meeting scope.
- **Pre-Screening Grant**: the authorization that lets a specific assistant act on a specific meeting's queue, with its granted/revoked state and the field-level visibility it confers (reduced subset, excluding host-only intake fields).
- **Intake Summary (reference)**: a read-only, field-controlled summary of an arrival's intake, sourced via a port from the owning feature (010/011); never authored or stored here. Distinct from the full intake content.
- **Arrival Notification (intent)**: the in-app real-time signal that someone is waiting, plus an emitted "someone waiting" intent for other-channel delivery owned by feature 016.
- **Admission Event**: the audit record of any trust-relevant admission action (admit/deny/auto-admit/re-admit/lock/unlock/pre-screen/override/denied-action/leave) — actor or rule, target (arrival or room), action, before/after where applicable, timestamp, correlation identifier. Append-only; storage owned by feature 009.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of arrivals at a meeting that requires admission are held in a waiting state and never connected to the session before an explicit admission decision (human or matching rule) — verified by a default-deny admission test suite; zero arrivals reach media without a recorded admission.
- **SC-002**: A host can see a new arrival in the live queue and admit or deny them with a single action; the arrival's status reflects the decision within a few seconds of the host acting (real-time propagation verified by a lobby real-time test).
- **SC-003**: 100% of denied arrivals are blocked from entering on their original link; zero denied arrivals slip into the session without a fresh explicit approval (verified by a deny-then-reattempt test).
- **SC-004**: 100% of new arrivals to a locked room are refused with a distinct "locked" outcome and never queued or admitted, while arrivals already waiting at lock time remain individually actionable (verified by a room-lock test).
- **SC-005**: 100% of arrivals not matched by an auto-admit rule are held (default-deny), and 100% of rule conflicts resolve to the documented precedence (lock > deny/hold > admit) deterministically (verified by an auto-admit precedence test).
- **SC-006**: The host's queue is ordered FIFO with the longest-waiting arrival identifiable, and the list stays consistent across concurrent arrivals and decisions (verified by a queue-ordering/concurrency test).
- **SC-007**: An assistant in pre-screening can act on the queue, but 100% of host-only intake fields are withheld from the assistant view, and 100% of ungranted assistant queue actions are denied and recorded (verified by a field-level access-control and grant test).
- **SC-008**: A host override of an assistant decision wins in 100% of races on the same arrival, and no arrival ends in a contradictory admitted-and-denied state under concurrent host/assistant action (verified by an override/concurrency test).
- **SC-009**: A previously-admitted participant who drops and rejoins within the join window is re-admitted directly (no re-queue) in 100% of unlocked-room cases, and is NOT silently re-admitted in 100% of locked-room cases (verified by a re-admission test).
- **SC-010**: 100% of trust-relevant admission actions (admit, deny, auto-admit, re-admit, lock, unlock, pre-screen action, host override, denied action, leave) appear in the audit trail with actor-or-rule, target, action, timestamp, before/after where applicable, and correlation identifier — no gaps under concurrent operations, and none editable/deletable through the application (verified by an audit-coverage and append-only test).
- **SC-011**: Zero cross-organization exposure: no lobby, waiting queue, admission decision, auto-admit rule, or admission event of one organization is visible or actionable by another across every list, view, decision, and notification surface (verified by a tenant-isolation test suite).
- **SC-012**: The host's pre-admit panel always renders claimed name, reason (or its absence), invite status, and timestamps even when the intake summary is unavailable, and the absence of a reason or summary never blocks admission in 100% of cases (verified by an intake-summary-unavailable test).
- **SC-013**: When a per-meeting capacity limit is configured, 100% of admissions that would exceed it are refused with a clear capacity reason, and when none is configured admission proceeds (verified by a capacity-seam test).

## Clarifications

All ambiguities from the feature's clarify focus list were resolved autonomously (overnight autonomous mode) using the product blueprint, the constitution (Articles I, II, III, IV, VI, VII, IX, X, XII, XIII, XIV), and the project's standing decisions (general and feature-specific). Each resolution is recorded here with rationale.

### Session 2026-06-11

- **C1 — Auto-admit policy granularity and precedence when rules conflict**: Auto-admit rules can match on **role** and/or **invite status** (invited vs unknown link-holder); domain-based matching is handled transitively because role/invite already encode org membership (domain-restricted invites are a feature-001 concern reflected here via invite status and role, rather than a separate rule dimension). Precedence when conditions conflict is a single deterministic order: **room lock > explicit deny/hold > admit**, with **unmatched → held (default-deny)**. *Rationale*: feature-specific standing decision ("Default-deny: unknown link-holders held unless an explicit auto-admit rule matches (by role and/or invite-status)") and constitution Articles I and VI (security by default, default-deny). Making lock and deny dominate admit guarantees the safety control can never be undercut by a permissive rule; deriving domain from role/invite avoids duplicating the feature-001 domain model here (build-order discipline). The clarify focus listed domain explicitly; it is resolved by mapping domain to the existing role/invite signals rather than introducing a parallel rule dimension.
- **C2 — What a waiting arrival presents and what the host vs assistant sees pre-admit (privacy limits)**: A waiting arrival presents a **claimed display name** and an **optional reason for visit**; the system attaches **invite status** and **arrival/wait timestamps**. The **host** sees all of that plus a **read-only intake summary** (sourced from features 010/011 via a port). An **assistant in pre-screening** sees a **reduced subset** — claimed name, reason, invite status, timestamps, and assistant-visible flags — but **not** the host-only intake summary fields. *Rationale*: feature-specific standing decision ("'Reason for visit' + intake summary shown to host pre-admit … show claimed name + reason + timestamps only, with field-level access control so Assistants don't over-see client PII") and Articles VI and IX (least privilege, data minimization). Field-level access control is the mechanism that lets delegation (pre-screening) coexist with PII protection; intake *content* stays owned by 010/011 and is consumed read-only via an IntakeSummaryPort (deferred dependency recorded in plan.md).
- **C3 — Re-admission after a drop: automatic for previously-admitted, or re-queue?**: A participant who was **already admitted** and then dropped is **re-admitted automatically within the meeting's join window without re-queue** and **without a new host decision**, *unless the room has since been locked*, in which case they are treated per the locked-room rule (refused, or held for explicit re-approval). A previously-**denied** returner gets **no** fast-path and is held as a new arrival. Re-admission is distinguished from first admission in the record. *Rationale*: feature-specific standing decision ("Re-admission: a participant who drops after being admitted re-enters within the join window without re-queue unless the room is locked; otherwise re-queues") and Article III (low-friction) balanced against Article I (security). Automatic re-entry avoids stranding a client after a transient network drop, while the lock exception preserves the host's hard safety control; the join-window bound (owned by feature 002) keeps the fast-path from outliving the meeting.
- **C4 — Queue ordering and assistant hand-off semantics**: Queue order is **FIFO** (earliest arrival first). **Assistant hand-off**: when granted pre-screening, an assistant may admit/deny/flag arrivals on the host's behalf; the **host override always wins** and supersedes any pending/prior assistant decision; a revoked grant ends the assistant's authority immediately and voids un-acted decisions. Concurrent host/assistant actions on the *same* arrival resolve by host-override precedence, and on *distinct* arrivals by last-write-wins, with both actions audited; no arrival lands in a contradictory state. *Rationale*: feature-specific standing decision ("Queue order = FIFO … Assistant pre-screening mode allowed when granted; host override always wins") and Articles VI and XIV. FIFO is the fair, predictable default (no hidden priority); explicit override precedence makes concurrency deterministic and keeps the host ultimately accountable, which the audit trail must reflect.
- **C5 — Notification surface for "someone waiting" (coordinate with 016)**: The lobby owns the **in-app, real-time** arrival signal to the host (and granted assistant) and **emits a "someone waiting" notification intent** for other channels (push/email) that **feature 016** delivers. In-app visibility never depends solely on an external channel; if push/email is unavailable, the in-app queue and arrival indicator still function. *Rationale*: build-order rule — notification *delivery* is owned by the higher-numbered feature 016; this feature depends on a notification port/seam with a safe default (in-app real-time always works) and records the seam in plan.md "Deferred dependencies". Articles X/XIII (server-authoritative signaling with correlation IDs) govern the in-app signal; the external fan-out is 016's responsibility. *Tech note (for plan, not spec behavior)*: the feature-specific standing decision specifies a NestJS WebSocket gateway (socket.io) for the real-time lobby; the spec states only the real-time behavior.
- **C6 — Room lock semantics and host-presence**: Locking is a **host-present control**: a host who has joined may lock/unlock. Locking **prevents new arrivals** from entering (refused with a distinct "locked" outcome) but does **not** retroactively deny people already waiting. **Lock overrides auto-admit.** Before any host is present, the lock control is unavailable (an arrival simply waits, and auto-admit rules — if any — may still apply per C1 unless an org policy holds all arrivals until a host joins). *Rationale*: feature-specific standing decision ("Room lock after host joins blocks new entrants (typed 409-style state)") and Articles I and XII (security by default; invalid transitions rejected with 409 semantics — the "locked" refusal is the typed conflict state). Tying lock to host presence matches the real-world meaning ("I'm in and I'm sealing the room"); not retroactively ejecting waiting people avoids surprising removals while still sealing the room to newcomers.
- **C7 — Boundary with media entry (feature 004)**: **Admission gates media entry** — being admitted in this feature is the precondition that the media plane (feature 004) requires before establishing audio/video; this feature emits an "admitted, may join media" outcome and does not itself run the call. *Rationale*: blueprint dependency (003 → 004) and the strict build order; the lobby is the control-plane gate and media is the separate plane. Recorded as a handoff seam (no live SFU integrated tonight, per the standing decisions).
- **C8 — Capacity / plan-limit enforcement at admission**: When a per-meeting capacity or plan-tier limit is **configured** (value owned by features 015/002), admitting beyond it is **refused with a clear capacity reason**; when **none is configured**, admission **proceeds**. *Rationale*: build-order rule — plan/tier limits are owned by higher-numbered feature 015 (and per-meeting caps by 002); this feature enforces a configured limit via a seam with a permissive default and records the seam. Article V (workflow over bloat) without coupling to billing internals.

## Assumptions

- **Identity, roles, guests & isolation exist (feature 001)**: the six-role model, guest/anonymous identity attribution and de-duplication, domain-restricted invites, and tenant isolation are provided by feature 001. This feature reuses the guest-identity model to attribute and de-duplicate anonymous arrivals, the role model for who-may-admit, and tenant scoping for every lobby surface.
- **Meetings, join links, join window & admission-policy default exist (feature 002)**: the meeting, its validated host/participant join links, the join-window bounds, and the meeting's admission-policy default value (open vs waiting-room, possibly set by a template) are owned by feature 002. This feature consumes them; it does not create meetings or links, and it treats the join-window bounds as the outer limit of waiting and of the re-admission fast-path.
- **Audit backbone sequencing (feature 009)**: the tamper-evident, hash-chained audit log is feature 009. This feature defines which admission events must be recorded and with what fields and emits them through a single recording interface from day one, so events captured before 009 lands migrate into the backbone without loss; once 009 lands, this feature flows through the real hash-chained store.
- **Intake content is features 010/011**: the intake form, questions, and full intake record are owned by features 010/011. This feature consumes a **read-only intake summary via an IntakeSummaryPort** (a deferred dependency with a safe stub that returns "no summary available" until 010/011 land), enforces field-level access control over what it shows, and never authors or stores intake content.
- **Notification delivery is feature 016**: delivery of a "someone waiting" alert over push/email/SMS is owned by feature 016. This feature owns the in-app real-time arrival signal and emits a notification intent through a **notification port/seam** (stubbed now); arrival visibility never depends solely on the external channel.
- **Media/session is feature 004**: the audio/video session an admitted person enters is owned by feature 004. Admission gates media entry via a handoff seam; no live SFU is integrated in this feature (consistent with the standing decisions — LiveKit self-hosted, adapter, no live server now).
- **Consent and required pre-entry steps are features 011/012**: a template may declare consent or another required step before a person reaches media. This feature does not author or store consent; it admits to the room and respects that an owning feature may interpose a required step before media. (No consent gate is built here.)
- **Capacity/plan limits are features 015/002**: numeric capacity and plan-tier limits are owned by features 015/002. This feature enforces a configured capacity at admission via a seam and behaves permissively when none is configured.
- **Real-time transport is server-authoritative**: the lobby's real-time state is propagated server-side and is authoritative; clients never own admission truth (Articles X/XIII). The concrete transport is chosen in the plan; the feature-specific standing decision favors a server-side WebSocket gateway. The spec states only the real-time behavior, not the transport.
- **Single deployment region / residency**: all lobby and admission data resides in-region per the DPDP residency baseline (Article IV); no cross-region replication is specified.
- **Verticals do not change the admission model**: niche-aware UX (labels, prompts, which template turns the waiting room on by default) is driven by templates and i18n; the underlying waiting-arrival / room-state / rule / event model is identical across verticals.
- **Deferred sub-features**: knock-to-request on an already-locked room (as a host-notifying re-request queue), breakout-room-specific admission, and waiting-room chat are out of scope for this feature; a locked room simply refuses new entry, and these can attach later without reshaping the admission model.
