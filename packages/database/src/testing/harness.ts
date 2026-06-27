import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '../generated/client';

/**
 * Ephemeral test-DB harness (Art. XX). DB-backed tests opt in via TEST_DATABASE_URL (set by CI's
 * Postgres service / a local docker Postgres). When unset, suites skip — `describe.skipIf(!hasTestDb)`.
 * Schema is provisioned out-of-band by `db:setup` (migrate deploy + migrations-extra) before tests run.
 */
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
export const hasTestDb = typeof TEST_DATABASE_URL === 'string' && TEST_DATABASE_URL.length > 0;

export const createTestClient = (): PrismaClient =>
  new PrismaClient({ adapter: new PrismaPg({ connectionString: TEST_DATABASE_URL ?? '' }) });

/** Reset between tests. TRUNCATE bypasses the append-only BEFORE UPDATE/DELETE triggers. */
export const resetDatabase = async (client: PrismaClient): Promise<void> => {
  await client.$executeRawUnsafe(
    'TRUNCATE TABLE "ticket_reply", "support_ticket", "feedback_item", "onboarding_state", "help_article_translation", "help_article", "faq_entry", "help_category", "score_line", "gradable_binding", "tool_launch", "tool_placement", "external_tool_registration", "learning_record", "package_session", "content_package", "program_credential", "program_enrollment", "program_competency_course", "program_competency", "program_prerequisite", "program_member", "program", "live_provider_signal", "recording", "attendance_record", "org_conferencing_setting", "live_session", "search_index_update", "search_index_cursor", "search_document", "anomaly_flag", "originality_result", "integrity_report", "attempt_monitoring_record", "integrity_policy", "federation_flow", "recovery_code", "mfa_enrollment", "federated_identity_link", "identity_provider_config", "review_response", "review_report", "course_review", "gst_buyer_details", "gst_tax_invoice_line", "gst_tax_invoice", "gst_credit_note", "invoice_number_series", "product_tax_rule", "seller_tax_profile", "entitlement", "seat_grant", "coupon_redemption", "trial", "seat_assignment", "coupon", "seat_pool", "refund", "subscription_dunning", "billing_config", "billing_payment", "billing_invoice", "billing_subscription", "billing_plan", "billing_product", "api_key", "webhook_delivery", "webhook_endpoint", "inbound_webhook_event", "gamification_award", "abuse_report", "moderation_action", "direct_message", "conversation_participant", "direct_conversation", "discussion_settings", "discussion_post", "discussion_thread", "delivery_attempt", "suppression_entry", "notification_preference", "notification_template", "reminder_schedule", "notification", "certificate", "attempt_selection", "rubric_criterion_score", "rubric_assessment", "rubric_level", "rubric_criterion", "rubric", "pool_item", "pool", "bank_item_version", "bank_item", "submission", "question", "assessment", "course_completion", "lesson_completion", "enrollment", "media_asset", "course", "curriculum_section", "lesson", "content_block", "guardian_verification_challenge", "guardian_link", "consent_record", "consent_purpose", "data_export_request", "erasure_request", "legal_hold", "erased_subject_reference", "crypto_shred_key", "user_profile", "invitation", "audit_log", "platform_operator_grant", "recovery_resolution", "product_account_link", "accounts", "sessions", "verification_challenge", "tenants", "outbox_event", "processed_message", "scheduler_run" RESTART IDENTITY CASCADE',
  );
};
