import type { TFunction } from 'i18next';
import type { OrgRole } from '@repo/shared';

/**
 * Typed enum→i18n-label lookups. The mobile app augments react-i18next so `t()`
 * only accepts known literal keys (src/i18n-types.d.ts); dynamic key
 * construction (`t(`roles.${x}`)`) would not type-check. These helpers map each
 * enum member to its literal key so the strict typing stays intact AND every
 * label is exhaustively covered (a new enum member is a compile error).
 */

export function roleLabel(t: TFunction, role: OrgRole): string {
  switch (role) {
    case 'OWNER':
      return t('roles.OWNER');
    case 'ADMIN':
      return t('roles.ADMIN');
    case 'HOST':
      return t('roles.HOST');
    case 'ASSISTANT':
      return t('roles.ASSISTANT');
    case 'PARTICIPANT':
      return t('roles.PARTICIPANT');
    case 'AUDITOR':
      return t('roles.AUDITOR');
  }
}

export type MeetingType = 'INSTANT' | 'SCHEDULED' | 'RECURRING';
export type MeetingStatus = 'SCHEDULED' | 'STARTED' | 'ENDED' | 'CANCELLED';

export function meetingTypeLabel(t: TFunction, type: MeetingType): string {
  switch (type) {
    case 'INSTANT':
      return t('meetings.type.INSTANT');
    case 'SCHEDULED':
      return t('meetings.type.SCHEDULED');
    case 'RECURRING':
      return t('meetings.type.RECURRING');
  }
}

export function meetingStatusLabel(t: TFunction, status: MeetingStatus): string {
  switch (status) {
    case 'SCHEDULED':
      return t('meetings.status.SCHEDULED');
    case 'STARTED':
      return t('meetings.status.STARTED');
    case 'ENDED':
      return t('meetings.status.ENDED');
    case 'CANCELLED':
      return t('meetings.status.CANCELLED');
  }
}

export type ArrivalState = 'WAITING' | 'ADMITTED' | 'DENIED' | 'LEFT';

export function arrivalStateLabel(t: TFunction, state: ArrivalState): string {
  switch (state) {
    case 'WAITING':
      return t('lobby.state.WAITING');
    case 'ADMITTED':
      return t('lobby.state.ADMITTED');
    case 'DENIED':
      return t('lobby.state.DENIED');
    case 'LEFT':
      return t('lobby.state.LEFT');
  }
}

export type InviteStatus = 'INVITED' | 'UNKNOWN';

export function inviteStatusLabel(t: TFunction, status: InviteStatus): string {
  return status === 'INVITED'
    ? t('lobby.invite.INVITED')
    : t('lobby.invite.UNKNOWN');
}

// ── Feature 011 — niche templates ──────────────────────────────────────────
export type TemplateVertical = 'LEGAL' | 'THERAPY' | 'EDUCATION' | 'FITNESS';

export function verticalLabel(t: TFunction, vertical: TemplateVertical): string {
  switch (vertical) {
    case 'LEGAL':
      return t('templates.vertical.LEGAL');
    case 'THERAPY':
      return t('templates.vertical.THERAPY');
    case 'EDUCATION':
      return t('templates.vertical.EDUCATION');
    case 'FITNESS':
      return t('templates.vertical.FITNESS');
  }
}

/** The vertical-aware "join the session" call-to-action label (FR niche labeling). */
export function verticalJoinLabel(
  t: TFunction,
  vertical: TemplateVertical,
): string {
  switch (vertical) {
    case 'LEGAL':
      return t('templates.joinCta.LEGAL');
    case 'THERAPY':
      return t('templates.joinCta.THERAPY');
    case 'EDUCATION':
      return t('templates.joinCta.EDUCATION');
    case 'FITNESS':
      return t('templates.joinCta.FITNESS');
  }
}

export type RequiredStep =
  | 'INTAKE'
  | 'CONSENT'
  | 'IDENTITY_CHECK'
  | 'ATTENDANCE'
  | 'CERTIFICATE';

export function requiredStepLabel(t: TFunction, step: RequiredStep): string {
  switch (step) {
    case 'INTAKE':
      return t('templates.requiredStep.INTAKE');
    case 'CONSENT':
      return t('templates.requiredStep.CONSENT');
    case 'IDENTITY_CHECK':
      return t('templates.requiredStep.IDENTITY_CHECK');
    case 'ATTENDANCE':
      return t('templates.requiredStep.ATTENDANCE');
    case 'CERTIFICATE':
      return t('templates.requiredStep.CERTIFICATE');
  }
}

// ── Feature 013 — attendance ───────────────────────────────────────────────
export type AttendanceVerdict = 'PRESENT' | 'PARTIAL' | 'ABSENT';

export function verdictLabel(t: TFunction, verdict: AttendanceVerdict): string {
  switch (verdict) {
    case 'PRESENT':
      return t('attendance.verdict.PRESENT');
    case 'PARTIAL':
      return t('attendance.verdict.PARTIAL');
    case 'ABSENT':
      return t('attendance.verdict.ABSENT');
  }
}

