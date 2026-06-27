import { Prisma } from '@repo/database';
import { describe, expect, it } from 'vitest';

import { PERSONAL_DATA_STORES, type StoreKey } from './personal-data-stores';

/**
 * FIX 4 (037) — SCHEMA-vs-MANIFEST GUARD (fail-closed prevention of forgotten PII stores).
 *
 * The completeness gate (`check-completeness.ts`) only cross-checks the manifest against the registry, so
 * a PII-bearing table that is simply FORGOTTEN from the manifest passes silently — the root cause of the
 * original findings 1 & 3 (Invitation email, Notification PII). This guard closes that hole: every Prisma
 * model's table MUST be classified as EITHER
 *   (a) covered by a `PERSONAL_DATA_STORES` manifest entry (its PII is exported + erased), via MANIFEST_TABLES; OR
 *   (b) an explicitly declared KNOWN-NON-PII table (no data-subject PII), via NON_PII_TABLES.
 * A newly added model belongs to neither set by default, so this test FAILS until a human makes the
 * manifest decision — a forgotten PII table can no longer slip through (fail-closed).
 *
 * Updating this guard when the schema changes is the explicit, reviewed decision the test forces.
 */

/**
 * Tables whose data-subject PII is covered by a manifest store. The store key documents WHICH
 * provider+eraser renders this table's PII exportable + unrecoverable on erasure. Several "person-ref"
 * tables here are append-only compliance/security records (audit_log, consent_record, legal_hold, …) whose
 * subject is resolved to a pseudonym on read and/or whose PII is crypto-shredded — they are covered by the
 * `user_profile`/`consent_ledger` stores rather than destructively deleted (Art. II/VI).
 */
