# Feature Specification: Audio/Video Session Experience

**Feature Branch**: `004-av-session`

**Created**: 2026-06-11

**Status**: Draft

**Input**: User description: "Build the core real-time audio/video session experience so meetings are reliable, clear, and resilient on imperfect networks: HD A/V with camera and mic controls, device selection and a pre-join device test, network quality indicator and noise suppression, auto-reconnect and bandwidth adaptation, grid and active-speaker layouts, and adaptive room modes (consultation, class, private, observation, low-bandwidth audio-first)."

## Overview

This feature is the live room itself — the moment a meeting stops being a schedule entry and a waiting list and becomes people seeing and hearing each other. Feature 002 decides *that* a meeting exists and *who* may join; feature 003 decides *whether and when* each arriving person is admitted. This feature governs what happens *after* admission: establishing and sustaining real-time audio and video between the people in the room, giving each of them control over their own microphone, camera, and devices, and giving the host control over how the room is arranged for the work at hand.

For VideoMeet's regulated customers the bar is not "video works" but "video works **reliably, clearly, and resiliently on imperfect networks**" — a therapy client on rural mobile data must not be dropped from a session mid-sentence; a lawyer's consultation must stay private and stable; a class of students on mixed connections must each get the best experience their link can sustain. The guiding principle of this feature is **graceful degradation, never silent disconnection**: when the network deteriorates, the experience steps down (lower video quality, then audio-first) and the client tries to recover, rather than dropping the participant out of the room.

This feature also makes the room **niche-aware** (constitution Article II) through **adaptive modes** — a consultation mode that keeps the focus on the speaking practitioner, a class mode that spotlights the instructor, a private one-to-one mode, an observation mode that lets an assistant or trainee watch without disrupting, and a low-bandwidth audio-first fallback. The active mode shapes who is emphasized on screen and what each role may do, but it never changes who was authorized to be in the room (that was settled by 001/002/003).

Two planes meet here. The **media plane** carries the actual audio and video between participants; it is provided by a real-time media service, not built from scratch, and the participant's device connects to it directly for low latency. The **control plane** is VideoMeet's server: it authorizes each participant for media **only after admission has succeeded**, issues each participant a short-lived, role-scoped credential to join the media room, and is the authoritative source for room-level control state — the active mode/layout, and the broadcast of mute and camera state — propagated in real time. A participant can never obtain media access without a valid, admission-gated credential from the control plane (default-deny, Article VI), and the credential's scope reflects the participant's role (e.g., an observer is admitted to receive but not to publish disruptive media).

This specification defines the *behavior* of the in-session A/V experience. It does not define screen sharing (feature 005), in-meeting chat (feature 006), breakout rooms (feature 007), or recording (feature 008) — those are separate features that build on this room. It also does not re-define admission (003), join links and the join window (002), or identity, roles, and tenant isolation (001); those are consumed as established seams.

### Scope

- **Real-time audio and video** — once admitted, a participant is connected to the room's media so they can be seen and heard, and can see and hear others, in real time, with the highest quality their connection and the room's mode can sustain.
- **Microphone mute/unmute and camera on/off** — every participant controls their own microphone and camera; toggling either takes effect immediately and the new state is reflected to all other participants promptly.
- **Device selection** — a participant can choose which camera, microphone, and speaker/output device to use, both before joining and during the call, and the choice is honored for their media.
- **Pre-join device test** — before entering the room (or before media is established), a participant can preview their camera, see a live microphone input-level indicator, and verify their speaker/output, and adjust their device choices, so they are not surprised once in the session.
- **Network quality indicator** — each participant can see an indication of their own real-time connection quality, and the host can see a per-participant quality indication, so degraded connections are visible rather than mysterious.
- **Background noise suppression** — a participant can have background noise suppressed on their outgoing audio, with the ability to toggle it.
- **Auto-reconnect on connection loss** — on a transient connection drop, the client automatically attempts to reconnect and restore the participant's media within a bounded window, without requiring a full manual rejoin where possible; the participant's in-room presence is preserved across the reconnect.
- **Bandwidth adaptation & low-bandwidth fallback** — the experience adapts to available bandwidth, stepping video quality down as needed and, under sustained low bandwidth, prioritizing audio (audio-first), so a poor connection degrades the experience instead of disconnecting the participant.
- **Layouts: grid and active-speaker** — a participant can view the room as a grid of participants or focused on the active speaker, and switch between them quickly; the active speaker is detected and surfaced.
- **Adaptive room modes** — the host can set the room's mode to match the workflow: **consultation** (speaker-first, one-to-few), **class** (instructor spotlight), **private** (one-to-one), **observation** (assistants/trainees watch without disrupting), and **low-bandwidth fallback** (audio-first prioritization). Setting the mode is an authorized, recorded control action that applies for the intended audience.
- **Admission-gated, role-scoped media access** — media access is granted only after admission (feature 003) succeeds, via a short-lived credential whose capabilities reflect the participant's role (e.g., observers receive but do not publish disruptive media); the control plane is authoritative.
- **In-session presence and roster** — the room maintains a live roster of who is currently connected, each with their current mute/camera state and role, kept consistent across all participants in real time.

### Out of Scope

