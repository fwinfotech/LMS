/**
 * 060 T023 — the commerce/security audit action registry (FR-047). Audit actions are free-form
 * strings on the append-only ledger; these named constants give the 060 surfaces a single, typo-proof
 * vocabulary so every commerce/security-relevant event is recorded under a stable action name.
 */
export const MONETIZATION_AUDIT_ACTIONS = {
  // Billing / subscriptions.
  subscriptionChanged: 'billing.subscription.changed',
  providerEventApplied: 'billing.provider_event.applied',
  providerEventRejected: 'billing.provider_event.rejected',
  // Entitlements.
  entitlementLimitDenied: 'entitlement.limit.denied',
  // Usage metering.
  usageReported: 'usage.reported',
  // Webhooks.
  webhookEndpointCreated: 'webhook.endpoint.created',
  webhookEndpointRotated: 'webhook.endpoint.rotated',
  webhookEndpointDisabled: 'webhook.endpoint.disabled',
  webhookEndpointEnabled: 'webhook.endpoint.enabled',
  webhookEndpointQuarantined: 'webhook.endpoint.quarantined',
  // Connectors.
  connectorConnected: 'connector.connected',
  connectorSynced: 'connector.synced',
  connectorQuarantined: 'connector.quarantined',
  // Marketplace.
  packageInstalled: 'marketplace.package.installed',
  packageUninstalled: 'marketplace.package.uninstalled',
  packageGateFailed: 'marketplace.package.gate_failed',
} as const;

export type MonetizationAuditAction =
  (typeof MONETIZATION_AUDIT_ACTIONS)[keyof typeof MONETIZATION_AUDIT_ACTIONS];
