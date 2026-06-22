/** Canonical table names (PRD §5.2). */
export const TABLES = {
  workspaces: 'workspaces',
  accounts: 'accounts',
  workspaceMembers: 'workspace_members',
  nodes: 'nodes',
  edges: 'edges',
  crdtOps: 'crdt_ops',
  crdtSnapshots: 'crdt_snapshots',
  auditLog: 'audit_log',
  idempotencyKeys: 'idempotency_keys',
  sessions: 'sessions',
  authAttempts: 'auth_attempts',
  conflictCards: 'conflict_cards',
  presence: 'presence',
  storageConfig: 'storage_config',
  viewShares: 'view_shares',
  notificationOutbox: 'notification_outbox',
  collabRateLimits: 'collab_rate_limits',
  // 060 monetization & ecosystem durable ledgers/queues/dedup tables.
  providerEvents: 'provider_events',
  usageRecords: 'usage_records',
  webhookDeliveries: 'webhook_deliveries',
  externalObjectMappings: 'external_object_mappings',
  packageBlobs: 'package_blobs',
  packageInstallGrants: 'package_install_grants',
  // 057 enterprise identity & compliance durable config/job/key/replay tables.
  ssoConnections: 'sso_connections',
  federatedIdentities: 'federated_identities',
  ssoAssertionReplay: 'sso_assertion_replay',
  scimConnections: 'scim_connections',
  subjectKeys: 'subject_keys',
  dsarJobs: 'dsar_jobs',
  erasureJobs: 'erasure_jobs',
  retentionRules: 'retention_rules',
  legalHolds: 'legal_holds',
  // 055 sharing, guest portals & public intake durable stores.
  shares: 'shares',
  intakeForms: 'intake_forms',
  shareResolveAttempts: 'share_resolve_attempts',
} as const;

/**
 * Truncation order (leaf → root) used by the test harness reset. Listed all-at-once
 * with CASCADE, so FK direction is satisfied regardless; the order documents intent.
 */
export const TRUNCATE_ORDER: readonly string[] = [
  'edges',
  'nodes',
  'crdt_ops',
  'crdt_snapshots',
  'audit_log',
  'idempotency_keys',
  'sessions',
  'auth_attempts',
  'conflict_cards',
  'presence',
  'storage_config',
  'view_shares',
  'notification_outbox',
  'collab_rate_limits',
  // 060 monetization & ecosystem. external_object_mappings + package_blobs reference nodes/workspaces,
  // so they are truncated before nodes (CASCADE satisfies FK direction regardless).
  'provider_events',
  'usage_records',
  'webhook_deliveries',
  'external_object_mappings',
  'package_blobs',
  'package_install_grants',
  // 051 notifications. Operational tables (no FK to nodes/workspaces by constraint, so order-free),
  // reset between cases like every other durable store.
  'notification_preferences',
  'notification_deliveries',
  // 057 enterprise identity & compliance. Reference workspaces/accounts/sso_connections; truncated
  // before the root tables (CASCADE satisfies FK direction regardless of listed order).
  'federated_identities',
  'sso_assertion_replay',
  'sso_connections',
  'scim_connections',
  'subject_keys',
  'dsar_jobs',
  'erasure_jobs',
  'retention_rules',
  'legal_holds',
  // 055 sharing. intake_forms references shares; both reference workspaces. CASCADE satisfies FK
  // direction regardless of listed order. share_resolve_attempts has no FK to root tables.
  'intake_forms',
  'shares',
  'share_resolve_attempts',
  'workspace_members',
  'accounts',
  'workspaces',
];