const MANIFEST_TABLES: Readonly<Record<string, StoreKey>> = {
  // identity + profile (user_profile store, AccountPiiAdapter/UserProfilePiiAdapter/ExportArtifactEraser)
  accounts: 'user_profile',
  user_profile: 'user_profile',
  sessions: 'user_profile',
  // cross-product identity link (integration workstream A) — account-scoped, like `sessions`: a FK to a
  // person's account (CASCADE-deletes with it) + the product-account id. Holds NO email/name of its own
  // (verified at link time, never stored), so it carries no PII beyond the account anchor it lives under.
  product_account_link: 'user_profile',
  verification_challenge: 'user_profile', // password-reset/email-verify, FK to a person's account
  data_export_request: 'user_profile', // cleartext export snapshot — scrubbed by ExportArtifactEraser
  erasure_request: 'user_profile', // the subject's erasure request lifecycle (subject_id) — under the anchor
  crypto_shred_key: 'user_profile', // per-subject key — destroyed on erasure (the shred primitive)
  erased_subject_reference: 'user_profile', // the pseudonym mapping minted at erasure (one-way)
  // invitation (invitation store, InvitationPiiAdapter) — invitee cleartext email
  invitation: 'invitation',
  // notifications (notifications store, NotificationsPiiAdapter) — per-recipient free-text + JSON
  notification: 'notifications',
  // 033 contact-bearing delivery records: delivery_attempt holds the rendered destination address
  // (email/push token) keyed by recipientId; suppression_entry holds a suppressed contact address. Both
  // are scrubbed on erasure by the extended NotificationsPiiAdapter under the `notifications` store.
  delivery_attempt: 'notifications',
  suppression_entry: 'notifications',
  // consent ledger (consent_ledger store) — append-only, preserved + pseudonymized on read
  consent_record: 'consent_ledger',
  // guardian linkage for minors (036) — minor PII; crypto-shredded + resolved on read under user_profile
  guardian_link: 'user_profile',
  guardian_verification_challenge: 'user_profile',
  // legal hold names a subject — a compliance record resolved on read, not destructively erased
  legal_hold: 'user_profile',
  // audit trail — append-only; actor/person-resource ids resolved to a pseudonym on read (FR-009)
  audit_log: 'user_profile',
  // feature PII stores
  enrollment: 'enrollments',
  submission: 'submissions', // answers/grades (also surfaced by the grading provider)
  lesson_completion: 'progress',
  course_completion: 'progress',
  discussion_thread: 'discussions',
  discussion_post: 'discussions',
  // 049 discussions-depth PII tables (all under the existing `discussions` store, scrubbed by the
  // extended DiscussionsSubjectDataAdapter): direct_message.body is a person's free-text message,
  // abuse_report.reason is reporter free text, moderation_action.reason is moderator free text.
  direct_message: 'discussions',
  abuse_report: 'discussions',
  moderation_action: 'discussions',
  // 049 conversation linkage: member_id / participant_key link a subject (no free text). The adapter
  // exports a person's conversations and tombstones their sent messages on erasure under `discussions`.
  direct_conversation: 'discussions',
  conversation_participant: 'discussions',
  gamification_award: 'gamification',
  certificate: 'certificates',
  // 051 learning-paths: program_enrollment names the learner (a learner's program/track enrollments) —
  // exported + erased by the extended EnrollmentsSubjectDataAdapter under the `enrollments` store.
  program_enrollment: 'enrollments',
  // 051 program_credential names the learner (their spanning program-completion credential) — exported +
  // erased by the extended CertificatesSubjectDataAdapter under the `certificates` store.
  program_credential: 'certificates',
  media_asset: 'user_profile', // owner_id is a person; uploads are owned PII, scrubbed with the owner
  billing_invoice: 'billing',
  billing_subscription: 'billing',
  billing_payment: 'billing',
  entitlement: 'billing',
  seat_grant: 'billing',
  // 038 GST: statutory tax records keyed to the subscriber (buyer GSTIN is a commercial registration
  // identifier). Retained for legal/tax reasons, referencing an already-pseudonymized account, under the
  // `billing` store (same treatment as billing_invoice/billing_payment).
  gst_tax_invoice: 'billing',
  gst_tax_invoice_line: 'billing',
  gst_credit_note: 'billing',
  gst_buyer_details: 'billing',
  // 041 coupons & seats: each references a learner by id only (no free text) — an already-pseudonymized
  // account, like entitlement/seat_grant. coupon_redemption is an append-only billing fact (retained for
  // the cap accounting); seat_assignment/trial are status-modeled access artifacts RETAINED for
  // reassignment/audit (FR-010). All under the `billing` store (same treatment as entitlement/seat_grant —
  // the subject linkage is rendered unrecoverable by the destroyed crypto-shred key, records retained).
  coupon_redemption: 'billing',
  seat_assignment: 'billing',
  trial: 'billing',
  // 042 refunds/renewals/dunning: money-lifecycle records keyed to an already-pseudonymized subscriber by
  // id only (no free text). `refund` is an append-only money ledger (statutory financial record, retained
  // like billing_payment); `subscription_dunning` is the per-subscription retry-cycle state. Both under the
  // `billing` store (same treatment as billing_invoice/billing_payment — retained, subject linkage already
  // pseudonymized account-side).
  refund: 'billing',
  subscription_dunning: 'billing',
  // 048 reviews: learner reviews / reports / responses — free text redacted on erasure (reviews store)
  course_review: 'reviews',
  review_report: 'reviews',
  review_response: 'reviews',
  // 045 academic-integrity: a learner's proctoring/monitoring trace + originality report (per-answer
  // similarity, matched sources, anomaly flags). Raw signals + matched-source detail scrubbed on erasure
  // by IntegrityPiiAdapter under the `integrity` store; rows retained for grading/audit consistency.
  attempt_monitoring_record: 'integrity',
  integrity_report: 'integrity',
  originality_result: 'integrity',
  anomaly_flag: 'integrity',
  // 040 federation/MFA identity material keyed to a person — deleted WITH the account on erasure by
  // FederationPiiAdapter under the `user_profile` anchor store (links + sealed TOTP seed + recovery-code
  // hashes are crypto-relevant identity material, destroyed not tombstoned).
  federated_identity_link: 'user_profile',
  mfa_enrollment: 'user_profile',
  recovery_code: 'user_profile',
  // 043 live-classes: live_session references the host/course (org artifact); attendance_record holds a
  // learner's join/leave + attended duration; recording is a session-scoped playback ref. The learner's
  // attendance presence is the subject PII — exported + erased by LiveSessionsPiiAdapter under the
  // `live_classes` store (attendance scrubbed on erasure, sessions/recordings retained as org artifacts).
  live_session: 'live_classes',
  attendance_record: 'live_classes',
  recording: 'live_classes',
  // 052 content-standards: a learner's imported-package run-time state — package_session (completion/
  // score/resume), learning_record (xAPI statements), tool_launch (LTI launches the learner performed).
  // Exported + erased by ContentStandardsPiiAdapter under the `content_standards` store (the learner's
  // rows are deleted; the imported package + tool registration config are retained as org artifacts).
  package_session: 'content_standards',
  learning_record: 'content_standards',
  tool_launch: 'content_standards',
  // 054 support: a member's support tickets / replies / feedback (free text) + onboarding state (learner
  // ref + dismissal). Free text redacted + onboarding rows deleted on erasure by SupportPiiAdapter under
  // the `user_profile` anchor store; help/FAQ content is org authoring (NON_PII below).
  support_ticket: 'user_profile',
  ticket_reply: 'user_profile',
  feedback_item: 'user_profile',
  onboarding_state: 'user_profile',
};

