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

/**
 * Feature 008 — recording & playback (data-model.md RecordingLifecycleEventType +
 * RecordingAccessEventType, contracts/errors.md "Audit linkage"). Every
 * TRUST-RELEVANT recording action is audited: the lifecycle (started/stopped/
 * finalized/failed), the consent-gate decision, the default-deny denials
 * (start/stop/access), the FULL access trail (issuance + each use view|download —
 * access ALWAYS has evidentiary value, unlike the 004–007 per-viewer telemetry,
 * so there is NO telemetry analogue), the tamper-evidence (integrity verified/
 * mismatch — the contentHash rides recording.finalized), and the
 * server-authoritative retention/legal-hold custody (retention_deleted,
 * legal_hold_applied/suppressed/lifted — actorType=SYSTEM for the scheduled sweep).
 *
 * SYSTEM/denial semantics (made explicit for the recorder + the audit-coverage
 * suite): recording.retention_deleted / legal_hold_suppressed are SYSTEM → recording
 * (the server, not a participant); recording.start_denied / stop_denied /
 * access_denied are default-deny denials (FR-001/FR-011/FR-023). NOTE: a
 * recording-state self-read (GET …/recording) is NOT an audit action (a self-read
 * of the not-secret indicator is not trust-relevant — the 004/006/007 convention),
 * and the admin library/access-log READS are NOT audited (reads are not audited
 * here; issuance/use/denial are) — so there is deliberately NO `recording.read`
 * entry. Records facts/ids/capability/stopReason/contentHash/policy label only —
 * NEVER media content and NEVER a signed-URL/storage credential (FR-018/FR-026).
 * Emitted through the same {@link AuditPort}; the API recorder's runtime allowlist
 * must include these (see audit-recorder.service.ts).
 */
export const RECORDING_ACTIONS = [
  'recording.started',
  'recording.stopped',
  'recording.finalized',
  'recording.failed',
  'recording.consent_decision',
  'recording.start_denied',
  'recording.stop_denied',
  'recording.access_url_issued',
  'recording.viewed',
  'recording.downloaded',
  'recording.access_denied',
  'recording.integrity_verified',
  'recording.integrity_mismatch',
  'recording.retention_deleted',
  'recording.legal_hold_applied',
  'recording.legal_hold_suppressed',
  'recording.legal_hold_lifted',
] as const;

export type RecordingAction = (typeof RECORDING_ACTIONS)[number];

/**
 * Feature 010 — the file & document-workflow audit actions (data-model.md
 * FileAccessEventType / contracts/README.md "Audit linkage"). Mirrors the
 * RECORDING_ACTIONS block: the typed constructors (api/src/audit/file-events.ts)
 * structurally EXCLUDE tokens/secrets, store NO file content, and NO signed-URL /
 * storage credential (only ids, capability, versionSequence, reason,
 * deletionReason — FR-027). Every file.* event flows through the UNCHANGED
 * AuditRecorder (the live 009 hash-chained store) and is hash-chained there.
 *
 * SYSTEM/denial/access-always-audited semantics: file.expired / file.deleted are
 * SYSTEM → file (the server-authoritative sweep, FR-020); file.quarantined is the
 * scan-FAILED quarantine (SYSTEM/uploader, FR-008); file.access_denied is the
 * default-deny denial (FR-014); file.viewed / file.downloaded are access events
 * (access ALWAYS has evidentiary value — a preview is audited like a download,
 * FR-015/FR-024). NOTE: a LIST of permitted files and the admin library/access-log
 * READS are NOT audit actions (a self-listing / a read is not trust-relevant — the
 * 004/006/008 convention), so there is deliberately NO `file.read`/`file.listed`
 * entry. The API recorder's runtime allowlist must include these (see
 * audit-recorder.service.ts).
 */
export const FILE_ACTIONS = [
  'file.uploaded',
  'file.version_added',
  'file.viewed',
  'file.downloaded',
  'file.access_granted',
  'file.access_revoked',
  'file.quarantined',
  'file.expired',
  'file.deleted',
  'file.access_denied',
  'file.integrity_mismatch',
  'file.upload_rejected',
] as const;

export type FileAction = (typeof FILE_ACTIONS)[number];

/**
 * Feature 009 — the audit backbone's OWN system-emitted actions. The
 * chain-verification routine records its outcome through the same
 * {@link AuditPort} (the one place the SYSTEM writes as a side effect of a
 * read): `audit.verification_ran` whenever a chain is verified, and
 * `audit.chain_break_detected` when a tamper is found (FR-011, US1-AS6). These
 * are defined HERE (the single place) so the API recorder's runtime allowlist
 * picks them up and the recorded finding itself passes the taxonomy check.
 */
export const AUDIT_SYSTEM_ACTIONS = [
  'audit.verification_ran',
  'audit.chain_break_detected',
] as const;

export type AuditSystemAction = (typeof AUDIT_SYSTEM_ACTIONS)[number];

/**
 * Feature 011 — niche workflow templates (data-model.md §5). Mirrors the
 * RECORDING_ACTIONS / FILE_ACTIONS blocks: the typed constructors
 * (api/src/audit/template-events.ts) carry FACTS/ids/labels only — NEVER a config
 * body or private content. Every template.* event flows through the UNCHANGED
 * AuditRecorder (the live 009 hash-chained store) and is hash-chained there.
 *
 * SYSTEM/denial/selection-always-audited semantics: template.selected is always
 * audited on a from-template create (who created which meeting from which template,
 * FR-008); template.required_step_satisfied is written ONCE on the PENDING→SATISFIED
 * transition (idempotent, FR-018); template.required_step_blocked records a refused
 * gated action / forced-skip (no silent skip, FR-016). NOTE: there is deliberately
 * NO `template.read`/`template.listed` (a catalog list / a required-step self-read is
 * not trust-relevant — the 004/006/008/010 convention), and NO `template.*_denied` (a
 * non-Admin manage attempt is the standard `access.denied`, the 001/002 convention).
 * The API recorder's runtime allowlist must include these (see audit-recorder.service.ts).
 */
export const TEMPLATE_ACTIONS = [
  'template.created',
  'template.cloned',
  'template.updated',
  'template.archived',
  'template.selected',
  'template.required_step_satisfied',
  'template.required_step_blocked',
] as const;

export type TemplateAction = (typeof TEMPLATE_ACTIONS)[number];

/**
 * Feature 012 — consent, notices & acknowledgments (data-model.md §7). Mirrors the
 * TEMPLATE_ACTIONS / FILE_ACTIONS blocks: the typed constructors
 * (api/src/audit/consent-events.ts) carry FACTS/ids/labels only — NEVER the private
 * notice body beyond its identity/version (FR-009/SC-010). Every consent.* event flows
 * through the UNCHANGED AuditRecorder (the live 009 hash-chained store).
 *
 * Decision / lifecycle / default-deny / data-principal-right semantics:
 * consent.accepted/declined/withdrawn record one decision (subject + exact policy+version
 * + actor, the latest governs, FR-008); consent.policy_published / version_published
 * (supersession) / policy_retired record the policy lifecycle; consent.join_denied is the
 * default-deny at the join gate (FR-010/FR-021); consent.erasure_requested records a
 * data-principal erasure request routed to the retention/erasure seam (FR-017). The API
 * recorder's runtime allowlist must include these (see audit-recorder.service.ts).
 */