- **Screen sharing and visual collaboration** — sharing a screen/window/tab, presenter spotlight of shared content, request-to-share, annotations (feature 005). This feature establishes the A/V room that screen sharing later extends; it does not implement sharing.
- **In-meeting chat and message history** — text chat, announcements, private messages (feature 006). The room's real-time control channel established here is reused by chat, but chat behavior is feature 006.
- **Breakout rooms and session segmentation** — splitting the room into sub-rooms, moving participants, breakout timers (feature 007). This feature governs the single (main) room's media; breakouts build on it.
- **Recording and playback** — recording the session, the recording indicator, recording consent, storage, and retention (feature 008). This feature broadcasts mode/mute state but does not capture, store, or play back media. (When recording lands, the recording indicator surfaces in this room via a seam.)
- **Admission, waiting room, room lock, and the admitted→may-join-media handoff origin** — feature 003. This feature *consumes* the admission outcome (the precondition that a participant has been admitted) before granting media access; it does not perform admission.
- **Meeting creation, join links, host-vs-participant link scopes, and the join window** — feature 002. This feature consumes the meeting, the participant's already-validated join context, the role the link/admission established, and the join-window bounds; it does not create meetings or links.
- **Identity, roles, guest identity, and tenant isolation** — feature 001. This feature *uses* the role model (to scope media capabilities and who may change the mode), the guest-identity model (to attribute anonymous participants in the roster and records), and tenant scoping; it does not define them.
- **The media service deployment, codecs, and transport internals** — the choice and operation of the real-time media service (self-hosted, in-region) and its low-level transport are an implementation/plan concern; this spec states only the observable behavior (quality, reconnect, degradation) the participant experiences.
- **Consent and required pre-entry steps** — a template may require consent before a participant reaches media (features 011/012). This feature does not author or store consent; it establishes media for a participant who has cleared admission and any required step interposed by the owning feature.
- **Quality/telemetry analytics dashboards and reporting** — aggregation, dashboards, and reports over connection-quality and reconnect telemetry (feature 018). This feature *emits* per-session quality/reconnect telemetry through a seam; analytics is feature 018.
- **Plan-tier and per-meeting participant limits (the numeric values)** — the maximum participants permitted per plan tier and per meeting (features 015/002). This feature *enforces* a configured limit at media join via a seam and behaves permissively when none is configured; it does not own the numbers.
- **Per-participant ejection/removal and forced mute by the host** — beyond the participant's own controls and the host's mode/layout control, host moderation actions such as ejecting a participant or force-muting are explicitly deferred (see Assumptions); a participant controls their own microphone and camera in this feature.
- **Live captions / transcription** — captions and transcripts are out of scope (the controls are designed to be captions-ready for a later feature), as is virtual background / video effects beyond noise suppression.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A participant tests their devices and joins to clear, real-time audio and video (Priority: P1)

A client has been admitted to a session. Before being connected (or at the pre-join step), they see a preview of their own camera, a live meter showing that their microphone is picking up sound, and a way to test their speaker, and they can pick which camera, microphone, and speaker to use. When they proceed, they are connected to the room and can see and hear the other people, who can see and hear them, in real time. Their chosen devices are the ones actually used in the call.

**Why this priority**: This is the MVP core and the reason the feature exists — establishing working, real-time A/V with the participant's own devices is the minimum that delivers value, and every other story builds on a connected room. A pre-join device test is the single biggest reducer of "I can't hear you / my camera isn't working" friction at the start of regulated sessions. (Per the tasks note, core A/V + mute + camera + reconnect + basic layout is the MVP slice.)

**Independent Test**: Can be fully tested by joining a meeting as an admitted participant, confirming the pre-join step previews the selected camera, shows a live mic input-level indicator, and lets a speaker test play, switching device selections and confirming the selection persists into the call, then connecting and confirming bidirectional real-time audio and video with another participant using the chosen devices.

**Acceptance Scenarios**:

1. **Given** an admitted participant at the pre-join step, **When** they open the device test, **Then** they see a live preview of the currently selected camera, a real-time input-level indicator for the selected microphone, and a means to test the selected speaker/output.
2. **Given** the device test, **When** the participant selects a different camera, microphone, or speaker, **Then** the preview/level indicator updates to the newly selected device and the selection is remembered for the session.
3. **Given** a participant who has chosen their devices, **When** they join the room, **Then** they are connected to the room's media and can see and hear other connected participants, and the devices they selected at pre-join are the ones used in the call.
4. **Given** a connected participant, **When** another participant is speaking with their camera on, **Then** the first participant sees that participant's video and hears their audio in real time (low latency suitable for conversation).
5. **Given** a participant whose selected camera or microphone becomes unavailable (e.g., unplugged) during the call, **When** the device is lost, **Then** the participant is clearly informed and can select an alternative device without leaving the room.
6. **Given** a participant who declines or lacks a camera, **When** they join, **Then** they can still participate with audio only (camera is not mandatory to enter), and they are shown in the roster without video.

---

### User Story 2 - Each participant controls their own microphone and camera, reflected to everyone (Priority: P1)

During a session, every participant can mute and unmute their own microphone and turn their own camera on and off at any time. When they do, the change happens immediately for them and is shown promptly to everyone else in the room — a muted participant is clearly indicated as muted to all, and a participant who turns their camera off is shown without video. No one can be unmuted or have their camera turned on without their own action.

**Why this priority**: Self-control of microphone and camera is a baseline expectation of any conferencing tool and a privacy guarantee (a client must be certain they are muted when they think they are); it is part of the MVP slice and is independently testable on top of a connected room.

**Independent Test**: Can be fully tested by connecting two participants, muting one and confirming the other sees them as muted promptly and hears no audio from them, unmuting and confirming audio resumes, turning a camera off and confirming the other sees no video and an indicator, and confirming that one participant cannot cause another to be unmuted or camera-on.

**Acceptance Scenarios**:

1. **Given** a connected participant, **When** they mute their microphone, **Then** their outgoing audio stops immediately and every other participant sees them indicated as muted promptly and hears no audio from them.
2. **Given** a muted participant, **When** they unmute, **Then** their outgoing audio resumes and the muted indication is removed for all other participants promptly.
3. **Given** a connected participant, **When** they turn their camera off, **Then** their outgoing video stops and every other participant sees them without video (with a clear "camera off" indication) promptly.
4. **Given** a participant with their camera off, **When** they turn it back on, **Then** their video resumes for all other participants promptly.
5. **Given** any participant, **When** any other participant attempts an action, **Then** no participant's microphone or camera can be turned on by anyone other than that participant themselves (self-control is absolute in this feature; host force-mute is out of scope).
6. **Given** a participant's mute/camera state, **When** a new participant joins mid-session, **Then** the newcomer immediately sees the correct current mute/camera state of everyone already in the room (state is consistent, not just event-driven).

---

### User Story 3 - A participant on a poor connection stays in the session with degraded quality instead of dropping (Priority: P1)

A participant is on an unreliable connection (rural mobile data, congested WiFi). As their available bandwidth drops, the video they send and receive automatically steps down in quality rather than freezing or dropping the call; if bandwidth becomes very constrained for a sustained period, the experience falls back to audio-first so the conversation can continue without video. When a transient drop occurs, the client automatically tries to reconnect and restore their media within a bounded window, keeping their place in the room, rather than ejecting them and forcing a full rejoin. Throughout, the participant can see an indication of their connection quality.

**Why this priority**: "Reliable, clear, and resilient on imperfect networks" is the headline promise of this feature and the differentiator for VideoMeet's customers, whose clients are frequently on poor connections; resilience (reconnect + degradation) is part of the MVP slice and is a critical path requiring tests, including the negative path (do not drop).

