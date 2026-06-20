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
export function createPrismaClient(
  options: CreatePrismaClientOptions = {},
): PrismaClient {
  const connectionString =
    options.connectionString ?? process.env['DATABASE_URL'];

  if (connectionString === undefined || connectionString === '') {
    throw new Error(
      '@repo/database: DATABASE_URL is not set and no connectionString was provided',
    );
  }

  const adapter = new PrismaPg({ connectionString });
  return new PrismaClient({ adapter });
}

export { Prisma, PrismaClient } from './generated/prisma/client.js';
export type { ServiceHealth } from './generated/prisma/client.js';

// Feature 001 — identity, organizations & access control.
export {
  AuditActorType,
  InvitationStatus,
  MembershipStatus,
  MfaState,
  OrgRole,
  VerificationPurpose,
} from './generated/prisma/client.js';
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

// Feature 002 — meeting creation & scheduling.
export {
  JoinLinkRole,
  MeetingStatus,
  MeetingType,
  OccurrenceStatus,
  RecurrenceFreq,
  ReminderChannel,
  ReminderState,
} from './generated/prisma/client.js';
export type {
  JoinLink,
  Meeting,
  MeetingDelegation,
  MeetingOccurrence,
  RecurrenceRule,
  ReminderScheduleEntry,
} from './generated/prisma/client.js';

// Feature 003 — lobby, waiting room & admission control.
export {
  AutoAdmitOutcome,
  InviteStatus,
  LobbyAdmissionKind,
  LobbyArrivalState,
  LobbyDecisionActorType,
} from './generated/prisma/client.js';
export type {
  AutoAdmitRule,
  LobbyArrival,
  LobbyArrivalFlag,
  LobbyRoom,
  PreScreeningGrant,
} from './generated/prisma/client.js';

// Feature 004 — audio/video session experience.
export {
  MediaRoomMode,
  MediaConnectionState,
  MediaParticipantRole,
} from './generated/prisma/client.js';
export type {
  MediaSession,
  ParticipantMediaState,
} from './generated/prisma/client.js';

// Feature 005 — screen sharing & visual collaboration.
export {
  ScreenSharePermissionMode,
  ScreenShareContentType,
  ScreenShareEventType,
} from './generated/prisma/client.js';
export type {
  ScreenShareState,
  ScreenShareGrant,
  ScreenShareEvent,
} from './generated/prisma/client.js';

// Feature 006 — chat & message history.
export {
  ChatAnnounceMode,
  ChatMessageScope,
  ChatMessageState,
  ChatDeletionReason,
  ChatModerationEventType,
} from './generated/prisma/client.js';
export type {
  ChatChannel,
  ChatPolicy,
  ChatMessage,
  ChatMessageRecipient,
  ChatModerationEvent,
} from './generated/prisma/client.js';

// Feature 007 — breakout rooms & session segmentation.
export {
  BreakoutSessionStatus,
  BreakoutRoomStatus,
  BreakoutMemberRole,
  BreakoutEventType,
} from './generated/prisma/client.js';
export type {
  BreakoutSession,
  BreakoutRoom,
  BreakoutMembership,
  BreakoutEvent,
} from './generated/prisma/client.js';

// Feature 008 — recording & playback.
export {
  RecordingStatus,
  RecordingStopReason,
  RecordingAccessCapability,
  RecordingAccessEventType,
  RecordingLifecycleEventType,
} from './generated/prisma/client.js';
export type {
  Recording,
  RecordingAccessGrant,
  RecordingAccessEvent,
  RecordingLifecycleEvent,
} from './generated/prisma/client.js';

// Feature 009 — audit hash chain (the tail-bookkeeping infra table).
export type { AuditChainHead } from './generated/prisma/client.js';

// Feature 010 — files & document workflow.
export {
  FileLifecycleState,
  FileScanStatus,
  FileAccessCapability,
  FileGrantSubjectType,
  FileAccessEventType,
  FileDeletionReason,
} from './generated/prisma/client.js';
export type {
  File,
  FileVersion,
  FileAccessGrant,
  FileUploadAuthorization,
  FileAccessEvent,
} from './generated/prisma/client.js';

// Feature 011 — niche workflow templates.
export {
  TemplateVertical,
  TemplateStatus,
  RequiredStepType,
  RequiredStepStatus,
} from './generated/prisma/client.js';
export type {
  MeetingTemplate,
  MeetingRequiredStep,
} from './generated/prisma/client.js';