export const CONSENT_ACTIONS = [
  'consent.policy_published',
  'consent.version_published',
  'consent.policy_retired',
  'consent.accepted',
  'consent.declined',
  'consent.withdrawn',
  'consent.join_denied',
  'consent.erasure_requested',
  // Feature 023 — verifiable parental consent + age-gating (DPDP s.9). PII-FREE facts only
  // (ageBand / isMinor / status / method / version — NEVER DOB, name, or acknowledgment text).
  // consent.minor_flagged = an org's age declaration; consent.guardian_verification_started = a
  // ceremony start (PENDING); consent.guardian_verified = the PENDING → VERIFIED verification;
  // consent.minor_consent_blocked = a declared minor blocked at join for want of a verified
  // guardian. KNOWN_ACTIONS spreads CONSENT_ACTIONS so these auto-register (no recorder edit).
  'consent.minor_flagged',
  'consent.guardian_verification_started',
  'consent.guardian_verified',
  'consent.minor_consent_blocked',
] as const;

export type ConsentAction = (typeof CONSENT_ACTIONS)[number];

/**
 * Feature 013 — attendance & participation tracking (data-model.md / spec FR-029,
 * FR-031). Mirrors the CONSENT_ACTIONS / TEMPLATE_ACTIONS blocks: the typed
 * constructors (api/src/audit/attendance-events.ts) carry FACTS/ids/labels/counts
 * only — NEVER a raw verify token, secret, or content (FR-031/SC-012). Every
 * attendance.* event flows through the UNCHANGED AuditRecorder (the live 009
 * hash-chained store) and is hash-chained there.
 *
 * Trust-relevant / default-deny semantics: attendance.finalized records the
 * server-authoritative finalize (counts in newValue, target MediaSession → 009
 * timeline); attendance.overridden records a host's verdict override (old/new
 * verdict, attributed); attendance.certificate_issued / certificate_revoked record
 * the certificate lifecycle (ids/criteria only, NEVER the token); attendance.exported
 * records evidence production (scope/format/rowCount); attendance.action_denied is the
 * own-scope/state default-deny denial (a non-permitted RBAC attempt remains the
 * standard access.denied, the 001/002 convention). The API recorder's runtime
 * allowlist must include these (see audit-recorder.service.ts).
 */
export const ATTENDANCE_ACTIONS = [
  'attendance.finalized',
  'attendance.overridden',
  'attendance.certificate_issued',
  'attendance.certificate_revoked',
  'attendance.exported',
  'attendance.action_denied',
] as const;

export type AttendanceAction = (typeof ATTENDANCE_ACTIONS)[number];

/**
 * Feature 014 — admin console (data-model.md §7). The four owned config-write
 * actions: an org-defaults change, a per-data-class retention-value change, and the
 * place/lift of a legal hold. Mirrors the TEMPLATE_ACTIONS / CONSENT_ACTIONS blocks:
 * the typed constructors (api/src/admin/admin-events.ts) carry FACTS / ids /
 * before-after (changed fields only) — NEVER a config body's secrets (FR-028). Every
 * admin.* event flows through the UNCHANGED AuditRecorder (the live 009 hash-chained
 * store) in the SAME transaction as the config write — no parallel store, no unaudited
 * path. The API recorder's runtime allowlist must include these (see
 * audit-recorder.service.ts) or the in-tx audit write throws "Unknown audit action".
 */
export const ADMIN_ACTIONS = [
  'admin.org_defaults.updated',
  'admin.retention.updated',
  'admin.legal_hold.placed',
  'admin.legal_hold.lifted',
] as const;

export type AdminAction = (typeof ADMIN_ACTIONS)[number];

/**
 * Feature 015 — billing & subscriptions (data-model.md §8 / plan §Project Structure).
 * Mirrors the ADMIN_ACTIONS / TEMPLATE_ACTIONS blocks: the typed constructors
 * (api/src/billing/billing-events.ts) carry FACTS / ids / before-after (changed
 * fields only) — NEVER a card number, payment-method token, or processor secret
 * (FR-018/SC-007). Every billing.* / subscription.* / seat.* / addon.* / payment.* /
 * period.* event flows through the UNCHANGED AuditRecorder (the live 009 hash-chained
 * store) in the SAME transaction as the commercial write — no parallel store, no
 * unaudited path (FR-027/SC-010).
 *
 * Server-driven transitions (the BillingTrialSweeper convert/lapse/rollover/expire, and
 * webhook-applied effects) record a "system" actor (actorType: 'SYSTEM'). The API
 * recorder's runtime allow-list must include these (see audit-recorder.service.ts) or
 * the in-tx audit write (and therefore the commercial write it guards) throws "Unknown
 * audit action".
 */
export const BILLING_ACTIONS = [
  'subscription.plan_changed',
  'subscription.trial_converted',
  'subscription.trial_lapsed',
  'period.rolled_over',
  'seat.count_changed',
  'seat.grant_placed',
  'seat.grant_expired',
  'addon.enabled',
  'addon.disabled',
  'payment.event_applied',
  'payment.event_rejected',
  // Feature 024 — GST-compliant invoicing (additive). invoice.issued = the single write-seam
  // issuance (gap-free number + CGST/SGST/IGST split, system-driven); creditnote.issued = a
  // credit note against an immutable invoice; invoice.einvoice_generated = an IRN generation;
  // billing.gst_profile_set = a per-org GST profile change. PII-free facts only (numbers, state
  // codes, minor totals — never a card number). KNOWN_ACTIONS spreads BILLING_ACTIONS so these
  // auto-register in the recorder (no recorder edit).
  'invoice.issued',
  'creditnote.issued',
  'invoice.einvoice_generated',
  'billing.gst_profile_set',
  // Feature 040 — monetization depth (multi-currency + usage metering + COGS + dunning +
  // coupons; additive). metering.usage_recorded = an APPEND-ONLY MeteredUsage fact written by the
  // server-authoritative meter sweep (SYSTEM, PII-free: meter + period + quantity + sourceRef);
  // cogs.refreshed = a COGS read-model refresh run summary (SYSTEM, content-free counts);
  // dunning.opened = a PAYMENT_FAILED opened a retry schedule (SYSTEM); dunning.attempt_advanced =
  // a sweeper retry attempt (SYSTEM, exactly-once); dunning.exhausted = the schedule lapsed the
  // subscription (SYSTEM); dunning.recovered = a PAYMENT_SUCCEEDED closed it (SYSTEM);
  // coupon.redeemed = an org redeemed a coupon (ACCOUNT, idempotent per org). PII-free + card-data-
  // free facts only (codes, counts, minor amounts — never a card number). KNOWN_ACTIONS spreads
  // BILLING_ACTIONS so these auto-register in the recorder (no recorder edit).
  'metering.usage_recorded',
  'cogs.refreshed',
  'dunning.opened',
  'dunning.attempt_advanced',
  'dunning.exhausted',
  'dunning.recovered',
  'coupon.redeemed',
] as const;

export type BillingAction = (typeof BILLING_ACTIONS)[number];

