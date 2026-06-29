import { Prisma, type PrismaClient } from './generated/client';

/**
 * Models owned by an organization (the tenant boundary). Every query against
 * these models MUST carry the tenant's organizationId — enforced here, at the
 * data-access layer, per constitution Article VII and research R9.
 *
 * Account-owned models (Account, Session, VerificationToken, MfaRecoveryCode,
 * TermsAcceptance) are keyed by accountId and are intentionally NOT in this
 * set — they pass through untouched.
 */
export const TENANT_OWNED_MODELS = new Set<string>([
  'Membership',
  'VmInvitation',
  'OrganizationDomain',
  'GuestJoinAuthorization',
  'GuestIdentity',
  'AuditEvent',
  // Feature 002 — meetings & scheduling (Article VII).
  'Meeting',
  'RecurrenceRule',
  'MeetingOccurrence',
  'JoinLink',
  'ReminderScheduleEntry',
  'MeetingDelegation',
  // Feature 003 — lobby, waiting room & admission control (Article VII).
  'LobbyRoom',
  'LobbyArrival',
  'LobbyArrivalFlag',
  'AutoAdmitRule',
  'PreScreeningGrant',
  // Feature 004 — audio/video session experience (Article VII).
  'MediaSession',
  'ParticipantMediaState',
  // Feature 005 — screen sharing & visual collaboration (Article VII).
  'ScreenShareState',
  'ScreenShareGrant',
  'ScreenShareEvent',
  // Feature 006 — chat & message history (Article VII).
  'ChatChannel',
  'ChatPolicy',
  'ChatMessage',
  'ChatMessageRecipient',
  'ChatModerationEvent',
  // Feature 007 — breakout rooms & session segmentation (Article VII).
  'BreakoutSession',
  'BreakoutRoom',
  'BreakoutMembership',
  'BreakoutEvent',
  // Feature 008 — recording & playback (Article VII).
  'VmRecording',
  'RecordingAccessGrant',
  'RecordingAccessEvent',
  'RecordingLifecycleEvent',
  // Feature 010 — files & document workflow (Article VII).
  'File',
  'FileVersion',
  'FileAccessGrant',
  'FileUploadAuthorization',
  'FileAccessEvent',
  // Feature 011 — niche workflow templates (Article VII). The admin catalog /
  // clone / edit / read surfaces auto-scope through the request-scoped tenant
  // client; the resolver + the three meeting-keyed adapters use the org-claim-
  // scoped raw client (the 004/006/008/010 split).
  'MeetingTemplate',
  'MeetingRequiredStep',
  // Feature 012 — consent, notices & acknowledgments (Article VII). The admin policy
  // catalog/version surface + the consent-evidence read auto-scope through the
  // request-scoped tenant client; the join/recording/file/template gate evaluators use
  // the org-claim-scoped raw client (the 004/006/008/010/011 split).
  'ConsentPolicy',
  'ConsentPolicyVersion',
  'VmConsentRecord',
  // Feature 023 — verifiable parental consent + age-gating (Article VII). The admin ceremony
  // plane (declare age / start / verify) auto-scopes through the request-scoped tenant client;
  // the singleton MinorConsentGate reads both via the RAW global client scoping by
  // organizationId explicitly (the 012 evaluator split). SubjectAgeProfile is MUTABLE (an
  // idempotent upsert — no append-only trigger); GuardianConsentVerification is append-only +
  // state-guarded (no revert from VERIFIED, no delete — migrations-extra). Registering both
  // keeps the catalog complete + defends the request-scoped reads against a forgotten orgId.
  'SubjectAgeProfile',
  'GuardianConsentVerification',
  // Feature 013 — attendance & participation tracking (Article VII). The admin report /
  // override / export / certificate surfaces auto-scope through the request-scoped tenant
  // client; the derivation/segment-recorder/verdict-adapter/public-verify paths use the
  // raw global client (the 004/006/008/010/011/012 split — derivation is session-scoped,
  // the public verify is token-bounded by construction).
  'AttendanceSegment',
  'VmAttendanceRecord',
  'VmCertificate',
  'AttendanceExport',
  // Feature 014 — admin console (org settings, retention, legal hold). Each is
  // organizationId-scoped so every read/write goes through TenantPrismaService and
  // another org is NOT_FOUND by construction (Article VII / FR-030). The legal hold's
  // scopeId (a foreign meetingId/fileId) is resolved through the same tenant client,
  // so a foreign scope is unreachable.
  'OrgMeetingDefaults',
  'RetentionPolicy',
  'VmLegalHold',
  // Feature 015 — billing & subscriptions (Article VII). Each owned commercial model
  // is organizationId-scoped so every read/write through TenantPrismaService is tenant-
  // bounded and another org is NOT_FOUND by construction. `Plan` and `AddOn` are
  // platform-level reference catalogs (no organizationId) and are INTENTIONALLY EXCLUDED.
  // `ProcessedWebhookEvent` has a NULLABLE organizationId (an unmappable event is
  // recorded org-less) and is written via the org-claim-scoped raw client on the public
  // webhook path (the 004/006/008 split), so it too is excluded here.
  'Subscription',
  'VmSeatGrant',
  'SubscriptionAddOn',
  'Invoice',
  // Feature 016 — notifications & reminders (Article VII). Templates + the delivery log
  // are organizationId-scoped so admin reads/writes go through TenantPrismaService and
  // another org is NOT_FOUND by construction. The delivery adapters stamp organizationId
  // from the intent via the org-claim-scoped raw client (the 004/006/008 split); the
  // public webhook reconciles by providerMessageId → row → its org (never cross-tenant).
  'VmNotificationTemplate',
  'NotificationLog',
  // Feature 025 — multichannel notifications (SMS + WhatsApp, Article VII). The per-recipient
  // mobile contact + opt-in and the per-org channel policy are organizationId-scoped so the
  // admin opt-in/policy plane (REQUEST-scoped via TenantPrismaService) is tenant-bounded and a
  // foreign org/id is NOT_FOUND by construction. The DELIVERY-path resolver + channel-policy
  // services are SINGLETONS (sweeper-driven) and use the RAW global client scoping by
  // organizationId explicitly (the 016 delivery-adapter split). Registering both keeps the
  // catalog complete + defends the request-scoped reads against a forgotten orgId.
  'RecipientContact',
  'OrgChannelPolicy',
  // Feature 017 — branding & white-labeling (Article VII). Both models are
  // organizationId-scoped so every authenticated admin read/write goes through
  // TenantPrismaService and another org is NOT_FOUND by construction. The PUBLIC
  // serve/resolve paths (GET /branding/assets/:assetId, POST /branding/join/resolve)
  // use the raw global client and resolve the org from the opaque asset id / join
  // token (the 008/013 public-path split) — never from a client-supplied org id.
  'BrandingSettings',
  'BrandAsset',
  // Feature 018 — analytics & reporting (Article VII). AnalyticsDailyFact + AnalyticsExport
  // are organizationId-scoped so every request-scoped read/export through TenantPrismaService
  // is tenant-bounded and another org is unreachable by construction (FR-021/SC-010). The
  // cross-table REFRESH job uses the global PRISMA client (like the sweepers) and writes each
  // fact with its correct organizationId derived from the source row. `AnalyticsRefreshRun` is
  // org-agnostic (no organizationId — a single global refresh ledger) and is INTENTIONALLY
  // EXCLUDED; it is read by the request-scoped read service via the RAW client for the "as of"
  // timestamp only (never tenant-scoped, never exposed cross-tenant).
  'AnalyticsDailyFact',
  'AnalyticsExport',
  // Feature 019 — integrations (Article VII). The seven org-owned integration models
  // are organizationId-scoped so every human/admin read/write goes through
  // TenantPrismaService and another org is NOT_FOUND by construction (FR-026). The
  // machine-auth resolution path looks a credential up by keyId via the RAW client
  // (the auth boundary, like AuthGuard's session lookup) and thereafter scopes by the
  // credential's own org (the 004/006/008 public-path split). `ProcessedInboundEvent`
  // is NOT tenant-owned — it is a platform-level exactly-once ledger written from the
  // @Public() inbound path with the org resolved via the stored connection ref, never
  // client-asserted (the billing ProcessedWebhookEvent precedent) — INTENTIONALLY EXCLUDED.
  'MachineCredential',
  'WebhookSubscription',
  'VmWebhookDelivery',
  'WebhookDeliveryAttempt',
  'CalendarConnection',
  'CalendarSyncMapping',
  'Connector',
  // `InvoiceLineItem` has NO organizationId (keyed by invoiceId) — it is written with
  // its Invoice in the issuing transaction and read via the Invoice relation, so it is
  // INTENTIONALLY EXCLUDED (adding it would inject a non-existent column).
  'PaymentMethodRef',
  // Feature 021 — data-principal rights portal (Article VII). Both models are
  // organizationId-scoped so every admin list/get/lifecycle write goes through
  // TenantPrismaService and a foreign org/id is NOT_FOUND by construction (tenant
  // isolation). The overdue sweeper uses the RAW global client (the sweeper precedent —
  // it claims due rows across orgs and stamps each with its own organizationId).
  'DataPrincipalRightsRequest',
  'DataPrincipalRightsTransition',
  // Feature 022 — personal-data breach notification (Article VII). Both the mutable
  // incident + its append-only per-dispatch evidence ledger are organizationId-scoped so
  // every admin list/get/lifecycle write through TenantPrismaService is tenant-bounded and
  // a foreign org/id is NOT_FOUND by construction. The breach SERVICES are singletons (they
  // are consumed by the notification dispatcher) and use the RAW client, scoping by
  // organizationId explicitly — registering here keeps the catalog complete + defends the
  // request-scoped reads against a forgotten orgId.
  'BreachIncident',
  'BreachNotification',
  // Feature 024 — GST-compliant invoicing (Article VII). The mutable per-org GST profile +
  // the gap-free sequence counters + the append-only credit notes + the append-only e-invoice
  // IRNs are all organizationId-scoped so every request-scoped admin read/write through
  // TenantPrismaService is tenant-bounded and a foreign org/id is NOT_FOUND by construction.
  // The non-request-scoped InvoiceIssuer / GstInvoicingService write Invoice / InvoiceSequence /
  // CreditNote / InvoiceIrn via the caller's RAW transaction client, scoping by organizationId
  // explicitly (they run inside the sweeper/webhook, outside any HTTP request) — the billing
  // ProcessedWebhookEvent / sweeper precedent. Registering here keeps the catalog complete +
  // defends the request-scoped reads against a forgotten orgId. `CreditNoteLineItem` has NO
  // organizationId (keyed by creditNoteId, written with its CreditNote in the issuing
  // transaction and read via the relation — the InvoiceLineItem precedent) → INTENTIONALLY
  // EXCLUDED (adding it would inject a non-existent column).
  'BillingGstProfile',
  'InvoiceSequence',
  'CreditNote',
  'InvoiceIrn',
  // Feature 026 — versioned legal agreements + Trust Center (Article VII). The mutable
  // agreement + its immutable versions + the APPEND-ONLY org acceptance trail are all
  // organizationId-scoped so every request-scoped admin read/write through TenantPrismaService
  // is tenant-bounded and a foreign org/id is NOT_FOUND by construction. The @Public Trust-
  // Center read path uses the RAW global client scoping by the path orgId explicitly (the
  // branding-public split — a public route has no actor/membership), so it is NOT reached
  // through the tenant client. Registering all three keeps the catalog complete + defends the
  // request-scoped admin reads against a forgotten orgId.
  'LegalAgreement',
  'LegalAgreementVersion',
  'LegalAgreementAcceptance',
  // Feature 027 — in-meeting moderation controls (Article VII). The append-only abuse-report
  // evidence + its review history, and the mutable hand-raise queue + its append-only event
  // trail, are all organizationId-scoped so the request-scoped staff abuse-review plane
  // (TenantPrismaService) is tenant-bounded and a foreign org/id is NOT_FOUND by construction.
  // The @Public participant surfaces (file report / raise-lower hand / force-mute / eject) run
  // OUTSIDE any HTTP member request and use the RAW global client scoping by the session
  // token's org claim explicitly (the 004/005 media split — a guest has no membership).
  // Registering all four keeps the catalog complete + defends the request-scoped reads against
  // a forgotten orgId.
  'VmAbuseReport',
  'AbuseReportEvent',
  'HandRaiseRequest',
  'HandRaiseEvent',
  // Feature 028 — meeting access hardening (Article VII). The mutable per-meeting passcode +
  // the mutable per-invitee binding, and the APPEND-ONLY host-grant ledger + the APPEND-ONLY
  // re-proof ledger, are all organizationId-scoped so the request-scoped admin access plane
  // (TenantPrismaService — @RequirePermission('meeting:update'/'meeting:read')) is tenant-bounded
  // and a foreign org/id is NOT_FOUND by construction. The @Public host-grant promote/transfer
  // surface ("/session/:meetingId/host") and the verify()/tryReadmission() gates run OUTSIDE any
  // HTTP member request and use the RAW global client scoping by the session/link token's org
  // claim explicitly (the 004/005/027 media split — a guest has no membership). Registering all
  // four keeps the catalog complete + defends the request-scoped reads against a forgotten orgId.
  'MeetingPasscode',
  'MeetingInvitee',
  'MeetingHostGrant',
  'ProcessedReproof',
  // Feature 029 — verified party/witness identity (Article VII). The APPEND-ONLY +
  // state-guarded identity-verification ledger is organizationId-scoped so the
  // request-scoped admin read plane (TenantPrismaService — @RequirePermission('consent:read'))
  // is tenant-bounded and a foreign org/id is NOT_FOUND by construction. The @Public verify
  // surface + both gate adapters (the media join NO-ADMIT gate + the host required-step
  // verdict) run OUTSIDE any HTTP member request and use the RAW global client scoping by the
  // session token's / meeting's org claim explicitly (the 004/005/012/027/028 media split — a
  // guest has no membership). Registering it keeps the catalog complete + defends the
  // request-scoped admin read against a forgotten orgId.
  'IdentityVerification',
  // Feature 030 — tele-law privilege & evidence (Article VII). The MUTABLE privilege
  // intervals + their APPEND-ONLY event ledger, and the MUTABLE sealed-session construct +
  // its APPEND-ONLY access ledger, are all organizationId-scoped so the request-scoped admin
  // read plane (TenantPrismaService — @RequirePermission('recording:read')) is tenant-bounded
  // and a foreign org/id is NOT_FOUND by construction. The @Public host mark/seal surface +
  // the manifest serve path run OUTSIDE any HTTP member request and use the RAW global client
  // scoping by the session token's org claim explicitly (the 004/005/008/027/028/029 media
  // split — a guest/host token has no membership). Registering all four keeps the catalog
  // complete + defends the request-scoped admin reads against a forgotten orgId.
  'RecordingPrivilegeInterval',
  'PrivilegeIntervalEvent',
  'SealedSession',
  'SealedSessionAccessEvent',
  // Feature 031 — tele-therapy crisis safety (Article VII). The MUTABLE per-(meeting, subject)
  // safety context (an idempotent upsert — no append-only trigger) + the APPEND-ONLY crisis-event
  // evidence ledger are organizationId-scoped so the request-scoped admin safety-register read
  // plane (TenantPrismaService — @RequirePermission('consent:read')) is tenant-bounded and a
  // foreign org/id is NOT_FOUND by construction. The @Public capture surface + the escalation
  // service run OUTSIDE any HTTP member request and use the RAW global client scoping by the
  // session token's org claim explicitly (the 004/005/012/027/028/029/030 media split — a
  // guest/host token has no membership). Registering both keeps the catalog complete + defends
  // the request-scoped admin read against a forgotten orgId.
  'PatientSafetyContext',
  'CrisisEvent',
  // Feature 032 — enterprise SSO + SCIM (Article VII). The domain-bound SSO connection +
  // its group→role mappings + the SCIM-provisioned users + the APPEND-ONLY per-login
  // evidence ledger are all organizationId-scoped so the request-scoped admin config plane
  // (TenantPrismaService — @RequirePermission('integration:read'/'integration:manage')) is
  // tenant-bounded and a foreign org/id is NOT_FOUND by construction. The @Public SSO-login
  // (/auth/sso/*) + SCIM (/scim/v2/*) surfaces run OUTSIDE any HTTP member request and use the
  // RAW global client scoping by the resolved-connection's org explicitly (the 019 machine-auth
  // public-path split — a SCIM bearer / assertion has no membership). Registering all four keeps
  // the catalog complete + defends the request-scoped admin reads against a forgotten orgId.
  'SsoConnection',
  'SsoGroupRoleMapping',
  'ScimUser',
  'SsoLoginEvent',
  // Feature 033 — AI consent & transcription (Article VII). The MUTABLE transcription
  // session + summary and the APPEND-ONLY transcription-event evidence ledger are all
  // organizationId-scoped so the request-scoped admin read plane (TenantPrismaService —
  // @RequirePermission('consent:read')) is tenant-bounded and a foreign org/id is NOT_FOUND
  // by construction. The @Public session surface (start/stop/summary/state) + the retention
  // sweeper run OUTSIDE any HTTP member request and use the RAW global client scoping by the
  // session token's / claimed org explicitly (the 004/005/008/012/030/031 media + sweeper
  // split — a guest/host token has no membership). Registering all three keeps the catalog
  // complete + defends the request-scoped admin reads against a forgotten orgId.
  'AiTranscriptionSession',
  'AiTranscriptionEvent',
  'AiSummary',
  // Feature 034 — public booking + client payment COLLECTION (Article VII). The MUTABLE
  // bookable page + availability slots + bookings + waitlist + the SEPARATE
  // client→practitioner payment ledger are all organizationId-scoped so the request-scoped
  // admin read/write plane (TenantPrismaService — @RequirePermission('booking:read'|
  // 'booking:manage'); HOST own-scope) is tenant-bounded and a foreign org/id is NOT_FOUND by
  // construction. The @Public booking surface (GET /booking/:slug, reserve, waitlist) + the
  // singleton webhook service run OUTSIDE any HTTP member request and use the RAW global
  // client, resolving the org FROM the path slug / the mapped BookingPayment (the
  // 004/005/008/015/030/031 public-path split). `ProcessedBookingWebhookEvent` is the
  // SEPARATE exactly-once collection-webhook ledger written via that raw client on the public
  // webhook path (the billing ProcessedWebhookEvent precedent) — INTENTIONALLY EXCLUDED.
  'BookablePage',
  'AvailabilitySlot',
  'Booking',
  'WaitlistEntry',
  'BookingPayment',
  // Feature 035 — tele-therapy clinical documentation (Article VII). The MUTABLE clinical
  // record + the APPEND-ONLY versioned note ledger + the APPEND-ONLY access-event ledger are
  // all organizationId-scoped so the @OrgScoped admin plane (TenantPrismaService —
  // @RequirePermission('consent:read'|'consent:manage'); body read default-deny at the service
  // layer) is tenant-bounded and a foreign org/id is NOT_FOUND by construction (INV-3). There is
  // NO @Public participant plane (clinical records are practitioner-authored). The retention
  // sweeper runs OUTSIDE any HTTP request and uses the RAW global client scoping by organizationId
  // explicitly (the 008/033 sweeper precedent — it claims due rows across orgs and stamps each
  // with its own org). The free-text bodies live encrypted-at-rest in the object store, NEVER in
  // Postgres. Registering all three keeps the catalog complete + forces tenant scoping on every
  // request-scoped read/write.
  'ClinicalRecord',
  'ClinicalNoteVersion',
  'ClinicalAccessEvent',
  // Feature 036 — tele-law matter / case management (Article VII). The MUTABLE matter + its
  // MUTABLE polymorphic links + the gap-free per-(org,year) reference counter, and the APPEND-ONLY
  // exhibit-introduction ledger + the APPEND-ONLY §65B recording-certification ledger, are all
  // organizationId-scoped so the @OrgScoped admin plane (TenantPrismaService —
  // @RequirePermission('matter:read'|'matter:manage')) is tenant-bounded and a foreign org/id is
  // NOT_FOUND by construction (US4/SC-004). There is NO @Public plane (matters are staff-authored).
  // Link targets (meetings/recordings/files/sessions) are ownership-verified THROUGH the tenant
  // client (a foreign target is invisible → 404). The bulk legal-hold REUSES the 014
  // LegalHoldsService (no new mechanism). Registering all five keeps the catalog complete + forces
  // tenant scoping on every request-scoped read/write.
  'Matter',
  'MatterSequence',
  'MatterLink',
  'Exhibit',
  'RecordingCertification',
  // Feature 037 — EDUCATION courses, cohorts & enrollment (Article VII). The MUTABLE Course
  // curriculum shell + the MUTABLE Cohort run + its CohortSession links + the MUTABLE
  // capacity-bounded Enrollment roster + the APPEND-ONLY attendance-DERIVED CohortCompletion
  // ledger are all organizationId-scoped so the @OrgScoped admin plane (TenantPrismaService —
  // @RequirePermission('course:read'|'course:manage'); HOST own-scope via Cohort.instructorAccountId)
  // is tenant-bounded and a foreign org/id is NOT_FOUND by construction (FR-007/FR-008). There is
  // NO @Public plane (courses are staff-managed). Cohort sessions are 002 meetings minted via the
  // SINGLETON JoinLinksService outside request scope (the booking minter precedent); the completion
  // derivation reads 013 attendance via the RAW global client scoping by organizationId explicitly
  // (the attendance derivation is session-scoped — the 013 split). Registering all five keeps the
  // catalog complete + forces tenant scoping on every request-scoped read/write.
  'VmCourse',
  'Cohort',
  'CohortSession',
  'VmEnrollment',
  'CohortCompletion',
  // Feature 038 — in-session engagement (polls/quizzes, Q&A, reactions). The MUTABLE
  // Poll lifecycle + its PollOption set + the MUTABLE QaQuestion + the MUTABLE
  // ReactionWindow aggregate, and the APPEND-ONLY PollVote + QaUpvote ledgers, are all
  // organizationId-scoped so the request-scoped staff read plane (TenantPrismaService —
  // @RequirePermission('engagement:manage')) is tenant-bounded and a foreign org/id is
  // NOT_FOUND by construction (FR-007). The @Public participant/host surfaces (open/close
  // a poll, vote, ask/upvote/answer a question, react) run OUTSIDE any HTTP member request
  // and use the RAW global client scoping by the session token's org claim explicitly (the
  // 004/005/027 media split — a guest/host token has no membership). Registering all six
  // keeps the catalog complete + forces tenant scoping on every request-scoped read.
  'Poll',
  'PollOption',
  'PollVote',
  'QaQuestion',
  'QaUpvote',
  'ReactionWindow',
  // Feature 039 — vertical interop exports + data import (Article VII). The MUTABLE export-job +
  // import-job lifecycle records and the APPEND-ONLY per-row import-outcome ledger are all
  // organizationId-scoped so the @OrgScoped admin plane (TenantPrismaService —
  // @RequirePermission('interop:read'|'interop:manage')) is tenant-bounded and a foreign org/id is
  // NOT_FOUND by construction (FR-001/FR-011). There is NO @Public plane (interop is admin-only).
  // The import APPLY calls the REQUEST-scoped InvitationsService/GuestsService/CoursesAdminService
  // within the same request (the existing identity flows, never a raw account insert — FR-009). The
  // export artifact bytes live encrypted-at-rest in the object store, NEVER in Postgres.
  // Registering all three keeps the catalog complete + forces tenant scoping on every
  // request-scoped read/write.
  'InteropExportJob',
  'InteropImportJob',
  'InteropImportRow',
  // Feature 040 — monetization depth (multi-currency + usage metering + COGS + dunning +
  // coupons). The APPEND-ONLY MeteredUsage facts + the DERIVED per-org CogsDailyFact read-model +
  // the server-authoritative DunningSchedule + the APPEND-ONLY CouponRedemption ledger are all
  // organizationId-scoped so every request-scoped read through TenantPrismaService is tenant-
  // bounded and a foreign org/id is NOT_FOUND by construction (FR-008). The metering / COGS /
  // dunning SWEEPERS run OUTSIDE any HTTP request and use the RAW global client scoping by
  // organizationId explicitly (the 018 analytics-refresh + 015 billing sweeper precedent — they
  // claim due rows across orgs and stamp each with its own org). `Coupon`, `CostRate` are
  // platform-level reference catalogs (no organizationId) — INTENTIONALLY EXCLUDED (the Plan/AddOn
  // precedent); redeeming + reading the catalog uses the raw client, the per-org guard is the
  // CouponRedemption @@unique. Registering the four org-owned models keeps the catalog complete +
  // defends the request-scoped reads against a forgotten orgId.
  'MeteredUsage',
  'CogsDailyFact',
  'DunningSchedule',
  'VmCouponRedemption',
  // Feature 009 — audit hash chain. `AuditEvent` is ALREADY registered above
  // (001) — its new chain columns ride that registration. `AuditChainHead` is
  // INTENTIONALLY EXCLUDED: it is recorder-only infrastructure addressed by
  // `chainKey` under the per-chain advisory lock and is NEVER read through a
  // tenant client (data-model §2). Do NOT add it here — it has no organizationId
  // and is keyed by the event's own chain, so it cannot be tenant-scoped.
]);

