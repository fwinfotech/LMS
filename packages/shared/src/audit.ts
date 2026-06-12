/**
 * Audit recording port (FR-040, research R10).
 *
 * Feature 001 ships this interface plus a Postgres-backed implementation in
 * apps/api (append-only by convention). Feature 009 replaces the storage with
 * the hash-chained tamper-evident backbone WITHOUT changing this contract,
 * so no event emitted before 009 lands is lost or reshaped (recorded
 * Article XIV exception in specs/001-identity-orgs-access/plan.md).
 */

/** FR-040 — the full identity/access event-action catalog. */
export const IDENTITY_ACCESS_ACTIONS = [
  'account.created',
  'account.email_verified',
  'account.email_change_requested',
  'account.email_changed',
  'account.signin_succeeded',
  'account.signin_failed',
  'account.signed_out',
  'account.locked_out',
  'account.password_changed',
  'account.password_reset_requested',
  'account.password_reset_completed',
  'account.exported',
  'account.erased',
  // Additive catalog extension (recorded decision): FR-042 "correction of
  // profile data" must be audited with old/new values; the FR-040 enumeration
  // had no action for it.
  'account.profile_corrected',
  'terms.accepted',
  'session.revoked',
  'session.reuse_detected',
  'mfa.enrollment_started',
  'mfa.enrolled',
  'mfa.challenge_succeeded',
  'mfa.challenge_failed',
  'mfa.recovery_code_used',
  'mfa.recovery_codes_regenerated',
  'mfa.reset',
  'org.created',
  'org.settings_updated',
  'org.domain_added',
  'org.domain_removed',
  'membership.role_changed',
  'membership.revoked',
  'membership.left',
  'invitation.created',
  'invitation.superseded',
  'invitation.revoked',
  'invitation.expired',
  'invitation.accepted',
  'invitation.acceptance_refused',
  'invitation.rejected_domain',
  'guest.authorization_created',
  'guest.authorization_revoked',
  'guest.identified',
  'guest.rejoined',
  'guest.entry_refused',
  'guest.erased',
  'access.denied',
  'member.password_reset_forced',
] as const;

export type IdentityAccessAction = (typeof IDENTITY_ACCESS_ACTIONS)[number];

/**
 * FR-025 (feature 002) — the meeting/scheduling event-action catalog
 * (data-model.md "Audit event catalog"). Emitted through the same
 * {@link AuditPort} as identity events; the API recorder's runtime
 * allowlist must include these (see audit-recorder.service.ts).
 */
export const MEETING_ACTIONS = [
  'meeting.created',
  'meeting.updated',
  'meeting.rescheduled',
  'meeting.cancelled',
  'meeting.started',
  'meeting.ended',
  'occurrence.updated',
  'occurrence.rescheduled',
  'occurrence.skipped',
  'occurrence.cancelled',
  'series.updated',
  'series.cancelled',
  'joinlink.issued',
  'joinlink.revoked',
  'reminder.scheduled',
  'reminder.fired',
  'reminder.skipped',
  'delegation.granted',
  'delegation.revoked',
] as const;

export type MeetingAction = (typeof MEETING_ACTIONS)[number];

/**
 * FR-029 (feature 003) — the lobby/admission event-action catalog
 * (data-model.md "Audit event catalog"). Emitted through the same
 * {@link AuditPort}; the API recorder's runtime allowlist must include these
 * (see audit-recorder.service.ts — widened in T017b).
 */
export const LOBBY_ACTIONS = [
  'lobby.arrival_waiting',
  'lobby.admitted',
  'lobby.auto_admitted',
  'lobby.denied',
  'lobby.readmitted',
  'lobby.left',
  'lobby.room_locked',
  'lobby.room_unlocked',
  'lobby.policy_updated',
  'lobby.prescreen_granted',
  'lobby.prescreen_revoked',
  'lobby.prescreen_action',
  'lobby.host_override',
  'lobby.action_denied',
] as const;

export type LobbyAction = (typeof LOBBY_ACTIONS)[number];

/**
 * Feature 004 — audio/video session experience (research R10, data-model.md
 * "Control / Media Audit Event"). Only TRUST-RELEVANT control actions are
 * audited: credential issuance/refusal and the host-authoritative mode change /
 * denied mode change. Routine self-state (mute/camera/audio-first/layout/noise)
 * and token renewals are telemetry, NOT audit (C8). Emitted through the same
 * {@link AuditPort}; the API recorder's runtime allowlist must include these
 * (see audit-recorder.service.ts).
 */
export const MEDIA_ACTIONS = [
  'media.credential_issued',
  'media.access_refused',
  'media.mode_changed',
  'media.mode_change_denied',
] as const;

export type MediaAction = (typeof MEDIA_ACTIONS)[number];

/**
 * Feature 005 — screen sharing & visual collaboration (data-model.md
 * ScreenShareEventType, contracts/errors.md "Audit linkage"). Every TRUST-RELEVANT
 * share action is audited: start (with content type) / stop / takeover, the
 * request flow (request/grant/deny/cancel), host permission control
 * (grant/revoke/policy), the room spotlight change, and the three default-deny
 * denials (start / spotlight / permission). Routine per-viewer pin/unpin is
 * telemetry, NOT audit (FR-030, the 004 audit-vs-telemetry split). Emitted through
 * the same {@link AuditPort}; the API recorder's runtime allowlist must include
 * these (see audit-recorder.service.ts).
 */