/**
 * Feature 016 — notifications & reminders (data-model.md §6). This feature OWNS
 * notification DELIVERY. Mirrors the BILLING_ACTIONS / ADMIN_ACTIONS blocks: the
 * typed constructors (api/src/notifications/notification-events.ts) carry
 * ids/kind/reason/before-after ONLY — NEVER the recipient address or the rendered
 * body (PII-minimized, the file/recording-events precedent). Every notification.*
 * event flows through the UNCHANGED AuditRecorder (the live 009 hash-chained store).
 *
 * Notable (audited) = cancellation/reschedule notices, billing dunning,
 * certificate-ready, recording-started, and all suppressions/invalidations/bounces +
 * template/lead-time config writes. NOT audited individually = each ordinary reminder
 * send (delivery-log evidence, the chat-history-vs-audit convention) and the
 * `reminder.fired` transition (already 002's sweeper, exactly-once, adapter-independent).
 * The API recorder's runtime allowlist must include these (see audit-recorder.service.ts)
 * or an in-tx notification.* write throws "Unknown audit action".
 */
export const NOTIFICATION_ACTIONS = [
  'notification.sent',
  'notification.suppressed',
  'notification.invalidated',
  'notification.bounced',
  'notification.template_updated',
  'notification.lead_time_updated',
  // Feature 025 — multichannel notifications (SMS + WhatsApp). The two trust-relevant
  // contact opt-in/out state changes (DPDP — consent captured + withdrawable, FR-006). The
  // typed constructors (notification-events.ts) carry channel(s) + a PII-minimized contactRef
  // ONLY — NEVER the phone number (the file/recording-events precedent). KNOWN_ACTIONS spreads
  // NOTIFICATION_ACTIONS so these auto-register in the recorder (no recorder edit). NOTE: a
  // channel-policy config write is recorded as a follow-up (F-policy-audit) — not audited tonight.
  'notification.contact_opted_in',
  'notification.contact_opted_out',
] as const;

export type NotificationAction = (typeof NOTIFICATION_ACTIONS)[number];

/**
 * Feature 018 — analytics & reporting (data-model.md §6). This feature is a read-only
 * consumer; the ONLY trust-relevant mutation is an export. Mirrors the ATTENDANCE_ACTIONS
 * audited-export block: the typed constructors (api/src/analytics/analytics-events.ts) carry
 * FACTS only — reportKind / scope / range / format / rowCount — NEVER content and NEVER a
 * suppressed value (FR-016/SC-008). `analytics.exported` records every export (no unaudited
 * path); `analytics.action_denied` records an own-scope / billing-gated / cross-scope default-
 * deny denial (a non-permitted RBAC attempt remains the standard access.denied, the 001/002
 * convention). Every analytics.* event flows through the UNCHANGED AuditRecorder (the live 009
 * hash-chained store). The API recorder's runtime allowlist must include these (see
 * audit-recorder.service.ts) or an in-tx analytics.* write throws "Unknown audit action".
 */
export const ANALYTICS_ACTIONS = [
  'analytics.exported',
  'analytics.action_denied',
] as const;

export type AnalyticsAction = (typeof ANALYTICS_ACTIONS)[number];

/**
 * Feature 017 — branding & white-labeling (data-model.md / research R15). The owned
 * branding config-write actions. Mirrors the ADMIN_ACTIONS / NOTIFICATION_ACTIONS
 * blocks: the typed constructors (api/src/branding/branding-events.ts) carry FACTS /
 * ids / before-after (changed fields only) — NEVER a config body's secrets (FR-018).
 * Every branding.* event flows through the UNCHANGED AuditRecorder (the live 009
 * hash-chained store) in the SAME transaction as the config write — no parallel store,
 * no unaudited path. The API recorder's runtime allow-list must include these (see
 * audit-recorder.service.ts) or the in-tx audit write (and the config write it guards)
 * throws "Unknown audit action".
 */
export const BRANDING_ACTIONS = [
  'branding.settings.updated',
  'branding.logo.uploaded',
  'branding.starter_theme.adopted',
  'branding.white_label.toggled',
  'branding.palette.clamped',
] as const;

export type BrandingAction = (typeof BRANDING_ACTIONS)[number];

/**
 * Feature 019 — integrations (calendar sync, webhooks, public API). Mirrors the
 * BILLING_ACTIONS / NOTIFICATION_ACTIONS / ADMIN_ACTIONS blocks: the typed
 * constructors (api/src/integrations/integration-events.ts) carry FACTS / ids /
 * references / before-after (changed fields only) — NEVER a credential secret,
 * signing secret, or token (FR-010/FR-027). Every integration.* event flows
 * through the UNCHANGED AuditRecorder (the live 009 hash-chained store) in the
 * SAME transaction as the state change — no parallel store, no unaudited path
 * (FR-024). The API recorder's runtime allow-list must include these (see
 * audit-recorder.service.ts) or an in-tx integration.* write throws "Unknown
 * audit action".
 *
 * Owned-action set: the credential lifecycle (issued/scope_set/rotated/revoked)
 * + a public-API access denial; the webhook subscription lifecycle (created/
 * updated/deleted) + each delivery outcome (succeeded/failed/replayed); the
 * calendar lifecycle (connected/disconnected/reconciled); and an inbound
 * rejection. SYSTEM actor = the dispatch sweeper's delivery outcomes + an
 * inbound rejection on the @Public boundary; ACCOUNT/MACHINE = owner/admin or
 * machine-credential-driven writes.
 */
export const INTEGRATION_ACTIONS = [
  'integration.credential_issued',
  'integration.credential_scope_set',
  'integration.credential_rotated',
  'integration.credential_revoked',
  'integration.access_denied',
  'integration.webhook_subscription_created',
  'integration.webhook_subscription_updated',
  'integration.webhook_subscription_deleted',
  'integration.webhook_delivery_succeeded',
  'integration.webhook_delivery_failed',
  'integration.webhook_delivery_replayed',
  'integration.calendar_connected',
  'integration.calendar_disconnected',
  'integration.calendar_reconciled',
  'integration.inbound_rejected',
] as const;

export type IntegrationAction = (typeof INTEGRATION_ACTIONS)[number];

/**
 * Feature 021 — data-principal rights portal (DPDP s.13/s.14 rights lifecycle).
 * Mirrors the CONSENT_ACTIONS block: the typed constructors
 * (api/src/audit/rights-request-events.ts) carry FACTS / ids / subjectKey / status /
 * method / rejectionReason ONLY — NEVER a data principal's name, email, or contact
 * detail (PII-minimized, the consent-events precedent). Every rights_request.* event
 * flows through the UNCHANGED AuditRecorder (the live 009 hash-chained store).
 *
 * Lifecycle / SYSTEM semantics: rights_request.received records intake;
 * identity_verified records the verification flip; fulfilled / rejected record the
 * two terminal outcomes (an ERASURE fulfilment additionally drives the 020 erasure
 * orchestrator, keyed by the rights-request id → idempotent); rights_request.overdue is
 * the server-authoritative overdue flag set exactly-once by the sweep (actorType=SYSTEM).
 * The API recorder's runtime allow-list must include these (see audit-recorder.service.ts)
 * or a rights_request.* write throws "Unknown audit action".
 */
export const RIGHTS_REQUEST_ACTIONS = [
  'rights_request.received',
  'rights_request.identity_verified',
  'rights_request.fulfilled',
  'rights_request.rejected',
  'rights_request.overdue',
] as const;