/**
 * Thrown when a caller explicitly addresses a different organization through
 * a tenant-scoped client — a programming error that must never reach users.
 */
export class TenantIsolationError extends Error {
  constructor(model: string, operation: string) {
    super(
      `Tenant isolation violation: ${model}.${operation} attempted to address another organization`,
    );
    this.name = 'TenantIsolationError';
  }
}

type AnyArgs = Record<string, unknown>;

function readOrgId(container: AnyArgs | undefined): string | undefined {
  if (container === undefined) return undefined;
  const raw = container['organizationId'];
  if (typeof raw === 'string') return raw;
  if (raw !== null && typeof raw === 'object') {
    const eq = (raw as AnyArgs)['equals'];
    if (typeof eq === 'string') return eq;
  }
  return undefined;
}

function readRelationOrgId(container: AnyArgs | undefined): string | undefined {
  if (container === undefined) return undefined;
  const relation = container['organization'];
  if (relation === null || typeof relation !== 'object') return undefined;
  const connect = (relation as AnyArgs)['connect'];
  if (connect === null || typeof connect !== 'object') return undefined;
  const id = (connect as AnyArgs)['id'];
  return typeof id === 'string' ? id : undefined;
}

function scopeWhere(
  model: string,
  operation: string,
  where: AnyArgs | undefined,
  organizationId: string,
): AnyArgs {
  const explicit = readOrgId(where);
  if (explicit !== undefined && explicit !== organizationId) {
    throw new TenantIsolationError(model, operation);
  }
  return { ...(where ?? {}), organizationId };
}