**Independent Test**: Can be fully tested by connecting a participant and simulating degrading bandwidth — confirming received/sent video quality steps down and the connection-quality indicator reflects it — then simulating sustained low bandwidth and confirming the experience falls back to audio-first while remaining connected, and finally simulating a transient disconnect and confirming the client auto-reconnects and restores media within the bounded window without a manual full rejoin and without losing the participant's place.

**Acceptance Scenarios**:

1. **Given** a connected participant, **When** their available bandwidth decreases, **Then** the video quality they send and/or receive is reduced automatically to fit the available bandwidth, and they are not disconnected solely due to reduced bandwidth.
2. **Given** a participant under sustained low bandwidth that cannot support usable video, **When** the constraint persists, **Then** the experience falls back to audio-first (audio prioritized, video suspended or minimized) so the conversation continues, and the participant is informed they are in a low-bandwidth/audio-first state.
3. **Given** a participant whose connection improves after degradation, **When** bandwidth recovers, **Then** the experience can step back up (video restored / quality increased) without requiring a manual rejoin.
4. **Given** a connected participant who suffers a transient connection drop, **When** connectivity returns within the reconnect window, **Then** the client automatically reconnects and restores the participant's media without a full manual rejoin where possible, and the participant retains their place/presence in the room.
5. **Given** a participant whose connection does not return within the reconnect window, **When** the window elapses, **Then** the participant is clearly informed that they were disconnected and is offered a way to rejoin (and a rejoin within the join window is treated by admission per feature 003's re-admission rule).
6. **Given** any connected participant, **When** they look at the quality indicator, **Then** they can see an indication of their own current connection quality, and the host can see a per-participant quality indication, updated as conditions change.

---

### User Story 4 - A host sets the room's mode to fit the workflow (Priority: P2)

A host running a session can set the room's mode to match what they are doing: a one-to-one **private** consultation, a **consultation** mode that keeps the focus on whoever is speaking for a small group, a **class** mode that spotlights the instructor for a teaching session, an **observation** mode in which an assistant or trainee can watch without disrupting the session, or a **low-bandwidth** mode that prioritizes audio for everyone when the room is on poor connections. Setting the mode changes how the room is arranged and emphasized for the intended audience, takes effect promptly for everyone, and is a recorded control action. Only the host (or a role explicitly permitted) can change the room mode; an ordinary participant cannot.

**Why this priority**: Adaptive modes are the niche-aware differentiator (Article II) that makes the room fit therapy, legal, education, and fitness workflows, but they are an enhancement layered on a working room (US1–US3); per the tasks note, adaptive modes are V1, with core A/V first. Mode is host-authoritative, which is a security-relevant control action that must be gated and recorded.

**Independent Test**: Can be fully tested by joining as host and switching the room through each mode, confirming each mode applies the intended arrangement/emphasis for the intended audience promptly, confirming the change is recorded with actor and timestamp, and confirming a non-host participant cannot change the room mode (the attempt is denied and recorded).

**Acceptance Scenarios**:

1. **Given** a host in a session, **When** the host sets the room to consultation mode, **Then** the room emphasizes the active speaker (speaker-first) for the intended audience and the change takes effect promptly for all participants.
2. **Given** a host in a teaching session, **When** the host sets class mode, **Then** the instructor is spotlighted for the participants and the change takes effect promptly.
3. **Given** a host, **When** the host sets private (one-to-one) mode for a two-person session, **Then** the room is arranged for the one-to-one interaction.
4. **Given** a host, **When** the host sets observation mode and an assistant/trainee is present as an observer, **Then** the observer can watch the session (receive audio/video) without disrupting it (the observer does not publish disruptive media), consistent with the observer's role-scoped media access (FR-024).
5. **Given** a room on poor connections, **When** the host sets low-bandwidth mode, **Then** audio is prioritized for the room (video de-emphasized/suspended) so the session remains usable.
6. **Given** a non-host participant, **When** they attempt to change the room mode, **Then** the attempt is denied with a clear "not permitted" reason and the denial is recorded (default-deny); the room mode is unchanged.
7. **Given** any room-mode change, **When** it completes, **Then** it is recorded with the acting host, the previous and new mode, a timestamp, and a correlation identifier.

---

### User Story 5 - A participant switches between grid and active-speaker layout (Priority: P2)

A participant viewing a session can choose how they personally see the room — a grid showing many participants at once, or a focused active-speaker view that enlarges whoever is currently speaking — and switch between them quickly. The active speaker is detected automatically and surfaced so the focused view follows the conversation. This personal layout choice affects only that participant's own screen; it does not change the room's mode for others.

**Why this priority**: A quick layout switch and active-speaker detection are core to a comfortable A/V experience and are part of the MVP "basic layout" slice, but they are a per-viewer convenience distinct from the host-authoritative room mode (US4); they are independently testable on a connected room.

**Independent Test**: Can be fully tested by connecting three or more participants, switching one participant's view between grid and active-speaker and confirming each renders correctly, confirming the active-speaker view follows whoever is speaking, and confirming that this participant's layout choice does not change what other participants see.

**Acceptance Scenarios**:

1. **Given** a connected participant in a multi-person room, **When** they choose grid layout, **Then** they see multiple participants arranged in a grid.
2. **Given** the same participant, **When** they switch to active-speaker layout, **Then** the currently speaking participant is enlarged/focused and the view follows the active speaker as the speaker changes.
3. **Given** active-speaker detection, **When** a different participant begins speaking, **Then** the active-speaker indication updates to that participant within a short, conversational delay.
4. **Given** one participant changes their personal layout, **When** another participant views the room, **Then** the second participant's layout is unaffected (personal layout is per-viewer; room mode is the host-level control in US4).
5. **Given** a participant in active-speaker layout when no one is speaking, **When** there is silence, **Then** the view shows a sensible default (e.g., the last active speaker or the host) rather than flickering between participants.

---

### User Story 6 - Media access is granted only after admission and scoped to the participant's role (Priority: P1)

A person can only obtain access to the room's audio/video after they have been admitted (feature 003). The access they receive is scoped to their role: a host/practitioner and ordinary participants can send and receive audio/video, while an observer (assistant or trainee in observation mode) is admitted to receive media but not to publish disruptive media. No one can join the media of a room without a valid, admission-gated credential issued by VideoMeet's server, and that credential is short-lived. A participant who was never admitted, or whose access has expired, cannot connect to the room's media.

**Why this priority**: Admission-gated, role-scoped media access is the security spine of the room (Articles I, VI) and the seam to feature 003 the orchestrator requires; without it, the waiting room and admission controls would be meaningless because anyone could connect to media directly. It is part of the MVP slice and is a critical path requiring negative tests.

**Independent Test**: Can be fully tested by attempting to connect to a room's media without having been admitted and confirming it is refused, confirming an admitted participant receives a short-lived role-scoped credential and can connect, confirming an observer's credential permits receiving but not publishing disruptive media, and confirming an expired credential cannot be used to connect.

**Acceptance Scenarios**:

1. **Given** a person who has not been admitted to a meeting (feature 003), **When** they attempt to obtain media access for the room, **Then** access is refused (default-deny) and no media credential is issued.
2. **Given** a participant who has been admitted, **When** they request media access, **Then** the server issues a short-lived, role-scoped credential that permits them to connect to the room's media with capabilities appropriate to their role, and the issuance is recorded.
3. **Given** an observer (assistant/trainee admitted in an observation capacity), **When** they connect with their credential, **Then** they can receive the room's audio/video but cannot publish disruptive media (their role does not permit it), consistent with observation mode (US4).
4. **Given** an issued media credential, **When** its short lifetime expires, **Then** it can no longer be used to obtain or sustain unauthorized new media access, and continued participation relies on the participant remaining validly in the session (with renewal handled transparently where the participant is still entitled).
5. **Given** any participant connected to media, **When** their session is examined, **Then** their media presence is attributable to their resolved identity (member or guest, feature 001), so the session roster and any emitted records can attribute who was connected.
6. **Given** a meeting with a configured participant limit (features 015/002), **When** admitting/connecting a participant would exceed the limit, **Then** media access is refused with a clear capacity reason; when no limit is configured, access proceeds (capacity seam, FR-028).

---

### User Story 7 - Background noise on a participant's audio is suppressed (Priority: P3)

A participant in a noisy environment (a busy clinic, a home with background sound) can have background noise suppressed on the audio they send, so the other participants hear them clearly without distracting noise. The participant can turn noise suppression on or off.

**Why this priority**: Noise suppression materially improves clarity for the verticals VideoMeet serves (a therapy or legal conversation must be intelligible), but it is an audio-quality enhancement on top of working audio (US1–US2) and is independently testable; it is not part of the minimum connected-room slice.

**Independent Test**: Can be fully tested by connecting a participant in a noisy environment, enabling noise suppression and confirming background noise on their outgoing audio is reduced for other participants, and toggling it off and confirming the control responds.

**Acceptance Scenarios**:

1. **Given** a connected participant, **When** noise suppression is enabled for their microphone, **Then** background noise on their outgoing audio is reduced so others hear their voice more clearly.
2. **Given** a participant with noise suppression on, **When** they toggle it off, **Then** noise suppression stops applying to their outgoing audio.
3. **Given** the participant's noise-suppression preference, **When** they set it (on/off), **Then** the preference is honored for their session.

---

### Edge Cases

- **No camera or microphone available / permission denied by the device or browser**: a participant who cannot grant or does not have a camera/microphone can still join (audio-only, or as a listen-only participant if no mic) where their role allows; they are clearly told which devices are unavailable and why, and the absence of a camera never blocks entry. A participant with no microphone is shown as muted/listen-only in the roster.
- **Device changes mid-call (unplug, switch headset)**: when the in-use camera/mic/speaker becomes unavailable or a new device appears, the participant is informed and can re-select without leaving the room; the call continues on the remaining/working devices.
- **Sustained low bandwidth that cannot support even audio**: the system continues to prioritize audio to the last sustainable point; if even audio cannot be sustained, the participant is informed of the disconnect and offered rejoin (per US3.5) rather than being left in a frozen state.
- **Reconnect window elapses**: if reconnection does not succeed within the bounded window, the participant is treated as disconnected, told clearly, and offered a rejoin; a rejoin is subject to admission/re-admission (feature 003) and the join window (feature 002) — e.g., if the host locked the room during the outage, the returner is handled by the locked-room rule.
- **Reconnect after the join window closed or the meeting ended**: reconnection/rejoin is refused with a clear "meeting ended / window closed" outcome (window bounds owned by feature 002); the participant is not left attempting to reconnect indefinitely.
- **Active-speaker thrash (multiple people talking, rapid turn-taking, or background noise triggering detection)**: active-speaker focus is stabilized (debounced) so the focused view does not flicker rapidly; simultaneous speakers resolve to a sensible, stable choice.
- **Mode change while participants are mid-degradation**: setting low-bandwidth mode while some participants are already degraded is consistent (audio-first applies room-wide); setting a video-heavy mode (e.g., class) does not force a degraded participant above their sustainable quality — each participant still receives only what their connection can sustain.
- **Observer attempts to unmute/turn on camera**: an observer's role-scoped credential does not permit publishing disruptive media; an attempt is prevented and (where it constitutes a control action) the denial is observable; the observer remains a non-disruptive watcher.
- **Host leaves / loses connection**: the room continues for the remaining participants per the meeting's rules; a host who reconnects within the window resumes host controls (mode change). (Host-departure policy values — e.g., end-on-host-leave — are owned by the meeting/template, features 002/011; this feature honors a configured policy and otherwise keeps the room running.)
- **Two co-hosts change the room mode concurrently**: the outcome is deterministic (last-write-wins on the room mode; both changes recorded); the room never lands in an ambiguous/contradictory mode, and all participants converge on the same mode.
- **Joining at capacity**: when a configured participant limit (features 015/002) is reached, the next media join is refused with a clear capacity reason rather than silently degrading everyone; when no limit is configured, joins proceed.
- **Stale roster entry after an ungraceful drop**: if a participant disappears without a clean leave, the roster reconciles them to a disconnected/absent state within a bounded time so the roster reflects who is actually connected (no phantom participants).
- **Credential replay or use by a non-admitted party**: a media credential cannot be used by anyone other than the admitted participant it was issued to, and an expired or never-admitted credential cannot connect (default-deny); such attempts are refused.
- **Pre-join test on a meeting that is open-policy (no waiting room)**: the device test still runs before media is established; admission having been satisfied (open policy still records entry, feature 003) is the precondition, after which media access is granted.
- **Noise suppression unavailable on the device/environment**: if suppression cannot be applied, the participant is informed and audio still functions (suppression is an enhancement, never a precondition to being heard).

## Requirements *(mandatory)*

### Functional Requirements

**Media Establishment & Real-Time A/V**

- **FR-001**: System MUST connect an admitted participant to the room's real-time media so that, where their role and devices permit, they can send and receive audio and video and can see and hear other connected participants in real time at a latency suitable for live conversation.
- **FR-002**: System MUST allow a participant to join with audio only (no camera) and MUST NOT require a working camera as a precondition to entering the room; a participant with no available microphone MUST be able to join as a listen-only participant where their role permits and MUST be shown accordingly in the roster.
- **FR-003**: System MUST deliver to each participant the highest media quality their connection and the room's current mode can sustain, and MUST NOT require all participants to share a single fixed quality (each participant's received/sent quality adapts to their own connection).

