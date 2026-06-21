import { isWebhookEventType, WEBHOOK_EVENT_TYPES } from '@repo/conferencing-domain';

/**
 * T032 — the webhook event catalog (feature 019). A thin re-export of the shared
 * WEBHOOK_EVENT_TYPES (the single source of truth, T003) so the API and the admin
 * SPA share ONE list. A subscription may register only catalog members
 * (default-deny on unknown).
 */
export { isWebhookEventType, WEBHOOK_EVENT_TYPES };