/**
 * Per-model relation fields whose TARGET is itself a tenant-owned model — derived from the Prisma DMMF
 * (the `organization` back-relation is excluded; scopeData handles it). A NESTED write into one of these
 * through the tenant client would create an org-owned row that scopeData never sees — i.e. UNSCOPED
 * (review: scopeArgs scopes only the top level). We FORBID such nested writes (fail-closed) rather than
 * silently leak; the caller must write the child explicitly through the tenant client.
 */
const NESTED_TENANT_WRITE_FIELDS: ReadonlyMap<string, ReadonlySet<string>> = (() => {
  const map = new Map<string, Set<string>>();
  for (const m of Prisma.dmmf.datamodel.models) {
    const fields = new Set<string>();
    for (const f of m.fields) {
      if (f.kind === 'object' && f.name !== 'organization' && TENANT_OWNED_MODELS.has(f.type)) {
        fields.add(f.name);
      }
    }
    if (fields.size > 0) map.set(m.name, fields);
  }
  return map;
})();

/** Nested-write operators that CREATE a row (and would thus create an unscoped tenant-owned row). */
const NESTED_WRITE_OPERATORS = ['create', 'createMany', 'connectOrCreate', 'upsert'] as const;

/** Throw if `data` nests a row-creating write into a tenant-owned relation (it would escape scoping). */
function assertNoNestedTenantWrite(model: string, operation: string, data: AnyArgs): void {
  const relationFields = NESTED_TENANT_WRITE_FIELDS.get(model);
  if (relationFields === undefined) return;
  for (const field of relationFields) {
    const value = data[field];
    if (value === null || typeof value !== 'object') continue;
    if (NESTED_WRITE_OPERATORS.some((op) => op in (value as AnyArgs))) {
      throw new TenantIsolationError(
        model,
        `${operation} (nested write into tenant-owned relation "${field}")`,
      );
    }
  }
}