export type RightsRequestAction = (typeof RIGHTS_REQUEST_ACTIONS)[number];

/**
 * Feature 022 — personal-data breach notification (DPDP s.8(6)). Mirrors the
 * RIGHTS_REQUEST_ACTIONS block: the typed constructors
 * (api/src/audit/breach-events.ts) carry FACTS / ids / reference / status / counts /
 * data-class labels ONLY — NEVER the breach description body, a recipient address, or
 * an affected-principal identity list (PII-minimized, the rights/consent precedent).
 * Every breach.* event flows through the UNCHANGED AuditRecorder (the live 009
 * hash-chained store).
 *
 * Lifecycle semantics: breach.incident_opened records intake (OPEN); breach.assessed
 * records the cohort-derivation flip (OPEN→ASSESSED, counts only); breach.board_notified
 * + breach.principals_notified record the s.8(6) dispatch (ASSESSED→NOTIFIED, counts only);
 * breach.incident_closed records the terminal close. The API recorder's runtime allow-list
 * must include these (see audit-recorder.service.ts) or a breach.* write throws "Unknown
 * audit action".
 */
export const BREACH_ACTIONS = [
  'breach.incident_opened',
  'breach.assessed',
  'breach.board_notified',
  'breach.principals_notified',
  'breach.incident_closed',
] as const;

export type BreachAction = (typeof BREACH_ACTIONS)[number];

/**
 * Feature 026 — versioned legal agreements + Trust Center. Mirrors the
 * CONSENT_ACTIONS block: the typed constructors
 * (api/src/audit/legal-agreement-events.ts) carry FACTS / ids / key / type /
 * version ONLY — NEVER the signatory's name/title or the agreement body
 * (PII-free, the consent-events precedent). Every legal.* event flows through
 * the UNCHANGED AuditRecorder (the live 009 hash-chained store).
 *
 * Lifecycle / acceptance semantics: legal.agreement_published records a new
 * logical agreement (+ its v1); legal.version_published records each new
 * immutable version (supersession); legal.agreement_retired records the retire;
 * legal.accepted records the org's append-only, version-pinned acceptance of an
 * exact version (the procurement gate, SC-006). The API recorder's runtime
 * allow-list must include these (see audit-recorder.service.ts) or a legal.*
 * write throws "Unknown audit action".
 */
export const LEGAL_AGREEMENT_ACTIONS = [
  'legal.agreement_published',
  'legal.version_published',
  'legal.agreement_retired',
  'legal.accepted',
] as const;

export type LegalAgreementAction = (typeof LEGAL_AGREEMENT_ACTIONS)[number];

/**
 * Feature 027 — in-meeting moderation controls (spec FR-001..FR-007). Mirrors the
 * SCREEN_SHARE_ACTIONS block: the typed constructors
 * (api/src/audit/moderation-events.ts) carry FACTS / ids / category / reason /
 * before-after state ONLY — NEVER the free-text abuse `note` and NEVER message
 * content (FR-006). The free-text note is the only PII field on AbuseReport and is
 * omitted STRUCTURALLY by the builders (the FORBIDDEN_KEY scrub does not catch a
 * 'note' key, so it must never be passed in). Every moderation.* event flows
 * through the UNCHANGED AuditRecorder (the live 009 hash-chained store).
 *
 * Owned-action set (12): the force-mute/unmute/eject host actions
 * (force_muted/unmuted/ejected); the hand-raise queue
 * (hand_raised/hand_acknowledged/hand_dismissed/hand_lowered); the abuse-report
 * lifecycle (abuse_reported filed by a participant + the staff review transitions
 * abuse_review_started/abuse_resolved/abuse_dismissed); and the default-deny
 * denial (action_denied — a non-host/non-assistant moderate attempt, FR-001). The
 * API recorder's runtime allowlist must include these (see audit-recorder.service.ts)
 * or a moderation.* write throws "Unknown audit action".
 */
export const MODERATION_ACTIONS = [
  'moderation.force_muted',
  'moderation.unmuted',
  'moderation.ejected',
  'moderation.hand_raised',
  'moderation.hand_acknowledged',
  'moderation.hand_dismissed',
  'moderation.hand_lowered',
  'moderation.abuse_reported',
  'moderation.abuse_review_started',
  'moderation.abuse_resolved',
  'moderation.abuse_dismissed',
  'moderation.action_denied',
] as const;

export type ModerationAction = (typeof MODERATION_ACTIONS)[number];

/**
 * Feature 028 — meeting access hardening (spec FR-001..FR-009). Mirrors the
 * MODERATION_ACTIONS block: the typed constructors
 * (api/src/audit/meeting-access-events.ts) carry FACTS / ids / before-after state
 * ONLY — NEVER a passcode, a raw join token, or a re-proof secret (FR-007/SC — the
 * payload rule, the file/recording-events precedent). Every meeting_access.* event
 * flows through the UNCHANGED AuditRecorder (the live 009 hash-chained store).
 *
 * Owned-action set (14): the per-meeting PASSCODE lifecycle + its default-deny
 * refusal (passcode_set / passcode_rotated / passcode_revoked / passcode_refused);
 * the per-invitee LINK BINDING (binding_created — a bound link issued;
 * binding_consumed — the first-redeemer compare-and-set; binding_violation — a 2nd
 * distinct identity refused); the guest reconnect RE-PROOF
 * (reproof_required / reproof_succeeded / reproof_refused); and the CO-HOST /
 * host-transfer authority (host_grant_promoted = CO_HOST; host_grant_transferred =
 * PRIMARY_TRANSFER supersedes the prior host; host_grant_denied = a non-host
 * default-deny attempt; host_grant_conflict = re-transferring an already-superseded
 * grant → 409). The API recorder's runtime allowlist must include these (see
 * audit-recorder.service.ts) or a meeting_access.* write throws "Unknown audit action".
 */
export const MEETING_ACCESS_ACTIONS = [
  'meeting_access.passcode_set',
  'meeting_access.passcode_rotated',
  'meeting_access.passcode_revoked',
  'meeting_access.passcode_refused',
  'meeting_access.binding_created',
  'meeting_access.binding_consumed',
  'meeting_access.binding_violation',
  'meeting_access.reproof_required',
  'meeting_access.reproof_succeeded',
  'meeting_access.reproof_refused',
  'meeting_access.host_grant_promoted',
  'meeting_access.host_grant_transferred',
  'meeting_access.host_grant_denied',
  'meeting_access.host_grant_conflict',
] as const;

export type MeetingAccessAction = (typeof MEETING_ACCESS_ACTIONS)[number];

/**
 * Feature 029 — verified party/witness identity (spec FR-001..FR-008). Mirrors the
 * CONSENT_ACTIONS / MEETING_ACCESS_ACTIONS blocks: the typed constructors
 * (api/src/verified-identity/identity-verification-events.ts) carry FACTS / ids /
 * subjectKey / status / method label ONLY — NEVER a document image/number, a name, or
 * any identity-document PII (FR-005/SC — the consent/file-events PII-free precedent).
 * Every identity_verification.* event flows through the UNCHANGED AuditRecorder (the
 * live 009 hash-chained store).
 *
 * Owned-action set (4): identity_verification.started (a proofing ceremony was started,
 * PENDING); identity_verification.verified (the PENDING → VERIFIED transition that unblocks
 * admission + the required step); identity_verification.rejected (the PENDING → REJECTED
 * proofing failure — stays blocked); identity_verification.join_denied (the media NO-ADMIT
 * gate refused a subject without a standing VERIFIED record, FR-001/FR-007). The API
 * recorder's runtime allowlist must include these (see audit-recorder.service.ts) or an
 * identity_verification.* write throws "Unknown audit action".
 */