**Microphone & Camera Self-Control**

- **FR-004**: System MUST allow every connected participant to mute and unmute their own microphone and to turn their own camera on and off at any time, with the change taking effect for them immediately.
- **FR-005**: System MUST reflect a participant's mute and camera state to all other participants promptly and consistently: a muted participant MUST be indicated as muted to all others (and produce no audio), and a camera-off participant MUST be shown without video with a clear indication.
- **FR-006**: System MUST ensure that no participant's microphone or camera can be enabled by anyone other than that participant; self-control of one's own microphone and camera is absolute in this feature (host-initiated force-mute/ejection is out of scope).
- **FR-007**: System MUST present a participant who joins mid-session with the correct current mute and camera state of everyone already connected (state is authoritative and consistent, not only inferred from missed events).

**Device Selection & Pre-Join Test**

- **FR-008**: System MUST allow a participant to select which camera, microphone, and speaker/output device to use, both before joining (pre-join) and during the call, and MUST honor the selected devices for that participant's media.
- **FR-009**: System MUST provide a pre-join device test in which the participant can preview the selected camera, see a real-time input-level indicator for the selected microphone, and test the selected speaker/output, before media is established in the room.
- **FR-010**: System MUST remember a participant's device selection from the pre-join test into the live call so the choice does not have to be re-made on entry.
- **FR-011**: System MUST handle a device becoming unavailable mid-call (e.g., unplugged) by informing the participant and allowing them to select an alternative device without leaving the room; the session MUST continue on the remaining working devices.
- **FR-012**: When a camera or microphone is unavailable or its permission is denied at the device/platform level, system MUST clearly inform the participant which devices are unavailable and why, and MUST still allow entry where the participant's role permits (audio-only or listen-only), never silently failing.