// Feature 012 — consent, notices & acknowledgments.
export {
  ConsentDecision,
  ConsentPolicyStatus,
} from './generated/prisma/client.js';
export type {
  ConsentPolicy,
  ConsentPolicyVersion,
  ConsentRecord,
} from './generated/prisma/client.js';

// Feature 023 — verifiable parental consent + age-gating (DPDP s.9).
export {
  ConsentAgeBand,
  GuardianVerificationStatus,
} from './generated/prisma/client.js';
export type {
  SubjectAgeProfile,
  GuardianConsentVerification,
} from './generated/prisma/client.js';

// Feature 013 — attendance & participation tracking.
export {
  AttendanceVerdict,
  CertificateStatus,
} from './generated/prisma/client.js';
export type {
  AttendanceSegment,
  AttendanceRecord,
  Certificate,
  AttendanceExport,
} from './generated/prisma/client.js';

// Feature 014 — admin console (org settings, retention, legal hold).
export {
  RetentionDataClass,
  RetentionMode,
  LegalHoldScopeType,
  LegalHoldStatus,
} from './generated/prisma/client.js';
export type {
  OrgMeetingDefaults,
  RetentionPolicy,
  LegalHold,
} from './generated/prisma/client.js';

// Feature 015 — billing & subscriptions.
export {
  SubscriptionStatus,
  BillingInterval,
  SeatGrantType,
  SeatGrantStatus,
  AddOnStatus,
  InvoiceStatus,
  PaymentEventType,
} from './generated/prisma/client.js';
export type {
  Plan,
  AddOn,
  Subscription,
  SeatGrant,
  SubscriptionAddOn,
  Invoice,
  InvoiceLineItem,
  PaymentMethodRef,
  ProcessedWebhookEvent,
} from './generated/prisma/client.js';

// Feature 016 — notifications & reminders.
export {
  NotificationChannel,
  NotificationKind,
  NotificationDeliveryStatus,
} from './generated/prisma/client.js';
export type {
  NotificationTemplate,
  NotificationLog,
} from './generated/prisma/client.js';

// Feature 025 — multichannel notifications (SMS + WhatsApp).
export type {
  RecipientContact,
  OrgChannelPolicy,
} from './generated/prisma/client.js';

// Feature 017 — branding & white-labeling.
export {
  BrandStarterTheme,
  BrandAssetKind,
} from './generated/prisma/client.js';
export type {
  BrandingSettings,
  BrandAsset,
} from './generated/prisma/client.js';

// Feature 018 — analytics & reporting.
export type {
  AnalyticsDailyFact,
  AnalyticsRefreshRun,
  AnalyticsExport,
} from './generated/prisma/client.js';

// Feature 019 — integrations (calendar sync, webhooks, public API).
export {
  MachineCredentialKind,
  MachineCredentialStatus,
  WebhookSubscriptionStatus,
  WebhookDeliveryStatus,
  CalendarProvider,
  CalendarConnectionStatus,
  CalendarMappingState,
  ConnectorKind,
  ConnectorStatus,
  InboundEventSource,
} from './generated/prisma/client.js';
export type {
  MachineCredential,
  WebhookSubscription,
  WebhookDelivery,
  WebhookDeliveryAttempt,
  CalendarConnection,
  CalendarSyncMapping,
  Connector,
  ProcessedInboundEvent,
} from './generated/prisma/client.js';

// Feature 020 — subject-data erasure engine.
export {
  ErasureStatus,
  ErasureDomain,
  ErasureItemAction,
} from './generated/prisma/client.js';
export type {
  ErasureExecution,
  ErasureItem,
} from './generated/prisma/client.js';

// Feature 021 — data-principal rights portal.
export {
  RightsRequestType,
  RightsRequestStatus,
} from './generated/prisma/client.js';
export type {
  DataPrincipalRightsRequest,
  DataPrincipalRightsTransition,
} from './generated/prisma/client.js';

// Feature 022 — personal-data breach notification (DPDP s.8(6)).
export {
  BreachIncidentStatus,
  BreachSeverity,
  BreachAudience,
  BreachRecipientKind,
  BreachNotificationStatus,
} from './generated/prisma/client.js';
export type {
  BreachIncident,
  BreachNotification,
} from './generated/prisma/client.js';

// Feature 026 — versioned legal agreements + Trust Center.
export {
  LegalAgreementType,
  LegalAgreementStatus,
} from './generated/prisma/client.js';
export type {
  LegalAgreement,
  LegalAgreementVersion,
  LegalAgreementAcceptance,
} from './generated/prisma/client.js';