export const IDENTITY_VERIFICATION_ACTIONS = [
  'identity_verification.started',
  'identity_verification.verified',
  'identity_verification.rejected',
  'identity_verification.join_denied',
] as const;

export type IdentityVerificationAction =
  (typeof IDENTITY_VERIFICATION_ACTIONS)[number];

/**
 * Feature 030 — tele-law privilege & evidence (spec FR-001..FR-008). Mirrors the
 * RECORDING_ACTIONS / IDENTITY_VERIFICATION_ACTIONS blocks: the typed constructors
 * (api/src/audit/privilege-events.ts) carry FACTS / ids / status / a PII-free reason
 * code ONLY — NEVER the privilege label free text (an i18n key at most), the recording
 * content, or a party's name (FR-007/SC — the consent/file/recording PII-free
 * precedent). Every privilege.* event flows through the UNCHANGED AuditRecorder (the
 * live 009 hash-chained store).
 *
 * Owned-action set (8): the host privilege-marking lifecycle on a live MediaSession
 * (privilege.marked = mark-start opens an interval; privilege.mark_closed = mark-stop;
 * privilege.mark_denied = a non-host mark refused server-side, default-deny, FR-001);
 * the server-authoritative resolve-on-end (privilege.resolved_on_end = an OPEN interval
 * closed when the session ended, FR-006); the byte-level redaction port outcome
 * (privilege.redaction_failed = the deferred redaction port reported a failure — never a
 * silent success, FR-004; the APPLIED outcome rides the interval-event ledger, not a
 * distinct audit action); and the sealed/in-camera lifecycle + its default-deny gate
 * (privilege.sealed / privilege.unsealed = the host seal/unseal, FR-005;
 * privilege.seal_access_denied = a non-host non-admin sealed-session manifest/state read
 * refused, default-deny, FR-005). The API recorder's runtime allowlist must include these
 * (see audit-recorder.service.ts) or a privilege.* write throws "Unknown audit action".
 */
export const PRIVILEGE_ACTIONS = [
  'privilege.marked',
  'privilege.mark_closed',
  'privilege.mark_denied',
  'privilege.resolved_on_end',
  'privilege.redaction_failed',
  'privilege.sealed',
  'privilege.unsealed',
  'privilege.seal_access_denied',
] as const;

export type PrivilegeAction = (typeof PRIVILEGE_ACTIONS)[number];

/**
 * Feature 031 — tele-therapy crisis safety (patient location + emergency contact + crisis
 * escalation). Mirrors the CONSENT_ACTIONS / PRIVILEGE_ACTIONS blocks: the typed constructors
 * (api/src/audit/crisis-events.ts) carry FACTS / ids / subjectKey / kind / severity ONLY —
 * NEVER the physical-location text, the emergency-contact phone/name, or the responder note
 * (the FORBIDDEN_KEY scrub does NOT catch `physicalLocationText` / `note`, so the typed builder
 * must OMIT them, FR-007/SC). Every crisis.* event flows through the UNCHANGED AuditRecorder
 * (the live 009 hash-chained store). The API recorder's runtime allowlist must include these
 * (KNOWN_ACTIONS spreads CRISIS_ACTIONS) or a crisis.* write throws "Unknown audit action".
 *
 * crisis.location_captured = the patient supplied their physical location (the LOCATION step
 * flipped SATISFIED); crisis.emergency_contact_captured = the emergency contact was captured
 * (the EMERGENCY_CONTACT step flipped SATISFIED); crisis.readiness_blocked = a participant
 * mintToken was refused for an unsatisfied safety step (default-deny); crisis.escalated = a
 * clinician recorded an append-only CrisisEvent (kind + severity facts only).
 */
export const CRISIS_ACTIONS = [
  'crisis.location_captured',
  'crisis.emergency_contact_captured',
  'crisis.readiness_blocked',
  'crisis.escalated',
] as const;

export type CrisisAction = (typeof CRISIS_ACTIONS)[number];

/**
 * Feature 032 — enterprise SSO + SCIM provisioning. Mirrors the INTEGRATION_ACTIONS /
 * IDENTITY_ACCESS_ACTIONS blocks: the typed constructors
 * (api/src/audit/sso-scim-events.ts) carry FACTS / ids / mapped role / a sha256
 * assertionDigest ONLY — NEVER an assertion body, an email-as-payload-key, a SCIM
 * bearer secret, or IdP signing metadata (FR-008/SC-004 — the credential/file-events
 * PII-free precedent). Every sso.* / scim.* event flows through the UNCHANGED
 * AuditRecorder (the live 009 hash-chained store) in the SAME transaction as the
 * state change — no parallel store, no unaudited path. The API recorder's runtime
 * allow-list must include these (KNOWN_ACTIONS spreads SSO_SCIM_ACTIONS) or an in-tx
 * sso.* / scim.* write throws "Unknown audit action".
 *
 * SSO group (5): sso.connection_created / sso.connection_updated /
 * sso.connection_disabled = the Owner/Admin config writes; sso.login_succeeded = a
 * verified JIT login provisioned/refreshed a membership at the mapped role;
 * sso.login_denied = a verification/domain/single-active-org refusal (no account
 * side-effect). SSO mapping (1): sso.group_mapping_set = a group→role mapping
 * upsert/delete. SSO JIT (2): sso.user_provisioned = a JIT find-or-create Account;
 * sso.user_role_mapped = the membership created/refreshed at the mapped role.
 * SCIM (4): scim.user_provisioned = an inbound POST/PUT create; scim.user_updated =
 * a PATCH/PUT update; scim.user_deprovisioned = active=false/DELETE → membership
 * REVOKED + sessions revoked; scim.request_rejected = a bad-bearer/non-ENABLED/
 * malformed default-deny on the @Public surface.
 */
export const SSO_SCIM_ACTIONS = [
  'sso.connection_created',
  'sso.connection_updated',
  'sso.connection_disabled',
  'sso.group_mapping_set',
  'sso.login_succeeded',
  'sso.login_denied',
  'sso.user_provisioned',
  'sso.user_role_mapped',
  'scim.user_provisioned',
  'scim.user_updated',
  'scim.user_deprovisioned',
  'scim.request_rejected',
] as const;

export type SsoScimAction = (typeof SSO_SCIM_ACTIONS)[number];