function scopeData(
  model: string,
  operation: string,
  data: AnyArgs,
  organizationId: string,
): AnyArgs {
  assertNoNestedTenantWrite(model, operation, data);
  const explicit = readOrgId(data);
  if (explicit !== undefined && explicit !== organizationId) {
    throw new TenantIsolationError(model, operation);
  }
  const relationOrg = readRelationOrgId(data);
  if (relationOrg !== undefined && relationOrg !== organizationId) {
    throw new TenantIsolationError(model, operation);
  }
  if (relationOrg !== undefined) {
    // Caller used the relation form for the right org — leave it untouched.
    return data;
  }
  return { ...data, organizationId };
}

/** Update payloads must never move a row to another organization. */
function assertUpdateData(
  model: string,
  operation: string,
  data: AnyArgs | undefined,
  organizationId: string,
): void {
  if (data === undefined) return;
  assertNoNestedTenantWrite(model, operation, data);
  const raw = data['organizationId'];
  const explicit =
    typeof raw === 'string'
      ? raw
      : raw !== null && typeof raw === 'object'
        ? (() => {
            const set = (raw as AnyArgs)['set'];
            return typeof set === 'string' ? set : undefined;
          })()
        : undefined;
  if (explicit !== undefined && explicit !== organizationId) {
    throw new TenantIsolationError(model, operation);
  }
  const relationOrg = readRelationOrgId(data);
  if (relationOrg !== undefined && relationOrg !== organizationId) {
    throw new TenantIsolationError(model, operation);
  }
}