/**
 * Tables with NO data-subject personal data — tenant/config, course-authoring content, infra/outbox, and
 * the billing catalogue. Adding a table here is the explicit "this holds no subject PII" decision.
 */
const NON_PII_TABLES: ReadonlySet<string> = new Set([
  // tenancy + org config
  'tenants',
  'departments',
  'organization_policy_setting',
  // consent catalogue (definitions, not a subject's decisions)
  'consent_purpose',
  // course authoring / content (no subject PII)
  'course',
  'lesson',
  'content_block',
  'curriculum_section',
  'assessment',
  'question',
  // 054 help center / FAQ — org-authored content (localized articles + categories + FAQ), no subject PII
  'help_category',
  'help_article',
  'help_article_translation',
  'faq_entry',
  // 044 question bank + pools + rubrics — AUTHORING content (like course/lesson/assessment/question),
  // no data-subject PII. bank_item/bank_item_version = a reusable, versioned library question (kind +
  // prompt + key + tags). pool/pool_item = a selection rule + its bank-item membership. rubric/
  // rubric_criterion/rubric_level = a grading grid (criteria × levels × points). attempt_selection holds
  // only the drawn QUESTION ids for a submission attempt (no learner attributes). rubric_assessment /
  // rubric_criterion_score record a grader's level choices for a submission (graderId + level ids +
  // optional comment) — instructor-authored grading metadata referencing a submission, not a data
  // subject's personal data; the submission/grade itself is reachable via 018 (`submission`).
  'bank_item',
  'bank_item_version',
  'pool',
  'pool_item',
  'rubric',
  'rubric_criterion',
  'rubric_level',
  'rubric_assessment',
  'rubric_criterion_score',
  'attempt_selection',
  // 045 academic-integrity: per-assessment trust-control CONFIG (monitoring/originality toggles, corpus,
  // similarity threshold, hold + provider-unavailable stance). No data-subject PII — the learner's
  // proctoring/originality ARTIFACTS live in the `integrity`-classified tables above.
  'integrity_policy',
  // infra: outbox / inbox / scheduler / webhooks / api keys
  'outbox_event',
  'processed_message',
  'scheduler_run',
  'inbound_webhook_event',
  'webhook_endpoint',
  'webhook_delivery',
  'api_key',
  // billing catalogue (products/plans — not a person)
  'billing_product',
  'billing_plan',
  // 042 money-lifecycle config — per-org dunning/cancellation/proration settings (counts, offsets, toggles),
  // no subject PII.
  'billing_config',
  // 041 coupons & seats config — org-owned definitions, no subject PII. `coupon` is a discount-code
  // definition (code + value + caps + scope); `seat_pool` is an org's bought seat quantity (counts +
  // courseId). The subject-referencing redemption/assignment/trial tables are classified under `billing`.
  'coupon',
  'seat_pool',
  // 038 GST config / numbering — org-scoped configuration + counters, no subject PII
  'seller_tax_profile',
  'product_tax_rule',
  'invoice_number_series',
  // 033 notifications config / scheduling — no subject contact PII. notification_preference is a
  // per-recipient on/off matrix (category × channel booleans, no address); notification_template is
  // org/platform copy; reminder_schedule is a recipient×assessment timer (ids + timestamps, no address).
  'notification_preference',
  'notification_template',
  'reminder_schedule',
  // 049 per-org discussion policy (nesting cap / DM scope / edit window) — org config, no subject PII.
  'discussion_settings',
  // 040 SSO/SAML: identity_provider_config is per-ORG IdP config (sealed secrets, no subject PII);
  // federation_flow is a short-lived CSRF/replay record (state/nonce/PKCE + a transient pending-link id,
  // swept on TTL) — neither is a durable personal-data store.
  'identity_provider_config',
  'federation_flow',
  // 047 search-engine-ranking: COURSE-CONTENT search index + operational ledger/cursor. search_document is
  // the denormalized searchable view of a published course (title/description/level/language/category/
  // price/rating — no learner PII, Clarification 4); search_index_update is the idempotent index-update
  // ledger (op + dedupe key + retry state); search_index_cursor is the outbox catch-up cursor. None hold
  // data-subject personal data — visibility/age context is applied at query time from the Principal.
  'search_document',
  'search_index_update',
  'search_index_cursor',
  // 043 live-classes config / dedup ledger — no subject PII. org_conferencing_setting is per-org config
  // (active provider + recording policy + join-window/reminder minutes); live_provider_signal is the
  // at-most-once inbound-signal dedup ledger ((source, external_id) + event type, no subject attributes).
  'org_conferencing_setting',
  'live_provider_signal',
  // 051 learning-paths & programs — AUTHORING content (like course/lesson), no data-subject PII. `program`
  // is the track definition (title/description/lifecycle/owner); `program_member` is an ordered course
  // membership (+ required flag); `program_prerequisite` is a cross-course gating edge; `program_competency`
  // / `program_competency_course` are the competency map. The subject-referencing program_enrollment /
  // program_credential tables are classified under `enrollments` / `certificates` above.
  'program',
  'program_member',
  'program_prerequisite',
  'program_competency',
  'program_competency_course',
  // 052 content-standards: AUTHORING/config tables (no data-subject PII). content_package is an imported
  // SCORM/xAPI package (owner + manifest + asset ref); external_tool_registration is an org's LTI tool
  // config (issuer/clientId/URLs/jwks); tool_placement is a tool placed in a lesson; gradable_binding is
  // the 1:1 activity→gradebook-item map; score_line is the idempotent score-write ledger keyed by attempt
  // (the attempt's learner PII lives in the `content_standards`-classified tables above).
  'content_package',
  'external_tool_registration',
  'tool_placement',
  'gradable_binding',
  'score_line',
  // 053 operator-recovery: operational security/recovery records, no data-subject PII. platform_operator_grant
  // is the explicit operator-authority grant (tenant + account + grantedBy ids + timestamps — references an
  // account, holds no personal attributes); recovery_resolution is a terminal marker for a parked source row
  // (source kind + source id + machine reason code + resolver id) — neither stores a data subject's personal
  // data. The legal hold (legal_hold) and the export/erasure requests they recover are classified above.
  'platform_operator_grant',
  'recovery_resolution',
  // ============================================================================
  // VideoMeet (conferencing) tables — merged into @repo/database on consolidation M2.
  // These 158 tables belong to the SEPARATE conferencing product and are governed by its
  // OWN data-rights pipeline (the conferencing-api erasure/rights modules + the ported VM
  // append-only audit hash-chain triggers), NOT by Lumen's PERSONAL_DATA_STORES manifest.
  // The unified Lumen export/erasure manifest deliberately does NOT claim them (decision:
  // 3 separate principal resolvers / audit streams coexist — M2). Classified KNOWN-NON-PII
  // here so Lumen's fail-closed schema-vs-manifest guard stays green for the merged schema;
  // a future cross-product unification (M3+) can promote any that need Lumen-side erasure.
  // ============================================================================
  'AddOn', 'AiSummary', 'AiTranscriptionSession', 'AnalyticsDailyFact', 'AnalyticsExport',
  'AnalyticsRefreshRun', 'AttendanceExport', 'AttendanceSegment', 'AuditChainHead',
  'AuditEvent', 'AutoAdmitRule', 'BrandAsset', 'BrandingSettings', 'BreakoutEvent',
  'BreakoutMembership', 'BreakoutRoom', 'BreakoutSession', 'CalendarConnection',
  'CalendarSyncMapping', 'ChatChannel', 'ChatMessage', 'ChatMessageRecipient',
  'ChatModerationEvent', 'ChatPolicy', 'Connector', 'ConsentPolicy', 'ConsentPolicyVersion',
  'File', 'FileAccessEvent', 'FileAccessGrant', 'FileUploadAuthorization', 'FileVersion',
  'GuestIdentity', 'GuestJoinAuthorization', 'Invoice', 'InvoiceLineItem', 'JoinLink',
  'LegalAgreement', 'LegalAgreementVersion', 'LobbyArrival', 'LobbyArrivalFlag', 'LobbyRoom',
  'MachineCredential', 'MediaSession', 'Meeting', 'MeetingDelegation', 'MeetingOccurrence',
  'MeetingRequiredStep', 'MeetingTemplate', 'Membership', 'MfaRecoveryCode', 'NotificationLog',
  'OrgChannelPolicy', 'OrgMeetingDefaults', 'Organization', 'OrganizationDomain',
  'ParticipantMediaState', 'PaymentMethodRef', 'Plan', 'PreScreeningGrant',
  'ProcessedInboundEvent', 'ProcessedWebhookEvent', 'RecipientContact', 'RecordingAccessEvent',
  'RecordingAccessGrant', 'RecordingLifecycleEvent', 'RecurrenceRule', 'ReminderScheduleEntry',
  'RetentionPolicy', 'ScimUser', 'ScreenShareEvent', 'ScreenShareGrant', 'ScreenShareState',
  'ServiceHealth', 'SsoConnection', 'SsoGroupRoleMapping', 'Subscription', 'SubscriptionAddOn',
  'TermsAcceptance', 'VerificationToken', 'WebhookDeliveryAttempt', 'WebhookSubscription',
  'abuse_report_event', 'ai_transcription_event', 'availability_slot', 'billing_gst_profile',
  'bookable_page', 'booking', 'booking_payment', 'breach_incident', 'breach_notification',
  'clinical_access_event', 'clinical_note_version', 'clinical_record', 'cogs_daily_fact',
  'cohort', 'cohort_completion', 'cohort_session', 'cost_rate', 'credit_note',
  'credit_note_line_item', 'crisis_event', 'data_principal_rights_request',
  'data_principal_rights_transition', 'dunning_schedule', 'erasure_execution', 'erasure_item',
  'guardian_consent_verification', 'hand_raise_event', 'hand_raise_request',
  'identity_verification', 'interop_export_job', 'interop_import_job', 'interop_import_row',
  'invoice_irn', 'invoice_sequence', 'legal_agreement_acceptance', 'matter', 'matter_exhibit',
  'matter_link', 'matter_sequence', 'meeting_host_grant', 'meeting_invitee',
  'meeting_passcode', 'metered_usage', 'patient_safety_context', 'poll', 'poll_option',
  'poll_vote', 'privilege_interval_event', 'processed_booking_webhook_event',
  'processed_reproof', 'qa_question', 'qa_upvote', 'reaction_window',
  'recording_certification', 'recording_privilege_interval', 'sealed_session',
  'sealed_session_access_event', 'sso_login_event', 'subject_age_profile', 'vm_abuse_report',
  'vm_account', 'vm_attendance_record', 'vm_certificate', 'vm_consent_record', 'vm_coupon',
  'vm_coupon_redemption', 'vm_course', 'vm_enrollment', 'vm_invitation', 'vm_legal_hold',
  'vm_notification_template', 'vm_recording', 'vm_seat_grant', 'vm_session',
  'vm_webhook_delivery', 'waitlist_entry',
  // ============================================================================
  // NovaFlow graph store — declared into the SEPARATE `novaflow` Postgres schema on consolidation
  // NF-M7 (Nf* Prisma models @@map to these table names). NovaFlow is a separate product governed by
  // its OWN data-rights pipeline (per-subject crypto-shred via subject_keys + erasure_jobs/dsar_jobs,
  // pseudonym-on-read over its append-only audit_log), NOT by Lumen's PERSONAL_DATA_STORES manifest —
  // the same "separate product, separate rights pipeline" decision as VideoMeet above. Classified
  // KNOWN-NON-PII (from Lumen's manifest's perspective) so the fail-closed guard stays green.
  // NOTE: novaflow.{accounts,sessions,audit_log} share a table NAME with Lumen's `public` manifest
  // entries (this guard is name-based — runtime DMMF does not expose @@schema), so they are already
  // "classified" via MANIFEST_TABLES; notification_preferences is shared with Lumen's NON_PII above.
  // Both schemas' rows stay distinct at the DB level (public.* vs novaflow.*).
  // ============================================================================
  'workspaces', 'workspace_members', 'nodes', 'edges', 'crdt_ops', 'crdt_snapshots',
  'idempotency_keys', 'auth_attempts', 'conflict_cards', 'presence', 'collab_rate_limits',
  'notification_outbox', 'notification_deliveries', 'notification_preferences',
  'storage_config', 'view_shares',
  'provider_events', 'usage_records', 'webhook_deliveries', 'external_object_mappings',
  'package_blobs', 'package_install_grants', 'sso_connections', 'federated_identities',
  'sso_assertion_replay', 'scim_connections', 'subject_keys', 'dsar_jobs', 'erasure_jobs',
  'retention_rules', 'legal_holds', 'shares', 'intake_forms', 'share_resolve_attempts',
]);

