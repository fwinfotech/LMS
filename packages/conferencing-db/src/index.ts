import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from './generated/prisma/client.js';

export interface CreatePrismaClientOptions {
  /**
   * Postgres connection string. Falls back to the DATABASE_URL environment
   * variable when omitted.
   */
  connectionString?: string | undefined;
}

/**
 * Creates a PrismaClient wired to the `pg` driver adapter.
 *
 * Prisma 7 is Rust-engine-free and REQUIRES a driver adapter; this helper is
 * the single place where the adapter is constructed so every consumer gets a
 * consistently configured client.
 */
export function createPrismaClient(options: CreatePrismaClientOptions = {}): PrismaClient {
  const connectionString = options.connectionString ?? process.env['DATABASE_URL'];

  if (connectionString === undefined || connectionString === '') {
    throw new Error(
      '@repo/conferencing-db: DATABASE_URL is not set and no connectionString was provided',
    );
  }

  const adapter = new PrismaPg({ connectionString });
  return new PrismaClient({ adapter });
}

export type { ServiceHealth } from './generated/prisma/client.js';
export { Prisma, PrismaClient } from './generated/prisma/client.js';

// Feature 001 — identity, organizations & access control.
export type {
  Account,
  AuditEvent,
  GuestIdentity,
  GuestJoinAuthorization,
  Invitation,
  Membership,
  MfaRecoveryCode,
  Organization,
  OrganizationDomain,
  Session,
  TermsAcceptance,
  VerificationToken,
} from './generated/prisma/client.js';
export {
  AuditActorType,
  InvitationStatus,
  MembershipStatus,
  MfaState,
  OrgRole,
  VerificationPurpose,
} from './generated/prisma/client.js';

// Feature 002 — meeting creation & scheduling.
export type {
  JoinLink,
  Meeting,
  MeetingDelegation,
  MeetingOccurrence,
  RecurrenceRule,
  ReminderScheduleEntry,
} from './generated/prisma/client.js';
export {
  JoinLinkRole,
  MeetingStatus,
  MeetingType,
  OccurrenceStatus,
  RecurrenceFreq,
  ReminderChannel,
  ReminderState,
} from './generated/prisma/client.js';

// Feature 003 — lobby, waiting room & admission control.
export type {
  AutoAdmitRule,
  LobbyArrival,
  LobbyArrivalFlag,
  LobbyRoom,
  PreScreeningGrant,
} from './generated/prisma/client.js';
export {
  AutoAdmitOutcome,
  InviteStatus,
  LobbyAdmissionKind,
  LobbyArrivalState,
  LobbyDecisionActorType,
} from './generated/prisma/client.js';

// Feature 004 — audio/video session experience.
export type { MediaSession, ParticipantMediaState } from './generated/prisma/client.js';
export {
  MediaConnectionState,
  MediaParticipantRole,
  MediaRoomMode,
} from './generated/prisma/client.js';

// Feature 005 — screen sharing & visual collaboration.
export type {
  ScreenShareEvent,
  ScreenShareGrant,
  ScreenShareState,
} from './generated/prisma/client.js';
export {
  ScreenShareContentType,
  ScreenShareEventType,
  ScreenSharePermissionMode,
} from './generated/prisma/client.js';

// Feature 006 — chat & message history.
export type {
  ChatChannel,
  ChatMessage,
  ChatMessageRecipient,
  ChatModerationEvent,
  ChatPolicy,
} from './generated/prisma/client.js';
export {
  ChatAnnounceMode,
  ChatDeletionReason,
  ChatMessageScope,
  ChatMessageState,
  ChatModerationEventType,
} from './generated/prisma/client.js';

// Feature 007 — breakout rooms & session segmentation.
export type {
  BreakoutEvent,
  BreakoutMembership,
  BreakoutRoom,
  BreakoutSession,
} from './generated/prisma/client.js';
export {
  BreakoutEventType,
  BreakoutMemberRole,
  BreakoutRoomStatus,
  BreakoutSessionStatus,
} from './generated/prisma/client.js';

// Feature 008 — recording & playback.
export type {
  Recording,
  RecordingAccessEvent,
  RecordingAccessGrant,
  RecordingLifecycleEvent,
} from './generated/prisma/client.js';
export {
  RecordingAccessCapability,
  RecordingAccessEventType,
  RecordingLifecycleEventType,
  RecordingStatus,
  RecordingStopReason,
} from './generated/prisma/client.js';

// Feature 009 — audit hash chain (the tail-bookkeeping infra table).
export type { AuditChainHead } from './generated/prisma/client.js';