const WHERE_OPERATIONS = new Set<string>([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'update',
  'updateMany',
  'updateManyAndReturn',
  'upsert',
  'delete',
  'deleteMany',
  'aggregate',
  'count',
  'groupBy',
]);

const CREATE_OPERATIONS = new Set<string>(['create', 'createMany', 'createManyAndReturn']);

function scopeArgs(
  model: string,
  operation: string,
  args: AnyArgs,
  organizationId: string,
): AnyArgs {
  const scoped: AnyArgs = { ...args };

  if (WHERE_OPERATIONS.has(operation)) {
    scoped['where'] = scopeWhere(
      model,
      operation,
      scoped['where'] as AnyArgs | undefined,
      organizationId,
    );
  }

  if (CREATE_OPERATIONS.has(operation)) {
    const data = scoped['data'];
    if (Array.isArray(data)) {
      scoped['data'] = data.map((row) =>
        scopeData(model, operation, row as AnyArgs, organizationId),
      );
    } else if (data !== null && typeof data === 'object') {
      scoped['data'] = scopeData(model, operation, data as AnyArgs, organizationId);
    }
  }

  if (operation === 'update' || operation === 'updateMany' || operation === 'updateManyAndReturn') {
    assertUpdateData(model, operation, scoped['data'] as AnyArgs | undefined, organizationId);
  }

  if (operation === 'upsert') {
    const create = scoped['create'];
    if (create !== null && typeof create === 'object') {
      scoped['create'] = scopeData(model, operation, create as AnyArgs, organizationId);
    }
    assertUpdateData(model, operation, scoped['update'] as AnyArgs | undefined, organizationId);
  }

  return scoped;
}

/**
 * Wraps a PrismaClient so every operation against a tenant-owned model is
 * forcibly scoped to `organizationId`:
 *
 * - reads/updates/deletes get `organizationId` injected into `where`
 *   (top-level AND — nested OR blocks cannot escape the tenant);
 * - creates get `organizationId` injected into `data`;
 * - explicitly addressing a different organization throws
 *   {@link TenantIsolationError}.
 *
 * Handlers and services in the API receive this client from the guard chain
 * and never see the raw client for tenant models (research R9, Article VII).
 */
export function createTenantClient(prisma: PrismaClient, organizationId: string) {
  return prisma.$extends({
    name: 'tenant-scope',
    query: {
      $allModels: {
        $allOperations({ model, operation, args, query }) {
          if (!TENANT_OWNED_MODELS.has(model)) {
            return query(args);
          }
          return query(
            scopeArgs(model, operation, args as unknown as AnyArgs, organizationId) as typeof args,
          );
        },
      },
    },
  });
}

export type TenantClient = ReturnType<typeof createTenantClient>;
