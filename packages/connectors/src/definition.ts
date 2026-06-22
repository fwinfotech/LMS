/**
 * 060 T064 — the Connector SDK port (US5; FR-029, Art. X). A connector developer implements this
 * typed contract: declared source auth, declared egress domains (the ceiling), an external-object →
 * node/edge mapping, and a sync entrypoint. A ConnectorDefinition has NO access to host internals
 * beyond the sandbox surface — it asks the host to fetch (egress-checked) and returns plain mappings.
 */

/** A typed node a connector produces from an external object. */
export interface MappedNode {
  /** The stable external id (namespaced per connector) — the idempotency anchor (FR-032). */
  externalId: string;
  /** The NovaFlow node type (e.g. 'GithubIssue', 'SlackMessage', 'CalendarEvent'). */
  type: string;
  properties: Record<string, unknown>;
}

/** A typed edge a connector produces between two external objects (by external id). */
export interface MappedEdge {
  fromExternalId: string;
  toExternalId: string;
  type: string;
  properties?: Record<string, unknown>;
}

export interface SyncOutput {
  nodes: MappedNode[];
  edges: MappedEdge[];
}

/** The egress-checked fetch surface the host injects into the connector (no other I/O). */
export interface ConnectorContext {
  fetchExternal(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<{ status: number; body: string }>;
  /** The connector's source credential (an opaque token; never logged). */
  credential: string;
  log(message: string): void;
}

export interface ConnectorDefinition {
  /** Provider id: 'github' | 'slack' | 'calendar' | ... */
  provider: string;
  /** Declared egress domains — the ceiling, intersected with the admin allow-list (FR-031). */
  declaredEgress: readonly string[];
  /** Pull external objects and map them to typed nodes/edges. May call ctx.fetchExternal. */
  sync(ctx: ConnectorContext): Promise<SyncOutput>;
}

/** A machine-readable connector error (credential expiry, etc.) surfaced without crashing (FR-035). */
export class ConnectorCredentialError extends Error {
  readonly code = 'CONNECTOR_CREDENTIAL_INVALID';
  constructor(message: string) {
    super(message);
    this.name = 'ConnectorCredentialError';
  }
}