**Network Quality, Reconnect & Degradation**

- **FR-013**: System MUST show each participant an indication of their own current connection quality, and MUST provide the host a per-participant connection-quality indication; quality indications MUST update as conditions change.
- **FR-014**: System MUST adapt to available bandwidth by automatically reducing the video quality a participant sends and/or receives as bandwidth decreases, and MUST NOT disconnect a participant solely because their bandwidth is reduced (graceful degradation, not disconnection).
- **FR-015**: Under sustained low bandwidth that cannot support usable video, system MUST fall back to audio-first (prioritize audio; suspend or minimize video) so the conversation continues, and MUST inform the participant they are in a low-bandwidth/audio-first state.
- **FR-016**: When a degraded participant's connection recovers, system MUST be able to step the experience back up (restore video / increase quality) without requiring a manual full rejoin.
- **FR-017**: On a transient connection drop, system MUST automatically attempt to reconnect and restore the participant's media within a bounded reconnect window without a full manual rejoin where possible, and MUST preserve the participant's in-room presence across a successful reconnect.
- **FR-018**: If reconnection does not succeed within the bounded window, system MUST clearly inform the participant that they were disconnected and offer a way to rejoin; a rejoin MUST be subject to admission/re-admission (feature 003) and the join window (feature 002), and the system MUST NOT leave the participant attempting to reconnect indefinitely after the meeting/window has ended.

**Layouts & Active Speaker**

- **FR-019**: System MUST let each participant choose, for their own view, between a grid layout (multiple participants) and an active-speaker layout (the current speaker focused/enlarged), and switch between them quickly; this personal layout choice MUST affect only that participant's own view and MUST NOT change the room for others.
- **FR-020**: System MUST detect the active speaker and surface it so the active-speaker view follows the conversation, updating within a short conversational delay, and MUST stabilize the focus (debounce) so it does not flicker rapidly among speakers or on transient noise; when no one is speaking it MUST show a sensible default (e.g., last active speaker or host).

**Adaptive Room Modes (host-authoritative)**

- **FR-021**: System MUST allow the host (or a role explicitly permitted, default-deny otherwise) to set the room's mode to one of: consultation (speaker-first, one-to-few), class (instructor spotlight), private (one-to-one), observation (assistants/trainees watch without disrupting), and low-bandwidth (audio-first prioritization); the mode MUST apply for the intended audience and MUST take effect promptly for all affected participants.
- **FR-022**: System MUST treat a room-mode change as an authorized control action: a participant without permission to change the mode MUST be denied with a clear "not permitted" reason and the denial MUST be recorded (default-deny); a permitted change MUST be recorded with the acting host, previous and new mode, timestamp, and correlation identifier.
- **FR-023**: System MUST keep the room's active mode consistent for all participants and MUST resolve concurrent mode changes deterministically (last-write-wins on the room mode), so the room never lands in a contradictory mode and all participants converge on the same active mode.

**Role-Scoped, Admission-Gated Media Access**

- **FR-024**: System MUST grant media access only after the participant has been admitted (feature 003 admission outcome), MUST issue a short-lived, role-scoped media credential whose capabilities reflect the participant's role (e.g., host/participant may send and receive; an observer may receive but not publish disruptive media), and MUST refuse media access to anyone not admitted (default-deny).
- **FR-025**: System MUST ensure a media credential is bound to the admitted participant it was issued for and cannot be used by another party; an expired or never-issued credential MUST NOT be usable to obtain or sustain unauthorized new media access, and continued participation for a still-entitled participant MUST be sustained transparently (e.g., renewal) without granting access beyond entitlement.
- **FR-026**: System MUST attribute every media participant to their resolved identity (member or guest, feature 001) so the live roster and any emitted records identify who was connected; tenant scoping (FR-029) MUST apply to all media access and roster data.

**In-Session Presence & Roster**

- **FR-027**: System MUST maintain a live roster of currently-connected participants, each with their role and current mute/camera state, kept consistent across all participants in real time, and MUST reconcile a participant who drops ungracefully to a disconnected/absent state within a bounded time so the roster contains no phantom participants.

**Capacity (enforcement seam — limit value owned by 015/002)**

