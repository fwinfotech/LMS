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
