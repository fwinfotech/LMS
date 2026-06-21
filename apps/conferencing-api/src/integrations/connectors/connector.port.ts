/**
 * T045 — the CRM / file-storage connector seam (feature 019, FR-022). Establishes
 * the SAME port/adapter pattern as the calendar sync, so live behavior attaches
 * later behind this UNCHANGED interface (V2 — recorded in plan Deferred
 * dependencies). A `Connector` row models the connection; tonight the bound
 * adapter is a safe-default no-op (records intent, performs no live call).
 */

export interface ConnectorPushTarget {
  readonly organizationId: string;
  readonly connectorId: string;
  /** Ids-only reference to the platform record being pushed (no bodies/content). */
  readonly resourceId: string;
}

export interface ConnectorPort {
  /** Push a platform record to the external connector (V2 live; no-op tonight). */
  push(target: ConnectorPushTarget): Promise<void>;
  /** Remove a platform record from the external connector (V2 live; no-op tonight). */
  remove(target: ConnectorPushTarget): Promise<void>;
}

export const CONNECTOR_PORT = Symbol('CONNECTOR_PORT');