- **FR-028**: System MUST respect a configured per-meeting/plan participant limit when granting media access: when admitting/connecting a participant would exceed a configured limit, media access MUST be refused with a clear capacity reason; when no limit is configured, access MUST proceed. The numeric participant-limit values are owned by features 015/002.

**Tenant Isolation, Real-Time Behavior, Records & Telemetry**

- **FR-029**: System MUST scope every media session, credential, roster, mode/layout state, and emitted record to its owning organization and MUST NEVER allow the media session, roster, or control state of one organization to be visible or actionable by another (tenant isolation enforced at the data-access layer).
- **FR-030**: System MUST propagate room control state — active mode, and participants' mute/camera state — to all entitled participants in real time and authoritatively from the server, so that no two participants see contradictory room control state and clients never own room-control truth.
- **FR-031**: System MUST emit an audit event for every trust-relevant control action in the room — room-mode change, denied mode change (out-of-role attempt), media-access credential issuance, and refusal of media access (not-admitted/expired/capacity) — each carrying actor (the participant or "system" as applicable), target (room or participant), action, before/after where applicable, timestamp, and a correlation identifier, through the organization's tamper-evident audit interface (storage backbone owned by feature 009; until it lands, events are captured through the same recording interface so none is lost). Routine, high-frequency self-actions (a participant muting themselves, a personal layout switch) are session telemetry, not audit events.
- **FR-032**: System MUST emit per-session connection-quality and reconnect telemetry (PII-free) through a telemetry seam for the analytics feature (018); this telemetry MUST NOT contain audio/video content or message bodies, and analytics aggregation/reporting is out of scope here.

**State & Lifecycle**

- **FR-033**: System MUST model a participant's in-session media lifecycle with explicit states and valid transitions (e.g., admitted → connecting → connected → reconnecting → connected | disconnected; and within connected: muted/unmuted, camera-on/off) and MUST reject actions incompatible with the current state (e.g., publishing media without a valid credential) with a clear outcome and no change.

### Key Entities

- **Media Session (Room)**: the live media context for a single meeting (or occurrence) — its currently-connected participants, its active mode (consultation | class | private | observation | low-bandwidth), and its configured capacity. The unit that participants connect to and that mode/layout control acts on. Tenant-scoped; distinct from the meeting record (002) and the lobby/room state (003).
- **Participant Media State**: a single connected participant's state within a media session — resolved identity (member or guest, feature 001), role, connection state (connecting | connected | reconnecting | disconnected), mute state, camera state, current connection-quality indication, and selected devices. The unit reflected in the roster and broadcast to others.
- **Media Access Credential**: the short-lived, role-scoped authorization that lets an admitted participant connect to the room's media; bound to the participant, carries role-appropriate capabilities (send/receive vs receive-only for observers), and expires. Issued by the control plane only after admission; never minted for a non-admitted person.
- **Room Mode**: the host-authoritative arrangement/emphasis of the room (consultation | class | private | observation | low-bandwidth) that determines who is spotlighted and what observers may do; changing it is a recorded control action with previous/new values.
- **Personal Layout (per-viewer)**: an individual participant's own view choice (grid vs active-speaker); affects only that viewer and is not a room-level or recorded control action.
- **Device Selection**: a participant's chosen camera, microphone, and speaker/output devices, captured at pre-join and adjustable in-call, honored for that participant's media.
- **Connection-Quality / Reconnect Telemetry (reference)**: PII-free per-session signals about connection quality, degradation, and reconnects, emitted through a seam for the analytics feature (018); contains no media content.
- **Control / Media Audit Event**: the audit record of a trust-relevant room control action (mode change, denied mode change, credential issuance, media-access refusal) — actor or system, target (room or participant), action, before/after where applicable, timestamp, correlation identifier. Append-only; storage owned by feature 009.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of admitted participants who proceed from the pre-join step are connected to the room's media with the devices they selected at pre-join, and bidirectional real-time audio/video is established between two connected participants in standard network conditions (verified by a join-and-connect test); the pre-join test previews the selected camera and shows a live mic input level before media is established.
- **SC-002**: When a participant mutes/unmutes or turns their camera off/on, the new state is reflected to every other connected participant within a few seconds, and a participant who joins mid-session sees the correct current mute/camera state of everyone already present in 100% of cases (verified by a state-propagation/consistency test).
- **SC-003**: 100% of self-control attempts succeed for the participant's own microphone/camera, and 0% of attempts by any participant can enable another participant's microphone or camera (verified by a self-control test).
- **SC-004**: Under decreasing bandwidth, video quality steps down automatically and 0% of participants are disconnected solely due to reduced bandwidth; under sustained low bandwidth the experience falls back to audio-first while remaining connected in 100% of those cases (verified by a degradation test) — graceful degradation, never silent disconnect.
- **SC-005**: On a transient connection drop, the client auto-reconnects and restores media within the bounded reconnect window without a full manual rejoin in 100% of in-window recovery cases, preserving the participant's room presence; when the window elapses the participant is informed and offered rejoin in 100% of cases (verified by a reconnect test, including the negative path).
- **SC-006**: Each participant can see their own connection-quality indication and the host can see a per-participant quality indication, updating as conditions change (verified by a quality-indicator test).
- **SC-007**: A participant can switch their personal view between grid and active-speaker quickly, the active-speaker focus follows the speaker within a short conversational delay and does not flicker on transient noise, and a personal layout change affects only that viewer's screen in 100% of cases (verified by a layout/active-speaker test).
- **SC-008**: A host can set each of the five room modes and the intended arrangement/emphasis applies for the intended audience promptly; 100% of room-mode changes are recorded with actor, previous/new mode, timestamp, and correlation identifier; and 100% of non-host attempts to change the room mode are denied and recorded (verified by a room-mode and authorization test).
- **SC-009**: 100% of media-access requests by non-admitted persons are refused with no credential issued; 100% of admitted participants receive a short-lived role-scoped credential; observers can receive but cannot publish disruptive media in 100% of cases; and an expired credential cannot obtain unauthorized new media access (verified by an admission-gated, role-scoped access test, including negative cases).
- **SC-010**: 100% of trust-relevant room control actions (mode change, denied mode change, credential issuance, media-access refusal) appear in the audit trail with actor-or-system, target, action, before/after where applicable, timestamp, and correlation identifier — and none editable/deletable through the application — while routine self-mute/personal-layout actions are emitted only as telemetry, not audit (verified by an audit-coverage and append-only test).
- **SC-011**: Zero cross-organization exposure: no media session, credential, roster, or room-control state of one organization is visible or actionable by another across every connect, roster, mode, and record surface (verified by a tenant-isolation test suite).
- **SC-012**: The live roster reflects who is actually connected — a participant who drops ungracefully is reconciled to disconnected/absent within a bounded time and no phantom participants remain in 100% of cases (verified by a roster-reconciliation test).
- **SC-013**: When a per-meeting/plan participant limit is configured, 100% of media joins that would exceed it are refused with a clear capacity reason, and when none is configured joins proceed (verified by a capacity-seam test).
- **SC-014**: A participant with no camera (or with camera permission denied) can still join with audio in 100% of cases, and a device becoming unavailable mid-call never forces the participant out of the room — they can re-select a device and continue (verified by a device-availability test).