export const SCREEN_SHARE_ACTIONS = [
  'screen_share.started',
  'screen_share.stopped',
  'screen_share.taken_over',
  'screen_share.requested',
  'screen_share.request_granted',
  'screen_share.request_denied',
  'screen_share.request_cancelled',
  'screen_share.permission_granted',
  'screen_share.permission_revoked',
  'screen_share.policy_changed',
  'screen_share.spotlight_changed',
  'screen_share.start_denied',
  'screen_share.spotlight_denied',
  'screen_share.permission_denied',
] as const;

export type ScreenShareAction = (typeof SCREEN_SHARE_ACTIONS)[number];

/**
 * Feature 006 — chat & message history (data-model.md ChatModerationEventType,
 * contracts/errors.md "Audit linkage"). Every TRUST-RELEVANT chat action is
 * audited: announcement (+ denied), private send (+ denied — scope + parties,
 * NEVER the body), policy change, pin/unpin, moderation deletion (+ denied),
 * scheduled retention deletion (SYSTEM), and the export SUCCESS. NOTE: an ordinary
 * ROOM message being posted is NOT an audit action — it is *history* (FR-027), so
 * there is no `chat.message` entry. NOTE: there is no `chat.export_denied` — a
 * refused export is recorded by the RBAC guard's standard `access.denied` event
 * (already in IDENTITY_ACCESS_ACTIONS), the feature-001/002 convention. Emitted
 * through the same {@link AuditPort}; the API recorder's runtime allowlist must
 * include these (see audit-recorder.service.ts).
 */
export const CHAT_ACTIONS = [
  'chat.announcement',
  'chat.announce_denied',
  'chat.private_message',
  'chat.private_denied',
  'chat.policy_changed',
  'chat.pinned',
  'chat.unpinned',
  'chat.message_deleted',
  'chat.delete_denied',
  'chat.retention_deleted',
  'chat.exported',
] as const;

export type ChatAction = (typeof CHAT_ACTIONS)[number];

/**
 * Feature 007 — breakout rooms & session segmentation (data-model.md
 * BreakoutEventType, contracts/errors.md "Audit linkage"). Every TRUST-RELEVANT
 * breakout action is audited: the lifecycle (opened/closed, room created), the
 * server-authoritative membership writes (assigned, moved source→target,
 * auto-assigned with placements, returned-all manual + timer), the
 * server-authoritative timer (set/extend/expire), the VISIBLE observer join/leave,
 * and every DENIED control attempt (default-deny, FR-004).
 *
 * SYSTEM/denial semantics (made explicit for the recorder + the audit-coverage
 * suite): a timer-driven auto-return emits `breakout.timer_expired` +
 * `breakout.returned_all` + `breakout.closed` with `actorType=SYSTEM` — the actor
 * is the server, not a participant (FR-021/FR-023); and every denied control emits
 * `breakout.action_denied` (default-deny, FR-004). NOTE: a breakout `GET …/me`
 * self-read is NOT an audit action (a self-read is not trust-relevant — the 004/006
 * convention), so there is deliberately NO `breakout.read` entry. Records
 * membership/actions, NEVER breakout content (FR-018). Emitted through the same
 * {@link AuditPort}; the API recorder's runtime allowlist must include these (see
 * audit-recorder.service.ts).
 */
export const BREAKOUT_ACTIONS = [
  'breakout.opened',
  'breakout.closed',
  'breakout.room_created',
  'breakout.assigned',
  'breakout.moved',
  'breakout.returned_all',
  'breakout.auto_assigned',
  'breakout.timer_set',
  'breakout.timer_extended',
  'breakout.timer_expired',
  'breakout.observer_joined',
  'breakout.observer_left',
  'breakout.action_denied',
] as const;

export type BreakoutAction = (typeof BREAKOUT_ACTIONS)[number];

export type AuditActorKind = 'ACCOUNT' | 'GUEST' | 'SYSTEM';

/**
 * One audit event. Payload rule (FR-043): `oldValue`/`newValue` never contain
 * credentials, secrets, tokens, or session identifiers — enforced by the
 * typed event constructors in the API's AuditModule.
 */
export interface AuditEventInput {
  /**
   * Org scope. Omit/undefined = resolve from the actor's/target's ACTIVE
   * membership at record time; null = explicitly account-level (no org).
   */
  organizationId?: string | null;
  actorType: AuditActorKind;
  actorAccountId?: string | null;
  actorGuestId?: string | null;
  action:
    | IdentityAccessAction
    | MeetingAction
    | LobbyAction
    | MediaAction
    | ScreenShareAction
    | ChatAction
    | BreakoutAction;
  targetType?: string | null;
  targetId?: string | null;
  oldValue?: Readonly<Record<string, unknown>> | null;
  newValue?: Readonly<Record<string, unknown>> | null;
  correlationId: string;
}

/** The recording interface every feature emits through (Article XIV). */
export interface AuditPort {
  record(event: AuditEventInput): Promise<void>;
}