/**
 * Feature 033 — AI consent & transcription (live captions / transcription behind a
 * TranscriptionPort + a post-session AI summary / SOAP-note draft behind a
 * SummarizationPort, both AI-consent-gated). Mirrors the RECORDING_ACTIONS /
 * CRISIS_ACTIONS blocks: the typed constructors (api/src/audit/transcription-events.ts)
 * carry FACTS / ids / outcome / a sha256 contentHash / a PII-free reason code ONLY —
 * NEVER the transcript or summary text (FR-008/SC — the recording/consent/crisis PII-free
 * precedent). Every transcription.* event flows through the UNCHANGED AuditRecorder (the
 * live 009 hash-chained store).
 *
 * AI-OPT-IN / default-deny semantics (the headline behavior): transcription.blocked_no_consent
 * is the AI-consent gate's default-deny verdict — a start whose AI consent is NOT ALLOWED
 * produces NOTHING (FR-001/FR-003); transcription.consent_decision records the gate outcome at
 * start (ALLOWED|BLOCKED, FR-002). Lifecycle (started/finalized/failed) records the transcript
 * production; transcription.summary_generated records a GENERIC/SOAP draft (a withdraw-after-
 * transcript REFUSES it, FR-007). transcription.transcript_accessed records every admin/auditor
 * read (access ALWAYS has evidentiary value, default-deny + audited, FR-005); a refused read is
 * the standard access.denied (the 001/002/008 convention). transcription.retention_deleted /
 * legal_hold_suppressed are the server-authoritative retention custody (actorType=SYSTEM — the
 * media is deleted while the contentHash + evidence survive, FR-006). The API recorder's runtime
 * allowlist must include these (KNOWN_ACTIONS spreads TRANSCRIPTION_ACTIONS) or a transcription.*
 * write throws "Unknown audit action".
 */
export const TRANSCRIPTION_ACTIONS = [
  'transcription.consent_decision',
  'transcription.started',
  'transcription.finalized',
  'transcription.failed',
  'transcription.blocked_no_consent',
  'transcription.summary_generated',
  'transcription.transcript_accessed',
  'transcription.access_denied',
  'transcription.retention_deleted',
  'transcription.legal_hold_suppressed',
] as const;

export type TranscriptionAction = (typeof TRANSCRIPTION_ACTIONS)[number];

/**
 * Feature 034 — public booking + client payment COLLECTION (spec/plan/tasks under
 * specs/034-booking-and-payments). Mirrors the ATTENDANCE_ACTIONS / TRANSCRIPTION_ACTIONS
 * blocks: the typed constructors (api/src/booking/booking-events.ts) carry FACTS / ids /
 * outcomes / counts ONLY — NEVER a client's raw PII beyond a display-name label and NEVER
 * card data (FR-008; the payment-method TOKEN, never the PAN, and never an amount in a
 * forbidden field). Every booking.* event flows through the UNCHANGED AuditRecorder (the
 * live 009 hash-chained store), in the SAME transaction as the state change where one exists.
 *
 * Trust-relevant / default-deny semantics: page lifecycle (page_published / page_unpublished)
 * is the practitioner control plane; slots_opened / slots_closed record availability changes;
 * reserved records a client's exactly-once reservation (the Booking.slotId @unique winner);
 * waitlisted records FIFO overflow; payment_collected records a PAID collection (BookingPayment
 * → CONFIRMED, actorType=SYSTEM from the webhook); confirmed records the minted Meeting;
 * cancelled / no_show_charged / late_cancel_charged record the admin fee verdicts; promoted
 * records FIFO waitlist promotion on a cancel; webhook_rejected records an unmappable/duplicate
 * collection webhook (the billing payment.event_rejected precedent); action_denied is the
 * own-scope / state default-deny denial (a non-permitted RBAC attempt remains the standard
 * access.denied, the 001/002 convention). The API recorder's runtime allowlist must include
 * these (KNOWN_ACTIONS spreads BOOKING_ACTIONS) or a booking.* write throws "Unknown audit
 * action".
 */
export const BOOKING_ACTIONS = [
  'booking.page_published',
  'booking.page_unpublished',
  'booking.slots_opened',
  'booking.slots_closed',
  'booking.reserved',
  'booking.waitlisted',
  'booking.payment_collected',
  'booking.confirmed',
  'booking.cancelled',
  'booking.no_show_charged',
  'booking.late_cancel_charged',
  'booking.promoted',
  'booking.webhook_rejected',
  'booking.action_denied',
] as const;

export type BookingAction = (typeof BOOKING_ACTIONS)[number];

/**
 * Feature 035 — tele-therapy clinical documentation (practitioner-authored SCREENING /
 * SOAP_NOTE / TREATMENT_PLAN records: server-scored instruments, append-only versioned
 * amendments, ICD-10 coding, default-deny audited body access, server-authoritative
 * retention). Mirrors the TRANSCRIPTION_ACTIONS / CRISIS_ACTIONS blocks: the typed
 * constructors (api/src/audit/clinical-events.ts) carry FACTS / ids / subjectKey /
 * recordType / a PII-free reason code / a sha256 contentHash / a PII-free structured score
 * ONLY — NEVER the clinical free-text body, the raw screening answers, or a patient name
 * (FR-006/SC — the recording/consent/crisis/transcription PII-free precedent). Every
 * clinical.* event flows through the UNCHANGED AuditRecorder (the live 009 hash-chained
 * store).
 *
 * APPEND-ONLY / DEFAULT-DENY / AUDIT-ON-ACCESS semantics (the headline behavior):
 * clinical.record_created records a new record + its v1 (INV-1); clinical.record_amended
 * records an APPEND of a new version superseding the prior (the original is retained,
 * INV-1); clinical.screening_scored records a server-side instrument score (the PII-free
 * structuredScore, FR-001); clinical.diagnosis_coded records validated ICD-10 codes
 * attached to the current version (FR-007); clinical.record_accessed records every body
 * READ (the decrypted free-text — access ALWAYS has evidentiary value, default-deny +
 * audited, INV-2/INV-4); clinical.access_denied records a refused body read (a non-author
 * without consent:manage, or a cross-org record, INV-2/INV-3). clinical.retention_deleted /
 * legal_hold_suppressed are the server-authoritative retention custody (actorType=SYSTEM —
 * the version blob is deleted while the record + events + contentHash survive, INV-5/FR-009).
 * The API recorder's runtime allowlist must include these (KNOWN_ACTIONS spreads
 * CLINICAL_ACTIONS) or a clinical.* write throws "Unknown audit action".
 */
export const CLINICAL_ACTIONS = [
  'clinical.record_created',
  'clinical.record_amended',
  'clinical.record_accessed',
  'clinical.access_denied',
  'clinical.screening_scored',
  'clinical.diagnosis_coded',
  'clinical.retention_deleted',
  'clinical.legal_hold_suppressed',
] as const;

export type ClinicalAction = (typeof CLINICAL_ACTIONS)[number];

/**
 * Feature 036 — tele-law matter / case management. Mirrors the ADMIN_ACTIONS /
 * LEGAL_AGREEMENT_ACTIONS blocks: the typed constructors (api/src/matters/matter-events.ts)
 * carry FACTS / ids / references / a sha256 contentHash / a gap-free exhibit number ONLY —
 * NEVER a case party's name, the matter title beyond its identity, or any privileged content
 * (FR-008 — the consent/recording/file PII-free precedent). Every matter.* / exhibit.* /
 * certification.* event flows through the UNCHANGED AuditRecorder (the live 009 hash-chained
 * store) in the SAME transaction as the state change — no parallel store, no unaudited path.
 * The API recorder's runtime allowlist must include these (KNOWN_ACTIONS spreads
 * MATTER_ACTIONS) or an in-tx matter.* / exhibit.* / certification.* write throws "Unknown
 * audit action".
 *
 * Owned-action set (8): the matter lifecycle (matter.created / matter.updated /
 * matter.closed); the evidentiary aggregation (matter.link_added = a meeting/recording/file/
 * session linked to a matter; matter.link_removed = an unlink); the exhibit lifecycle
 * (exhibit.introduced = the next gap-free exhibit number assigned + the source integrity-hash
 * snapshot, append-only); the §65B certification (certification.recording_certified = the true
 * & accurate electronic-record certification pinned to the recording's contentHash, append-only
 * + immutable); and the legal-hold-at-scale (matter.legal_hold_bulk_placed = a hold placed
 * across every linked SESSION/FILE scope reusing the 014 seam, the per-scope admin.legal_hold.
 * placed events are emitted by LegalHoldsService).
 */