## Clarifications

All ambiguities from the feature's clarify focus list were resolved autonomously (overnight autonomous mode) using the product blueprint, the constitution (Articles I, II, III, IV, VI, VII, IX, X, XII, XIII, XIV, and the cross-cutting accessibility/i18n/default-deny requirements), and the project's standing decisions (general and feature-specific, including the LiveKit/MediaServerPort decision and the admission handoff from feature 003). Each resolution is recorded here with rationale.

### Session 2026-06-11

- **C1 — Media transport / SFU choice (the architecture decision flagged in the blueprint, blocking 005/007/008)**: The real-time media transport is a **self-hosted, in-region (AWS Mumbai) WebRTC media service (LiveKit)**, integrated behind a **media-server port/adapter**. VideoMeet's server is the **control plane** (rooms, admission-gated tokens, mode/roster state); the media service is the **media plane** that participants' devices connect to directly. *Rationale*: feature-specific standing decision ("SFU = LiveKit self-hosted in-region, integrated via an adapter behind a MediaServerPort; NestJS is the control plane minting short-lived role-scoped tokens after admission") and constitution Article IV (DPDP data residency — media stays in-region; a managed out-of-region provider was rejected for residency). The spec states only the observable behavior; the concrete service/SDK and deployment live in the plan. **No live media server is run tonight**: per the standing decision the port's default adapter computes credentials locally without connecting, and all tests mock at the port/SDK boundary, so the quality gates need no running SFU. (Recorded as a deferred/seamed integration for plan.md.)
- **C2 — Maximum participants per room per mode / plan tier**: The numeric participant **limits are owned by features 015 (plan tier) and 002 (per-meeting cap)**; this feature **enforces a configured limit at media join via a seam (plan-limits port)** and behaves **permissively when none is configured** (refuse with a clear capacity reason when exceeding a configured limit; otherwise proceed). Per-mode practical shaping (e.g., private mode is one-to-one) is part of mode behavior, not a separate numeric limit owned here. *Rationale*: build-order rule — plan limits are owned by the higher-numbered feature 015 and per-meeting caps by 002; this feature depends on a plan-limits/capacity port with a safe permissive default and records the seam (consistent with how feature 003 handled capacity, C8 there). Article V (workflow over bloat) without coupling to billing internals.
- **C3 — Target quality ladders and the exact low-bandwidth fallback policy (when audio-only kicks in)**: Stated **behaviorally and tech-agnostically**: each participant receives the **highest quality their connection (and the room mode) can sustain**; as bandwidth drops, **video quality steps down automatically** and the participant is **never disconnected solely for reduced bandwidth**; under **sustained low bandwidth that cannot support usable video**, the experience **falls back to audio-first** (audio prioritized, video suspended/minimized) and the participant is informed; when bandwidth recovers, the experience **steps back up** without a manual rejoin. The specific bitrate ladders and the exact threshold/duration that triggers audio-first are **tuning parameters chosen in the plan/implementation**, not spec-level behavior. *Rationale*: the headline NFR ("graceful degradation, not disconnection; reconnect within a target window") drives the behavior; Article-style success criteria stay measurable and technology-agnostic (the spec must not encode codec ladders). The fallback *policy direction* (audio-first under sustained constraint) is fixed here; the numeric ladder is an implementation detail.
- **C4 — TURN / relay strategy for restrictive networks; in-region relay for residency**: Restrictive-network traversal is handled by an **in-region relay** (so media stays within the DPDP residency boundary) as part of the media-service deployment; behaviorally, a participant on a restrictive network **still connects** (through the relay) rather than failing. *Rationale*: Article IV (residency — relay must be in-region; an out-of-region relay was rejected) and the standing decision (self-hosted in-region with in-region TURN). This is a deployment/plan concern; the spec asserts only the observable outcome (connectivity on restrictive networks) and that media does not leave the region. Recorded as a plan/deployment seam under the media-server adapter.
- **C5 — Who can change layout/mode (host only vs delegated) and per-participant overrides**: The **room mode** is **host-authoritative** — only the host (or a role the org/template explicitly permits, default-deny otherwise) may change it; it is a recorded control action. **Personal layout** (grid vs active-speaker) is a **per-viewer** choice that any participant may set for their **own** view only and is **not** a recorded control action. Concurrent room-mode changes resolve **last-write-wins** with all changes recorded; the room never lands in a contradictory mode. *Rationale*: feature-specific standing decision ("In-room control (layout/mode/mute/device state) via a NestJS WebSocket gateway … layout/mode change is an authorized, audited control action") and Articles I/VI (security by default, least privilege, default-deny) plus Article XIV (the control action is audited). Separating the host-level *room mode* from the per-viewer *personal layout* keeps the audited control surface small (only room-level changes are trust-relevant) while preserving each participant's freedom to arrange their own screen — which also satisfies the accessibility expectation that a viewer can choose a comfortable layout.
- **C6 — Admission gating and the handoff from feature 003**: Media access is granted **only after admission (feature 003) succeeds**. This feature **consumes the admission outcome** — the "admitted, may join media" precondition that feature 003 emits as a handoff (in 003 a `mediaHandoff` payload carrying `{ meetingId, occurrence, admittedAt }`) — and only then mints a **short-lived, role-scoped media credential**. A person who was never admitted, or whose access has expired, **cannot connect to media** (default-deny). *Rationale*: blueprint dependency (003 → 004) and the explicit orchestrator instruction to consume the AdmissionState/`mediaHandoff` handoff seam from 003; Articles I and VI (the waiting room is meaningless if media can be joined directly). The credential's role scope (host/participant publish+subscribe vs observer subscribe-only) is the mechanism that makes observation mode safe. Recorded as the inbound seam from 003.
- **C7 — Boundary with screen share (005), chat (006), breakouts (007), recording (008)**: This feature establishes the **single main room's audio/video, controls, and the real-time control channel**; **screen sharing (005), chat (006), breakouts (007), and recording (008)** are separate features that **build on** this room and are **out of scope** here. The real-time control channel (the WebSocket gateway pattern reused from 003) established here is the plane those features extend, but their behavior is theirs. When recording (008) lands, the **recording indicator** surfaces in this room via a seam (this feature broadcasts room control state but does not record). *Rationale*: the blueprint's explicit out-of-scope list for 004 and the strict build order (005–008 depend on 004); keeping the room's media/control foundation clean lets the dependent features attach without reshaping it.
- **C8 — Telemetry ownership (feature 018) and what is audit vs telemetry**: Per-session **connection-quality and reconnect telemetry** is **PII-free** and emitted through a **telemetry seam owned by feature 018** (analytics); it carries no media content. **Trust-relevant control actions** (room-mode change, denied out-of-role mode change, media-credential issuance, media-access refusal) are **audit events** (feature 009). **Routine high-frequency self-actions** (a participant muting themselves, a personal layout switch) are **telemetry/operational, not audit**. *Rationale*: build-order rule — analytics is the higher-numbered feature 018, consumed via a telemetry port stub here; Article XIV defines what must be audited (security/compliance-relevant state changes) — auditing every self-mute would bloat the tamper-evident log without trust value, whereas authorization decisions and credential issuance are exactly the trust-relevant events the log exists for. Article XIII keeps operational/quality signals separate from the audit trail.
- **C9 — Host force-mute / ejection and other host moderation**: Host **force-mute** of another participant and **ejection/removal** of a participant from the session are **deferred / out of scope** for this feature; in this feature a participant **controls their own microphone and camera** (self-control is absolute, FR-006). The host's in-room authority here is limited to the **room mode/layout** control. *Rationale*: scope discipline (the blueprint's 004 scope lists self-control of mic/camera, layout/mode, reconnect, and adaptive modes — not host moderation), Article V (workflow over bloat for the MVP room), and a privacy consideration (a participant must be able to trust their own mute state). Host moderation can attach later as its own audited control action without reshaping the self-control model; recorded here as an explicit deferral.