// Feature 027 — in-meeting moderation controls.
export {
  AbuseReportCategory,
  AbuseReportState,
  HandRaiseState,
} from './generated/prisma/client.js';
export type {
  AbuseReport,
  AbuseReportEvent,
  HandRaiseRequest,
  HandRaiseEvent,
} from './generated/prisma/client.js';

// Feature 028 — meeting access hardening.
export { MeetingHostGrantType } from './generated/prisma/client.js';
export type {
  MeetingPasscode,
  MeetingInvitee,
  MeetingHostGrant,
  ProcessedReproof,
} from './generated/prisma/client.js';

// Feature 029 — verified party/witness identity.
export { IdentityVerificationStatus } from './generated/prisma/client.js';
export type { IdentityVerification } from './generated/prisma/client.js';

// Feature 030 — tele-law privilege & evidence.
export {
  PrivilegeIntervalEventType,
  SealedSessionStatus,
  SealedSessionAccessEventType,
} from './generated/prisma/client.js';
export type {
  RecordingPrivilegeInterval,
  PrivilegeIntervalEvent,
  SealedSession,
  SealedSessionAccessEvent,
} from './generated/prisma/client.js';

// Feature 031 — tele-therapy crisis safety.
export {
  CrisisEscalationKind,
  CrisisSeverity,
} from './generated/prisma/client.js';
export type {
  PatientSafetyContext,
  CrisisEvent,
} from './generated/prisma/client.js';

// Feature 032 — enterprise SSO + SCIM provisioning.
export {
  SsoProtocol,
  SsoConnectionStatus,
} from './generated/prisma/client.js';
export type {
  SsoConnection,
  SsoGroupRoleMapping,
  ScimUser,
  SsoLoginEvent,
} from './generated/prisma/client.js';

// Feature 034 — public booking + client payment collection.
export {
  BookablePageStatus,
  AvailabilitySlotStatus,
  BookingStatus,
  WaitlistEntryStatus,
  BookingPaymentKind,
  BookingPaymentStatus,
} from './generated/prisma/client.js';
export type {
  BookablePage,
  AvailabilitySlot,
  Booking,
  WaitlistEntry,
  BookingPayment,
  ProcessedBookingWebhookEvent,
} from './generated/prisma/client.js';

// Feature 035 — tele-therapy clinical documentation.
export {
  ClinicalRecordType,
  ClinicalRecordStatus,
  ClinicalAccessEventType,
} from './generated/prisma/client.js';
export type {
  ClinicalRecord,
  ClinicalNoteVersion,
  ClinicalAccessEvent,
} from './generated/prisma/client.js';

// Feature 036 — tele-law matter / case management.
export {
  MatterStatus,
  MatterLinkTargetType,
  ExhibitSourceType,
} from './generated/prisma/client.js';
export type {
  Matter,
  MatterSequence,
  MatterLink,
  Exhibit,
  RecordingCertification,
} from './generated/prisma/client.js';

// Feature 037 — EDUCATION courses, cohorts & enrollment.
export {
  CourseStatus,
  CohortStatus,
  EnrollmentStatus,
  CompletionOutcome,
} from './generated/prisma/client.js';
export type {
  Course,
  Cohort,
  CohortSession,
  Enrollment,
  CohortCompletion,
} from './generated/prisma/client.js';

// Feature 038 — in-session engagement (polls/quizzes, Q&A, reactions).
export {
  PollKind,
  PollState,
  QaQuestionState,
  ReactionKind,
} from './generated/prisma/client.js';
export type {
  Poll,
  PollOption,
  PollVote,
  QaQuestion,
  QaUpvote,
  ReactionWindow,
} from './generated/prisma/client.js';

// Feature 039 — vertical interop exports + data import.
export {
  InteropExportKind,
  InteropExportStatus,
  InteropImportKind,
  InteropImportStatus,
  InteropRowOutcome,
} from './generated/prisma/client.js';
export type {
  InteropExportJob,
  InteropImportJob,
  InteropImportRow,
} from './generated/prisma/client.js';

// Feature 040 — monetization depth (multi-currency + usage metering + COGS + dunning + coupons).
export {
  UsageMeter,
  DunningStatus,
  DiscountType,
} from './generated/prisma/client.js';
export type {
  MeteredUsage,
  CogsDailyFact,
  DunningSchedule,
  Coupon,
  CouponRedemption,
  CostRate,
} from './generated/prisma/client.js';

export {
  createTenantClient,
  TenantIsolationError,
  TENANT_OWNED_MODELS,
  type TenantClient,
} from './tenant.js';
