/**
 * DI tokens for the ported NovaFlow workspace domain (consolidation Task 6 / M9). One Symbol per port.
 * The `novaflow`-schema pg Pool (M8 search_path) is the data seam; the session/membership stores back
 * the workspace-scoped principal guard.
 */
export const NOVAFLOW_POOL = Symbol('NOVAFLOW_POOL');
export const WORKSPACE_SESSIONS = Symbol('WORKSPACE_SESSIONS');
export const WORKSPACE_MEMBERSHIPS = Symbol('WORKSPACE_MEMBERSHIPS');
export const CONFLICT_SERVICE = Symbol('CONFLICT_SERVICE');
export const AUDIT_PORT = Symbol('AUDIT_PORT');
export const NODE_TYPE_REGISTRY = Symbol('NODE_TYPE_REGISTRY');
export const EDGE_TYPE_REGISTRY = Symbol('EDGE_TYPE_REGISTRY');
export const EDGE_REPO = Symbol('EDGE_REPO');
export const GRAPH_SERVICE = Symbol('GRAPH_SERVICE');
export const AUTHZ_SERVICE = Symbol('AUTHZ_SERVICE');
export const NOVAQL_EXECUTOR = Symbol('NOVAQL_EXECUTOR');
export const OPLOG_STORE = Symbol('OPLOG_STORE');
export const CRDT_SERVICE = Symbol('CRDT_SERVICE');
export const TEMPORAL_SERVICE = Symbol('TEMPORAL_SERVICE');
export const PRESENCE_STORE = Symbol('PRESENCE_STORE');
export const PRESENCE_LIMITER = Symbol('PRESENCE_LIMITER');
export const PRESENCE_WINDOW_MS = Symbol('PRESENCE_WINDOW_MS');
export const SCHEDULING_SERVICE = Symbol('SCHEDULING_SERVICE');
export const SEARCH_SERVICE = Symbol('SEARCH_SERVICE');
export const POLICY_SERVICE = Symbol('POLICY_SERVICE');
export const WORKSPACE_ATTEMPTS = Symbol('WORKSPACE_ATTEMPTS');
export const NOTIFICATION_REPO = Symbol('NOTIFICATION_REPO');
export const NOTIFICATION_SERVICE = Symbol('NOTIFICATION_SERVICE');
export const STORAGE_CONFIG = Symbol('STORAGE_CONFIG');
export const STORAGE_PORT = Symbol('STORAGE_PORT');
export const ATTACHMENTS_SERVICE = Symbol('ATTACHMENTS_SERVICE');
export const OUTBOX_PORT = Symbol('OUTBOX_PORT');
export const COLLAB_RATE_LIMITER = Symbol('COLLAB_RATE_LIMITER');
export const SCIM_AUDIT_SERVICE = Symbol('SCIM_AUDIT_SERVICE');
export const NOVAFLOW_AUDIT_SERVICE = Symbol('NOVAFLOW_AUDIT_SERVICE');
export const COMPLIANCE_MASTER_SECRET = Symbol('COMPLIANCE_MASTER_SECRET');
export const SHARE_CONTEXT = Symbol('SHARE_CONTEXT');
export const MONETIZATION_CONFIG = Symbol('MONETIZATION_CONFIG');
export const MONETIZATION_CONTEXT = Symbol('MONETIZATION_CONTEXT');
/** Narrow entitlement-flag gate exposed by the monetization module for the share module's embed gate (FR-026). */
export const ENTITLEMENT_GATE = Symbol('ENTITLEMENT_GATE');
