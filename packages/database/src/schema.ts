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
  'workspace_members',
  'accounts',
  'workspaces',
];