// Feature 010 — files & document workflow.
export type {
  File,
  FileAccessEvent,
  FileAccessGrant,
  FileUploadAuthorization,
  FileVersion,
} from './generated/prisma/client.js';
export {
  FileAccessCapability,
  FileAccessEventType,
  FileDeletionReason,
  FileGrantSubjectType,
  FileLifecycleState,
  FileScanStatus,
} from './generated/prisma/client.js';

// Feature 011 — niche workflow templates.
export type { MeetingRequiredStep, MeetingTemplate } from './generated/prisma/client.js';
export {
  RequiredStepStatus,
  RequiredStepType,
  TemplateStatus,
  TemplateVertical,
} from './generated/prisma/client.js';

// Feature 012 — consent, notices & acknowledgments.
export type {
  ConsentPolicy,
  ConsentPolicyVersion,
  ConsentRecord,
} from './generated/prisma/client.js';
export { ConsentDecision, ConsentPolicyStatus } from './generated/prisma/client.js';

// Feature 023 — verifiable parental consent + age-gating (DPDP s.9).
export type { GuardianConsentVerification, SubjectAgeProfile } from './generated/prisma/client.js';
export { ConsentAgeBand, GuardianVerificationStatus } from './generated/prisma/client.js';

// Feature 013 — attendance & participation tracking.
export type {
  AttendanceExport,
  AttendanceRecord,
  AttendanceSegment,
  Certificate,
} from './generated/prisma/client.js';
export { AttendanceVerdict, CertificateStatus } from './generated/prisma/client.js';

// Feature 014 — admin console (org settings, retention, legal hold).
export type { LegalHold, OrgMeetingDefaults, RetentionPolicy } from './generated/prisma/client.js';
export {
  LegalHoldScopeType,
  LegalHoldStatus,
  RetentionDataClass,
  RetentionMode,
} from './generated/prisma/client.js';

// Feature 015 — billing & subscriptions.
export type {
  AddOn,
  Invoice,
  InvoiceLineItem,
  PaymentMethodRef,
  Plan,
  ProcessedWebhookEvent,
  SeatGrant,
  Subscription,
  SubscriptionAddOn,
} from './generated/prisma/client.js';
export {
  AddOnStatus,
  BillingInterval,
  InvoiceStatus,
  PaymentEventType,
  SeatGrantStatus,
  SeatGrantType,
  SubscriptionStatus,
} from './generated/prisma/client.js';

// Feature 016 — notifications & reminders.
export type { NotificationLog, NotificationTemplate } from './generated/prisma/client.js';
export {
  NotificationChannel,
  NotificationDeliveryStatus,
  NotificationKind,
} from './generated/prisma/client.js';

// Feature 025 — multichannel notifications (SMS + WhatsApp).
export type { OrgChannelPolicy, RecipientContact } from './generated/prisma/client.js';

// Feature 017 — branding & white-labeling.
export type { BrandAsset, BrandingSettings } from './generated/prisma/client.js';
export { BrandAssetKind, BrandStarterTheme } from './generated/prisma/client.js';

// Feature 018 — analytics & reporting.
export type {
  AnalyticsDailyFact,
  AnalyticsExport,
  AnalyticsRefreshRun,
} from './generated/prisma/client.js';

// Feature 019 — integrations (calendar sync, webhooks, public API).
export type {
  CalendarConnection,
  CalendarSyncMapping,
  Connector,
  MachineCredential,
  ProcessedInboundEvent,
  WebhookDelivery,
  WebhookDeliveryAttempt,
  WebhookSubscription,
} from './generated/prisma/client.js';
export {
  CalendarConnectionStatus,
  CalendarMappingState,
  CalendarProvider,
  ConnectorKind,
  ConnectorStatus,
  InboundEventSource,
  MachineCredentialKind,
  MachineCredentialStatus,
  WebhookDeliveryStatus,
  WebhookSubscriptionStatus,
} from './generated/prisma/client.js';

// Feature 020 — subject-data erasure engine.
export type { ErasureExecution, ErasureItem } from './generated/prisma/client.js';
export { ErasureDomain, ErasureItemAction, ErasureStatus } from './generated/prisma/client.js';

// Feature 021 — data-principal rights portal.
export type {
  DataPrincipalRightsRequest,
  DataPrincipalRightsTransition,
} from './generated/prisma/client.js';
export { RightsRequestStatus, RightsRequestType } from './generated/prisma/client.js';

// Feature 022 — personal-data breach notification (DPDP s.8(6)).
export type { BreachIncident, BreachNotification } from './generated/prisma/client.js';
export {
  BreachAudience,
  BreachIncidentStatus,
  BreachNotificationStatus,
  BreachRecipientKind,
  BreachSeverity,
} from './generated/prisma/client.js';