// ── Feature 010 — files ────────────────────────────────────────────────────
export type FileLifecycleState =
  | 'PENDING_UPLOAD'
  | 'ACTIVE'
  | 'QUARANTINED'
  | 'EXPIRED_DELETED';

export function fileLifecycleLabel(
  t: TFunction,
  state: FileLifecycleState,
): string {
  switch (state) {
    case 'PENDING_UPLOAD':
      return t('files.lifecycle.PENDING_UPLOAD');
    case 'ACTIVE':
      return t('files.lifecycle.ACTIVE');
    case 'QUARANTINED':
      return t('files.lifecycle.QUARANTINED');
    case 'EXPIRED_DELETED':
      return t('files.lifecycle.EXPIRED_DELETED');
  }
}

export type FileCapability = 'VIEW' | 'DOWNLOAD';

export function fileCapabilityLabel(
  t: TFunction,
  capability: FileCapability,
): string {
  return capability === 'DOWNLOAD'
    ? t('files.capability.DOWNLOAD')
    : t('files.capability.VIEW');
}

export type FileScanStatus = 'PENDING' | 'PASSED' | 'FAILED';

export function fileScanLabel(t: TFunction, status: FileScanStatus): string {
  switch (status) {
    case 'PENDING':
      return t('files.scan.PENDING');
    case 'PASSED':
      return t('files.scan.PASSED');
    case 'FAILED':
      return t('files.scan.FAILED');
  }
}

// ── Feature 016 — notifications ────────────────────────────────────────────
export type NotificationKind =
  | 'MEETING_REMINDER'
  | 'MEETING_CANCELLED'
  | 'MEETING_RESCHEDULED'
  | 'SOMEONE_WAITING'
  | 'RECORDING_STARTED'
  | 'NO_SHOW_FOLLOW_UP'
  | 'FEEDBACK_REQUEST'
  | 'CERTIFICATE_READY'
  | 'BILLING_TRIAL_CONVERTED'
  | 'BILLING_TRIAL_LAPSED'
  | 'BILLING_PAYMENT_FAILED'
  | 'BILLING_PAYMENT_RECEIPT'
  | 'BILLING_SUBSCRIPTION_CANCELLED';

export function notificationKindLabel(
  t: TFunction,
  kind: NotificationKind,
): string {
  switch (kind) {
    case 'MEETING_REMINDER':
      return t('notifications.kind.MEETING_REMINDER');
    case 'MEETING_CANCELLED':
      return t('notifications.kind.MEETING_CANCELLED');
    case 'MEETING_RESCHEDULED':
      return t('notifications.kind.MEETING_RESCHEDULED');
    case 'SOMEONE_WAITING':
      return t('notifications.kind.SOMEONE_WAITING');
    case 'RECORDING_STARTED':
      return t('notifications.kind.RECORDING_STARTED');
    case 'NO_SHOW_FOLLOW_UP':
      return t('notifications.kind.NO_SHOW_FOLLOW_UP');
    case 'FEEDBACK_REQUEST':
      return t('notifications.kind.FEEDBACK_REQUEST');
    case 'CERTIFICATE_READY':
      return t('notifications.kind.CERTIFICATE_READY');
    case 'BILLING_TRIAL_CONVERTED':
      return t('notifications.kind.BILLING_TRIAL_CONVERTED');
    case 'BILLING_TRIAL_LAPSED':
      return t('notifications.kind.BILLING_TRIAL_LAPSED');
    case 'BILLING_PAYMENT_FAILED':
      return t('notifications.kind.BILLING_PAYMENT_FAILED');
    case 'BILLING_PAYMENT_RECEIPT':
      return t('notifications.kind.BILLING_PAYMENT_RECEIPT');
    case 'BILLING_SUBSCRIPTION_CANCELLED':
      return t('notifications.kind.BILLING_SUBSCRIPTION_CANCELLED');
  }
}

export type NotificationChannel = 'EMAIL' | 'SMS' | 'PUSH';

export function notificationChannelLabel(
  t: TFunction,
  channel: NotificationChannel,
): string {
  switch (channel) {
    case 'EMAIL':
      return t('notifications.channel.EMAIL');
    case 'SMS':
      return t('notifications.channel.SMS');
    case 'PUSH':
      return t('notifications.channel.PUSH');
  }
}

export type NotificationStatus =
  | 'RENDERED'
  | 'SENT'
  | 'DEDUPED'
  | 'SUPPRESSED'
  | 'DELIVERED'
  | 'BOUNCED'
  | 'FAILED';

export function notificationStatusLabel(
  t: TFunction,
  status: NotificationStatus,
): string {
  switch (status) {
    case 'RENDERED':
      return t('notifications.status.RENDERED');
    case 'SENT':
      return t('notifications.status.SENT');
    case 'DEDUPED':
      return t('notifications.status.DEDUPED');
    case 'SUPPRESSED':
      return t('notifications.status.SUPPRESSED');
    case 'DELIVERED':
      return t('notifications.status.DELIVERED');
    case 'BOUNCED':
      return t('notifications.status.BOUNCED');
    case 'FAILED':
      return t('notifications.status.FAILED');
  }
}