export const MATTER_ACTIONS = [
  'matter.created',
  'matter.updated',
  'matter.closed',
  'matter.link_added',
  'matter.link_removed',
  'exhibit.introduced',
  'certification.recording_certified',
  'matter.legal_hold_bulk_placed',
] as const;

export type MatterAction = (typeof MATTER_ACTIONS)[number];

/**
 * Feature 037 — EDUCATION courses, cohorts & enrollment. Mirrors the ATTENDANCE_ACTIONS /
 * BOOKING_ACTIONS blocks: the typed constructors (api/src/courses/courses-events.ts) carry
 * FACTS / ids / outcomes / counts ONLY — NEVER a learner's raw PII beyond a display-name-free
 * id, NEVER a raw certificate verify token, NEVER credentials (FR-009; the booking/attendance
 * PII-free precedent). Every course.* / cohort.* / enrollment.* / completion.* event flows
 * through the UNCHANGED AuditRecorder (the live 009 hash-chained store), in the SAME transaction
 * as the state change where one exists.
 *
 * Trust-relevant / lifecycle semantics: course.created / course.published / course.archived are
 * the curriculum control plane (ACCOUNT actor — instructor/admin); cohort.created records a
 * scheduled run; cohort.session_added records a 002 meeting minted + linked to a cohort;
 * enrollment.enrolled records a learner placed (idempotent on (cohort, identity)); enrollment.
 * waitlisted records FIFO overflow; enrollment.withdrawn records a withdraw (releases a seat);
 * enrollment.promoted records the FIFO waitlist head promoted on a withdraw; completion.finalized
 * records the server-authoritative, attendance-DERIVED per-learner PASSED/FAILED completion;
 * completion.certificate_issued records a completion certificate minted ONLY for a PASSED
 * completion (the NO-CERTIFICATE-BEFORE-COMPLETION gate; the credit/grade/expiry facts, NEVER the
 * token). The API recorder's runtime allowlist must include these (KNOWN_ACTIONS spreads
 * COURSE_ACTIONS) or a course.* / cohort.* / enrollment.* / completion.* write throws "Unknown
 * audit action".
 */
export const COURSE_ACTIONS = [
  'course.created',
  'course.published',
  'course.archived',
  'cohort.created',
  'cohort.session_added',
  'enrollment.enrolled',
  'enrollment.waitlisted',
  'enrollment.withdrawn',
  'enrollment.promoted',
  'completion.finalized',
  'completion.certificate_issued',
] as const;

export type CourseAction = (typeof COURSE_ACTIONS)[number];

/**
 * Feature 038 — in-session engagement (polls/quizzes, Q&A, reactions). Mirrors the
 * MODERATION_ACTIONS block: the typed constructors (api/src/audit/engagement-events.ts)
 * carry FACTS / ids / kind / counts / before-after state ONLY — NEVER the poll prompt,
 * an option label, the question body, or the answer text (FR-008 — the PII rule, the
 * moderation abuse-note precedent). Every engagement.* event flows through the UNCHANGED
 * AuditRecorder (the live 009 hash-chained store).
 *
 * Owned-action set (8): the host POLL lifecycle (poll.opened — a host opened a poll/quiz;
 * poll.closed — a host closed it, carries the per-option tally + total); the Q&A host
 * lifecycle (qa.question_asked — a participant asked; qa.answered — the host answered;
 * qa.dismissed — the host dismissed); the reaction roll-up (reaction.window_aggregated —
 * a window of ephemeral reactions persisted as a count, NEVER a per-participant row); and
 * the default-deny refusal (engagement.action_denied — a non-host open/close/answer/dismiss
 * attempt, FR-001). Participant vote/upvote are NOT audited per-row (they are append-only
 * ledger rows; the poll.closed tally is the audited aggregate). The API recorder's runtime
 * allowlist must include these (KNOWN_ACTIONS spreads ENGAGEMENT_ACTIONS) or an engagement.*
 * write throws "Unknown audit action".
 */
export const ENGAGEMENT_ACTIONS = [
  'poll.opened',
  'poll.closed',
  'qa.question_asked',
  'qa.answered',
  'qa.dismissed',
  'reaction.window_aggregated',
  'engagement.action_denied',
] as const;

export type EngagementAction = (typeof ENGAGEMENT_ACTIONS)[number];

/**
 * Feature 039 — vertical interop exports + data import. Mirrors the ANALYTICS_ACTIONS
 * (audited-export) / BOOKING_ACTIONS blocks: the typed constructors
 * (api/src/interop/interop-events.ts) carry FACTS / ids / kind / counts / a sha256
 * contentHash / a PII-free reason code ONLY — NEVER a patient/learner/client name, an
 * email, a DOB, the clinical free-text, or the raw file/CSV bytes (FR-003/FR-010 — the
 * clinical/booking/courses PII-free precedent). Every interop.* event flows through the
 * UNCHANGED AuditRecorder (the live 009 hash-chained store) in the SAME transaction as the
 * job/state write — no parallel store, no unaudited path (FR-004).
 *
 * EXPORT group (3): interop.export_requested = an Owner/Admin requested a vertical export
 * (kind + params facts only); interop.export_completed = the deterministic mock adapter
 * produced + stored an encrypted-at-rest artifact (resultRef + sha256 + counts, NEVER bytes);
 * interop.export_failed = the adapter reported a failure (a PII-free reason code). IMPORT
 * group (3): interop.import_dry_run = a DRY-RUN validated the CSV row-by-row + reported per-row
 * verdicts (counts only, NO member/guest write); interop.import_applied = an idempotent APPLY
 * created members/guests/enrollments via the existing flows (counts only); interop.import_failed
 * = the import aborted at the boundary (a PII-free reason code). DEFAULT-DENY (1):
 * interop.access_denied = a service-layer cross-tenant / state default-deny denial (a
 * non-permitted RBAC attempt remains the standard access.denied, the 001/002 convention).
 * The API recorder's runtime allowlist must include these (KNOWN_ACTIONS spreads
 * INTEROP_ACTIONS) or an in-tx interop.* write throws "Unknown audit action".
 */
export const INTEROP_ACTIONS = [
  'interop.export_requested',
  'interop.export_completed',
  'interop.export_failed',
  'interop.import_dry_run',
  'interop.import_applied',
  'interop.import_failed',
  'interop.access_denied',
] as const;