## Assumptions

- **Identity, roles, guests & isolation exist (feature 001)**: the six-role model, guest/anonymous identity attribution, and tenant isolation are provided by feature 001. This feature reuses the role model to scope media capabilities (e.g., observer = receive-only) and to gate who may change the room mode, the guest-identity model to attribute anonymous participants in the roster and records, and tenant scoping for every media/roster/control surface.
- **Meetings, join context & the join window exist (feature 002)**: the meeting (and occurrence), the participant's validated join context, the role established for them, and the join-window bounds are owned by feature 002. This feature consumes them; it does not create meetings or links and treats the join-window bounds as the outer limit for (re)joining and reconnect.
- **Admission precedes media (feature 003)**: the waiting room, admit/deny, room lock, and the "admitted, may join media" handoff are owned by feature 003. This feature consumes the admission outcome (the `mediaHandoff` precondition) and only then mints a media credential; it does not perform admission. A reconnect/rejoin after a dropped connection is subject to feature 003's re-admission rule (including the locked-room exception) and the join window.
- **Media transport is a self-hosted in-region service via an adapter (no live server tonight)**: per the standing decisions, the real-time media plane is LiveKit self-hosted in AWS Mumbai, integrated behind a media-server port/adapter; VideoMeet's server is the control plane. **No live media server is run in dev/tests tonight** — the default adapter computes credentials locally and never connects, and all tests mock at the port/SDK boundary, so the quality gates pass without a running SFU. The spec asserts only observable behavior (quality, reconnect, degradation, residency), not the service internals.
- **Audit backbone sequencing (feature 009)**: the tamper-evident, hash-chained audit log is feature 009. This feature defines which room control actions must be recorded and with what fields and emits them through a single recording interface from day one (the inherited audit port), so events captured before 009 lands migrate into the backbone without loss; once 009 lands, this feature flows through the real hash-chained store. Routine self-actions are telemetry, not audit.
- **Telemetry/analytics is feature 018**: connection-quality and reconnect telemetry are consumed by feature 018. This feature emits PII-free telemetry through a **telemetry port** (stubbed now, owned by 018) and contains no analytics aggregation, dashboards, or reporting.
- **Participant/plan limits are features 015/002**: numeric participant limits (per plan tier and per meeting) are owned by features 015/002. This feature enforces a configured limit at media join via a **plan-limits/capacity port** (stubbed permissive default) and behaves permissively when none is configured.
- **Recording is feature 008**: capturing, storing, indicating, and consenting to recording are owned by feature 008. This feature broadcasts room control state and, when 008 lands, surfaces the recording indicator via a seam; it does not record media here.
- **Consent and required pre-entry steps are features 011/012**: a template may require consent before a participant reaches media. This feature does not author or store consent; it establishes media for a participant who has cleared admission and any required step interposed by the owning feature.
- **Real-time control state is server-authoritative**: the room's control state (active mode, mute/camera roster) is propagated server-side and is authoritative; clients never own room-control truth (Articles X/XIII). The concrete transport (a server-side WebSocket gateway, reusing the feature-003 pattern) is chosen in the plan; the spec states only the real-time behavior.
- **Accessibility & i18n are acceptance criteria, not afterthoughts**: in-call controls (mute, camera, device pickers, layout/mode, quality indicator) are keyboard-accessible, do not rely on color alone (e.g., a muted/quality indicator has a non-color cue), and all participant-facing strings are internationalized (Hindi + regional), per the constitution's cross-cutting requirements; controls are designed captions-ready for a later captions feature.
- **Single deployment region / residency**: all media, relay, roster, and control data reside in-region per the DPDP residency baseline (Article IV); media does not traverse out-of-region infrastructure, and no cross-region replication is specified.
- **Verticals do not change the media model**: niche-aware UX (which mode a template defaults to, labels, prompts) is driven by templates and i18n; the underlying media-session / participant-state / mode / credential model is identical across verticals (legal/therapy/education/fitness). The default mode for a meeting is carried from the meeting/template (002/011); this feature honors it and lets the host change it.
- **Deferred sub-features**: host force-mute and host ejection/removal of participants, live captions/transcription, virtual backgrounds/video effects beyond noise suppression, and advanced mode presets (V2) are out of scope for this feature; each can attach later as its own (audited, where trust-relevant) control without reshaping the self-control, roster, or mode model.