// Feature 026 — versioned legal agreements + Trust Center.
export type {
  LegalAgreement,
  LegalAgreementAcceptance,
  LegalAgreementVersion,
} from './generated/prisma/client.js';
export { LegalAgreementStatus, LegalAgreementType } from './generated/prisma/client.js';

// Feature 027 — in-meeting moderation controls.
export type {
  AbuseReport,
  AbuseReportEvent,
  HandRaiseEvent,
  HandRaiseRequest,
} from './generated/prisma/client.js';
export {
  AbuseReportCategory,
  AbuseReportState,
  HandRaiseState,
} from './generated/prisma/client.js';

// Feature 028 — meeting access hardening.
export type {
  MeetingHostGrant,
  MeetingInvitee,
  MeetingPasscode,
  ProcessedReproof,
} from './generated/prisma/client.js';
export { MeetingHostGrantType } from './generated/prisma/client.js';

// Feature 029 — verified party/witness identity.
export type { IdentityVerification } from './generated/prisma/client.js';
export { IdentityVerificationStatus } from './generated/prisma/client.js';

// Feature 030 — tele-law privilege & evidence.
export type {
  PrivilegeIntervalEvent,
  RecordingPrivilegeInterval,
  SealedSession,
  SealedSessionAccessEvent,
} from './generated/prisma/client.js';
export {
  PrivilegeIntervalEventType,
  SealedSessionAccessEventType,
  SealedSessionStatus,
} from './generated/prisma/client.js';

// Feature 031 — tele-therapy crisis safety.
export type { CrisisEvent, PatientSafetyContext } from './generated/prisma/client.js';
export { CrisisEscalationKind, CrisisSeverity } from './generated/prisma/client.js';

// Feature 032 — enterprise SSO + SCIM provisioning.
export type {
  ScimUser,
  SsoConnection,
  SsoGroupRoleMapping,
  SsoLoginEvent,
} from './generated/prisma/client.js';
export { SsoConnectionStatus, SsoProtocol } from './generated/prisma/client.js';

// Feature 034 — public booking + client payment collection.
export type {
  AvailabilitySlot,
  BookablePage,
  Booking,
  BookingPayment,
  ProcessedBookingWebhookEvent,
  WaitlistEntry,
} from './generated/prisma/client.js';
export {
  AvailabilitySlotStatus,
  BookablePageStatus,
  BookingPaymentKind,
  BookingPaymentStatus,
  BookingStatus,
  WaitlistEntryStatus,
} from './generated/prisma/client.js';

// Feature 035 — tele-therapy clinical documentation.
export type {
  ClinicalAccessEvent,
  ClinicalNoteVersion,
  ClinicalRecord,
} from './generated/prisma/client.js';
export {
  ClinicalAccessEventType,
  ClinicalRecordStatus,
  ClinicalRecordType,
} from './generated/prisma/client.js';

// Feature 036 — tele-law matter / case management.
export type {
  Exhibit,
  Matter,
  MatterLink,
  MatterSequence,
  RecordingCertification,
} from './generated/prisma/client.js';
export {
  ExhibitSourceType,
  MatterLinkTargetType,
  MatterStatus,
} from './generated/prisma/client.js';

// Feature 037 — EDUCATION courses, cohorts & enrollment.
export type {
  Cohort,
  CohortCompletion,
  CohortSession,
  Course,
  Enrollment,
} from './generated/prisma/client.js';
export {
  CohortStatus,
  CompletionOutcome,
  CourseStatus,
  EnrollmentStatus,
} from './generated/prisma/client.js';

// Feature 038 — in-session engagement (polls/quizzes, Q&A, reactions).
export type {
  Poll,
  PollOption,
  PollVote,
  QaQuestion,
  QaUpvote,
  ReactionWindow,
} from './generated/prisma/client.js';
export { PollKind, PollState, QaQuestionState, ReactionKind } from './generated/prisma/client.js';

// Feature 039 — vertical interop exports + data import.
export type {
  InteropExportJob,
  InteropImportJob,
  InteropImportRow,
} from './generated/prisma/client.js';
export {
  InteropExportKind,
  InteropExportStatus,
  InteropImportKind,
  InteropImportStatus,
  InteropRowOutcome,
} from './generated/prisma/client.js';

// Feature 040 — monetization depth (multi-currency + usage metering + COGS + dunning + coupons).
export type {
  CogsDailyFact,
  CostRate,
  Coupon,
  CouponRedemption,
  DunningSchedule,
  MeteredUsage,
} from './generated/prisma/client.js';
export { DiscountType, DunningStatus, UsageMeter } from './generated/prisma/client.js';
export {
  createTenantClient,
  TENANT_OWNED_MODELS,
  type TenantClient,
  TenantIsolationError,
} from './tenant.js';