export type InteropAction = (typeof INTEROP_ACTIONS)[number];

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
    | BreakoutAction
    | RecordingAction
    | FileAction
    | TemplateAction
    | ConsentAction
    | AttendanceAction
    | AdminAction
    | BillingAction
    | NotificationAction
    | BrandingAction
    | AnalyticsAction
    | IntegrationAction
    | RightsRequestAction
    | BreachAction
    | LegalAgreementAction
    | ModerationAction
    | MeetingAccessAction
    | IdentityVerificationAction
    | PrivilegeAction
    | CrisisAction
    | SsoScimAction
    | TranscriptionAction
    | BookingAction
    | ClinicalAction
    | MatterAction
    | CourseAction
    | EngagementAction
    | InteropAction
    | AuditSystemAction;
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

// =============================================================================
// Feature 009 — per-organization append-only hash chain (data-model.md §3).
// The canonicalisation rule + genesis sentinel + hash formula live HERE (the
// single place) so a future EXTERNAL verifier shares the EXACT rule. The chain
// fields are assigned by the API recorder, not supplied by emitters — the
// AuditPort contract above is FROZEN (Article XI).
// =============================================================================

/**
 * The fixed `prevHash` sentinel for sequence 1 of every chain (genesis). A
 * documented 64-hex constant (all-zeroes) so hashing has no null branch and a
 * verifier recognizes the chain start (FR-004).
 */
export const AUDIT_CHAIN_GENESIS =
  '0000000000000000000000000000000000000000000000000000000000000000';

/** The chain key for org-less account events (R-C) — a single dedicated chain. */
export const ACCOUNT_CHAIN_KEY = '__account__';

/** The exact tuple of an audit event that the chain hash is computed over. */
export interface AuditCanonicalContent {
  readonly organizationId?: string | null;
  readonly actorType: AuditActorKind;
  readonly actorAccountId?: string | null;
  readonly actorGuestId?: string | null;
  readonly action: string;
  readonly targetType?: string | null;
  readonly targetId?: string | null;
  /** Post-scrub (forbidden keys already stripped). */
  readonly oldValue?: Readonly<Record<string, unknown>> | null;
  /** Post-scrub. */
  readonly newValue?: Readonly<Record<string, unknown>> | null;
  readonly correlationId: string;
  /** ISO-8601 with fixed ms precision (`Date#toISOString`). */
  readonly createdAt: string;
  readonly sequence: number;
  readonly prevHash: string;
}

/**
 * Deterministic JSON: object keys sorted lexicographically (recursively),
 * explicit `null`s, no insignificant whitespace, arrays preserved in order. The
 * same input object yields the same string regardless of key insertion order,
 * so a reorder/edit is detectable (the tamper-evidence basis).
 */
export function stableStringify(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`)
    .join(',')}}`;
}

/**
 * Builds the exact hashed tuple from the event content (data-model.md §3). Nulls
 * are explicit and org-less events fold to the `__account__` partition so the
 * canonical form is total.
 */
export function canonicalAuditContent(
  content: AuditCanonicalContent,
): Record<string, unknown> {
  return {
    organizationId: content.organizationId ?? ACCOUNT_CHAIN_KEY,
    actorType: content.actorType,
    actorAccountId: content.actorAccountId ?? null,
    actorGuestId: content.actorGuestId ?? null,
    action: content.action,
    targetType: content.targetType ?? null,
    targetId: content.targetId ?? null,
    oldValue: content.oldValue ?? null,
    newValue: content.newValue ?? null,
    correlationId: content.correlationId,
    createdAt: content.createdAt,
    sequence: content.sequence,
    prevHash: content.prevHash,
  };
}

/**
 * `hash = sha256(canonical(content) || prevHash)` — the standing-decision
 * formula. The canonical string and the prevHash are CONCATENATED into one
 * string and hashed ONCE (NOT two separate updates, which is a different
 * digest). The external verifier (audit-chain.service) and the unit test
 * recompute with this exact form.
 *
 * Uses a self-contained, isomorphic SHA-256 (below) — NO `node:crypto` import —
 * so the SAME function runs in the API (Node) and a future external/browser
 * verifier without a runtime dependency or an async digest. The digest is
 * byte-identical to `crypto.createHash('sha256')`.
 */
export function computeAuditHash(
  content: AuditCanonicalContent,
  prevHash: string,
): string {
  return sha256Hex(stableStringify(canonicalAuditContent(content)) + prevHash);
}

// --- Isomorphic SHA-256 (FIPS 180-4), UTF-8 input → lowercase hex. -----------
// A compact, dependency-free, synchronous implementation so the hash formula is
// shared identically across Node + browser (Web Crypto's digest is async; this
// keeps the recorder/verifier synchronous). Verified to match node:crypto.

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function utf8Bytes(input: string): Uint8Array {
  // TextEncoder is standard in Node 11+ and all browsers.
  return new TextEncoder().encode(input);
}

function sha256Hex(input: string): string {
  const msg = utf8Bytes(input);
  const bitLen = msg.length * 8;
  // pad: append 0x80, then zeros, then 64-bit big-endian length.
  const withOne = msg.length + 1;
  const total = withOne + ((56 - (withOne % 64) + 64) % 64) + 8;
  const padded = new Uint8Array(total);
  padded.set(msg);
  padded[msg.length] = 0x80;
  // 64-bit length (high 32 bits are 0 for our inputs; write low 32 bits).
  const dv = new DataView(padded.buffer);
  dv.setUint32(total - 4, bitLen >>> 0, false);
  dv.setUint32(total - 8, Math.floor(bitLen / 0x100000000), false);

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
    0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);

  for (let offset = 0; offset < total; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = dv.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15] as number;
      const w2 = w[i - 2] as number;
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
      w[i] = (((w[i - 16] as number) + s0 + (w[i - 7] as number) + s1) >>> 0);
    }

    let a = h[0] as number;
    let b = h[1] as number;
    let c = h[2] as number;
    let d = h[3] as number;
    let e = h[4] as number;
    let f = h[5] as number;
    let g = h[6] as number;
    let hh = h[7] as number;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + (SHA256_K[i] as number) + (w[i] as number)) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }

    h[0] = ((h[0] as number) + a) >>> 0;
    h[1] = ((h[1] as number) + b) >>> 0;
    h[2] = ((h[2] as number) + c) >>> 0;
    h[3] = ((h[3] as number) + d) >>> 0;
    h[4] = ((h[4] as number) + e) >>> 0;
    h[5] = ((h[5] as number) + f) >>> 0;
    h[6] = ((h[6] as number) + g) >>> 0;
    h[7] = ((h[7] as number) + hh) >>> 0;
  }

  let hex = '';
  for (let i = 0; i < 8; i += 1) {
    hex += (h[i] as number).toString(16).padStart(8, '0');
  }
  return hex;
}

function rotr(x: number, n: number): number {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}

/** The outcome of re-walking a chain (the API + a future external verifier share it). */
export interface AuditChainVerificationResult {
  readonly chainScope: 'ORGANIZATION';
  /** The org id, or null for the `__account__` chain. */
  readonly organizationId: string | null;
  readonly intact: boolean;
  /** The FIRST broken event's sequence (omitted when intact). */
  readonly brokenAtSequence?: number;
  readonly reason?: 'HASH_MISMATCH' | 'PREV_HASH_MISMATCH' | 'SEQUENCE_GAP';
  /** The last sequence verified intact before the break (or the chain end). */
  readonly lastVerifiedSequence: number;
  readonly checkedAt: string;
}