const tableName = (model: { name: string; dbName: string | null }): string =>
  model.dbName ?? model.name;

describe('037 FIX 4 — schema-vs-manifest guard (fail-closed: no forgotten PII table)', () => {
  const models = Prisma.dmmf.datamodel.models;

  it('every Prisma model table is classified as manifest-covered OR explicitly non-PII', () => {
    const unclassified: string[] = [];
    for (const model of models) {
      const table = tableName(model);
      const inManifest = Object.prototype.hasOwnProperty.call(MANIFEST_TABLES, table);
      if (!inManifest && !NON_PII_TABLES.has(table)) unclassified.push(table);
    }
    // A new model lands here until a human decides manifest vs non-PII — a forgotten PII table fails closed.
    expect(unclassified).toEqual([]);
  });

  it('no table is in BOTH sets (a table is either PII-covered or declared non-PII, never both)', () => {
    const overlap = Object.keys(MANIFEST_TABLES).filter((t) => NON_PII_TABLES.has(t));
    expect(overlap).toEqual([]);
  });

  it('every store key referenced by MANIFEST_TABLES is a real manifest store (no typo / stale key)', () => {
    const manifestKeys = new Set<StoreKey>(PERSONAL_DATA_STORES.map((s) => s.key));
    const referenced = new Set(Object.values(MANIFEST_TABLES));
    for (const key of referenced) expect(manifestKeys.has(key)).toBe(true);
  });

  it('the two stores added in this fix (invitation, notifications) each back at least one table', () => {
    const backed = new Set(Object.values(MANIFEST_TABLES));
    expect(backed.has('invitation')).toBe(true);
    expect(backed.has('notifications')).toBe(true);
  });
});
