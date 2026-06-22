import type { Pool, Queryable } from '@repo/novaflow-database';
import { withTransaction } from '@repo/novaflow-database';
import type { GraphService } from '@repo/graph-core';
import {
  assertEgressAllowed,
  type EgressPolicy,
  type HostFetcher,
} from '@repo/workflow-engine';

import {
  type ConnectorContext,
  ConnectorCredentialError,
  type ConnectorDefinition,
} from './definition';

/**
 * 060 T065 — the SyncEngine (US5). Runs a {@link ConnectorDefinition} under declared egress (a ceiling
 * intersected with the admin allow-list — FR-031), then upserts each external object to EXACTLY ONE
 * typed node via the stable `(workspace_id, connector_id, external_id)` mapping in
 * external_object_mappings (FR-032, SC-009). Produced nodes/edges carry `workspace_id` (Art. II);
 * re-sync is idempotent + resumable (an interrupted-and-retried sync yields exactly one set, FR-033).
 * A runaway is bounded by the wall-clock guard and reported as quarantined (FR-030).
 *
 * First-party connectors are TRUSTED code in our own package, so they run in-process here — but egress
 * is still enforced on every call through the injected egress-checked fetcher (the same deny-by-default
 * + SSRF refusal the worker host applies). THIRD-PARTY/marketplace code runs through the worker
 * SandboxHost instead (Art. VII: isolate before exposing).
 */

export interface SyncResult {
  status: 'ok' | 'error' | 'quarantined';
  nodesUpserted: number;
  edgesUpserted: number;
  error?: string;
  /** Machine-readable error code when a credential failed (FR-035). */
  errorCode?: string;
}

export interface SyncEngineDeps {
  pool: Pool;
  graph: GraphService;
  /** Host fetcher for ALLOWED calls (injected for tests). */
  fetcher: HostFetcher;
  /** DNS resolver (injected for tests / SSRF). */
  resolver?: (host: string) => Promise<string[]>;
  /** Wall-clock budget for a connector run (ms). */
  wallClockMs?: number;
}

export class SyncEngine {
  constructor(private readonly deps: SyncEngineDeps) {}

  /**
   * Run a connector sync for a workspace + connector node. `effectiveEgress` is the connector's
   * declared egress already intersected with the admin allow-list (the ceiling). `credential` is the
   * source token. Never throws on a connector fault — a runaway/credential failure is a typed result.
   */
  async sync(args: {
    workspaceId: string;
    connectorId: string;
    definition: ConnectorDefinition;
    effectiveEgress: readonly string[];
    credential: string;
  }): Promise<SyncResult> {
    const egress: EgressPolicy = { allowedDomains: args.effectiveEgress };
    let externalCalls = 0;
    const ctx: ConnectorContext = {
      credential: args.credential,
      log: () => {},
      fetchExternal: async (url, init) => {
        externalCalls += 1;
        if (externalCalls > 1000) throw new Error('external-call quota exceeded');
        // Deny-by-default egress + SSRF refusal AFTER DNS resolution — the declared ceiling cannot be
        // widened (FR-031, Art. VII).
        await assertEgressAllowed(url, egress, this.deps.resolver);
        return this.deps.fetcher(url, init);
      },
    };

    let output;
    try {
      // Wall-clock guard: a runaway is killed and the connector is quarantined (FR-030). (Async-bounded
      // here for first-party trusted code; third-party code is hard-isolated on the worker SandboxHost.)
      output = await this.withTimeout(ctx, args.definition);
    } catch (err) {
      if (err instanceof TimeoutError) {
        return { status: 'quarantined', nodesUpserted: 0, edgesUpserted: 0, error: 'wall-clock limit exceeded' };
      }
      if (err instanceof ConnectorCredentialError) {
        return { status: 'error', nodesUpserted: 0, edgesUpserted: 0, error: err.message, errorCode: err.code };
      }
      const message = err instanceof Error ? err.message : String(err);
      // An egress refusal is a typed failure, not a crash.
      return { status: 'error', nodesUpserted: 0, edgesUpserted: 0, error: message };
    }

    // Persist nodes + mappings (resumable: the unique mapping makes a retried sync a no-op on
    // already-imported objects, FR-033). Nodes are committed BEFORE edges so the edge endpoint-
    // existence check (which reads committed state) sees them — a re-sync is still idempotent because
    // the mapping upsert and the edge-existence check below both collapse duplicates.
    const idByExternal = new Map<string, string>();
    await withTransaction(this.deps.pool, async (client) => {
      for (const mapped of output.nodes) {
        const nodeId = await this.upsertNode(client, args.workspaceId, args.connectorId, mapped.externalId, mapped.type, mapped.properties);
        idByExternal.set(mapped.externalId, nodeId);
      }
    });

    let edgesUpserted = 0;
    await withTransaction(this.deps.pool, async (client) => {
      for (const edge of output.edges) {
        const from = idByExternal.get(edge.fromExternalId);
        const to = idByExternal.get(edge.toExternalId);
        if (!from || !to) continue;
        const existing = await this.deps.graph.outgoing(args.workspaceId, from, edge.type);
        if (existing.some((e) => e.to === to)) continue; // idempotent edge
        await this.deps.graph.linkNodes({ workspaceId: args.workspaceId, from, to, type: edge.type, properties: edge.properties ?? {} }, client);
        edgesUpserted += 1;
      }
    });
    return { status: 'ok', nodesUpserted: output.nodes.length, edgesUpserted };
  }

  /** Upsert exactly one node per (connector, external id); update properties on re-sync (FR-032). */
  private async upsertNode(
    client: Queryable,
    workspaceId: string,
    connectorId: string,
    externalId: string,
    type: string,
    properties: Record<string, unknown>,
  ): Promise<string> {
    const existing = await client.query<{ node_id: string }>(
      `SELECT node_id FROM external_object_mappings
       WHERE workspace_id = $1 AND connector_id = $2 AND external_id = $3`,
      [workspaceId, connectorId, externalId],
    );
    if (existing.rows[0]) {
      const nodeId = existing.rows[0].node_id;
      await this.deps.graph.updateNode(workspaceId, nodeId, properties, client);
      await client.query(
        `UPDATE external_object_mappings SET last_seen = now()
         WHERE workspace_id = $1 AND connector_id = $2 AND external_id = $3`,
        [workspaceId, connectorId, externalId],
      );
      return nodeId;
    }
    const node = await this.deps.graph.createNode({ workspaceId, type, properties }, client);
    // The unique (workspace, connector, external_id) makes a concurrent/duplicate import collapse to
    // one mapping; ON CONFLICT keeps the resync resumable.
    await client.query(
      `INSERT INTO external_object_mappings (workspace_id, connector_id, external_id, node_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (workspace_id, connector_id, external_id) DO NOTHING`,
      [workspaceId, connectorId, externalId, node.id],
    );
    return node.id;
  }

  private withTimeout(ctx: ConnectorContext, def: ConnectorDefinition): Promise<{ nodes: import('./definition').MappedNode[]; edges: import('./definition').MappedEdge[] }> {
    const ms = this.deps.wallClockMs ?? 30_000;
    return Promise.race([
      def.sync(ctx),
      new Promise<never>((_, reject) => {
        const t = setTimeout(() => reject(new TimeoutError()), ms);
        t.unref?.();
      }),
    ]);
  }
}

class TimeoutError extends Error {}
