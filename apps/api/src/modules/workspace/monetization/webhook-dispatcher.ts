import { AuditService, MONETIZATION_AUDIT_ACTIONS } from '@repo/audit';
import type { GraphService } from '@repo/graph-core';
import type { Pool } from '@repo/novaflow-database';
import { type EgressPolicy, WebhookTransport } from '@repo/workflow-engine';

import type { MonetizationConfig as ServerConfig } from './monetization-config';

/**
 * 060 T056 — the durable outbound-webhook dispatcher (US4). Enqueues a `webhook_deliveries` row per
 * subscribed event with a STABLE per-(event,endpoint) idempotency key; the unique (endpoint_id,
 * logical_event_id) gives exactly-once-per-logical-event on system retries (SC-008). Failed deliveries
 * retry with bounded backoff; an endpoint that fails persistently past the threshold is QUARANTINED
 * (FR-025). Each create/rotate/quarantine is audited (FR-047).
 *
 * Delivery itself runs through the {@link WebhookTransport} on the worker SandboxHost: deny-by-default
 * egress + SSRF refusal, payload signing, and templating-in-sandbox (Art. VII).
 */
export interface WebhookDispatcherDeps {
  pool: Pool;
  graph: GraphService;
  transport: WebhookTransport;
  audit: AuditService;
  config: ServerConfig;
}

export interface DispatchOutcome {
  status: 'delivered' | 'pending' | 'quarantined' | 'egress_denied' | 'skipped';
  responseCode?: number;
}

export class WebhookDispatcher {
  constructor(private readonly deps: WebhookDispatcherDeps) {}

  /**
   * Deliver a logical event to every live, active endpoint in the workspace subscribed to its type.
   * Exactly-once-per-(event,endpoint): the dedup row is claimed before delivery, so a duplicate
   * enqueue of the same logical event is a no-op. Returns per-endpoint outcomes.
   */
  async dispatch(workspaceId: string, eventType: string, logicalEventId: string, payload: unknown): Promise<DispatchOutcome[]> {
    const endpoints = await this.deps.graph.query(workspaceId, { type: 'WebhookEndpoint', limit: 1000 });
    const outcomes: DispatchOutcome[] = [];
    for (const ep of endpoints) {
      const props = ep.properties;
      if (props['status'] !== 'active') {
        outcomes.push({ status: 'skipped' });
        continue;
      }
      const events = (props['events'] as string[]) ?? [];
      if (!events.includes(eventType)) {
        outcomes.push({ status: 'skipped' });
        continue;
      }
      outcomes.push(await this.deliverToEndpoint(workspaceId, ep.id, props, logicalEventId, payload));
    }
    return outcomes;
  }

  private async deliverToEndpoint(
    workspaceId: string,
    endpointId: string,
    props: Record<string, unknown>,
    logicalEventId: string,
    payload: unknown,
  ): Promise<DispatchOutcome> {
    const idempotencyKey = `${endpointId}:${logicalEventId}`;
    // Exactly-once-per-(event,endpoint): claim the dedup row. A duplicate is a no-op.
    const claim = await this.deps.pool.query(
      `INSERT INTO webhook_deliveries (workspace_id, endpoint_id, logical_event_id, idempotency_key, status, attempt)
       VALUES ($1, $2, $3, $4, 'pending', 0)
       ON CONFLICT (endpoint_id, logical_event_id) DO NOTHING RETURNING id`,
      [workspaceId, endpointId, logicalEventId, idempotencyKey],
    );
    if ((claim.rowCount ?? 0) === 0) {
      return { status: 'skipped' };
    }
    const deliveryId = (claim.rows[0] as { id: string }).id;

    const egress: EgressPolicy = { allowedDomains: [hostOf(String(props['url'] ?? ''))] };
    const body = JSON.stringify({ id: logicalEventId, event: props['lastEventType'] ?? '', data: payload });
    const result = await this.deps.transport.deliver(
      { url: String(props['url'] ?? ''), secret: String(props['secret'] ?? ''), body, idempotencyKey },
      egress,
    );

    const attempt = 1;
    if (result.status === 'delivered') {
      await this.deps.pool.query(
        `UPDATE webhook_deliveries SET status='delivered', attempt=$2, response_code=$3, next_retry=NULL WHERE id=$1`,
        [deliveryId, attempt, result.responseCode ?? 200],
      );
      // Reset the endpoint's consecutive-failure counter.
      await this.deps.graph.updateNode(workspaceId, endpointId, { consecutiveFailures: 0 }, undefined);
      return { status: 'delivered', responseCode: result.responseCode };
    }

    // Failure / egress refusal / quarantine of the transport run → bump failure counters + backoff.
    const failures = Number(props['consecutiveFailures'] ?? 0) + 1;
    const quarantine = failures >= this.deps.config.webhookQuarantineThreshold;
    const nextRetry = new Date(Date.now() + this.deps.config.webhookRetryBaseMs * 2 ** (attempt - 1)).toISOString();
    await this.deps.pool.query(
      `UPDATE webhook_deliveries SET status=$2, attempt=$3, response_code=$4, next_retry=$5 WHERE id=$1`,
      [deliveryId, quarantine ? 'failed' : 'pending', attempt, result.responseCode ?? null, quarantine ? null : nextRetry],
    );
    await this.deps.graph.updateNode(
      workspaceId,
      endpointId,
      { consecutiveFailures: failures, ...(quarantine ? { status: 'quarantined' } : {}) },
      undefined,
    );
    if (quarantine) {
      await this.deps.audit.append({
        workspaceId,
        action: MONETIZATION_AUDIT_ACTIONS.webhookEndpointQuarantined,
        target: endpointId,
        payload: { failures },
      });
      return { status: 'quarantined' };
    }
    return { status: result.status === 'egress_denied' ? 'egress_denied' : 'pending' };
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}
