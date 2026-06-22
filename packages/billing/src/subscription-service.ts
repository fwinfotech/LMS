import type { AuditService } from '@repo/audit';
import { MONETIZATION_AUDIT_ACTIONS } from '@repo/audit';
import type { GraphService } from '@repo/graph-core';
import type { Pool, Queryable } from '@repo/novaflow-database';
import { withTransaction } from '@repo/novaflow-database';
import { ValidationFailedError } from '@repo/novaflow-shared-kernel';

import type { BillingPort, ProviderEvent, SubscriptionStatus } from './billing-port';
import { defaultSeatsForTier, resolvePlanByTier } from './plan-catalog';

/**
 * 060 T031 — the SubscriptionService (US1). Reconciles a durable, workspace-scoped `Subscription`
 * graph node from provider events:
 *  - provider events apply EXACTLY ONCE, dedup by (provider, provider_event_id) against provider_events
 *    (FR-004); a replay changes nothing and an OLDER (lower-sequence) event never regresses the node to
 *    a stale state (no-stale-regression).
 *  - seats-in-use may not silently exceed seats-purchased (FR-008).
 *  - an audit entry is written per transition (FR-047).
 *  - a workspace with no Subscription node resolves to the FREE plan (FR-006).
 *
 * The `Subscription` node lives in the workspace (Art. I/II). There is at most one live Subscription
 * node per workspace; its properties carry the provider id, tier, status, period dates, seats, and the
 * last-applied event sequence (the no-regression guard).
 */

export interface SubscriptionView {
  id: string | null;
  workspaceId: string;
  planTier: string;
  status: SubscriptionStatus | 'free';
  providerSubscriptionId: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  seatsPurchased: number;
  seatsInUse: number;
}

export interface SubscriptionServiceDeps {
  pool: Pool;
  graph: GraphService;
  billing: BillingPort;
  audit: AuditService;
  /** Counts live seat-occupying members for the workspace (FR-008). */
  seatsInUse: (workspaceId: string) => Promise<number>;
}

export const SUBSCRIPTION_NODE_TYPE = 'Subscription';

export class SubscriptionService {
  constructor(private readonly deps: SubscriptionServiceDeps) {}

  /** The free-plan default view for a workspace with no Subscription node (FR-006). */
  private async freeView(workspaceId: string): Promise<SubscriptionView> {
    return {
      id: null,
      workspaceId,
      planTier: 'free',
      status: 'free',
      providerSubscriptionId: null,
      currentPeriodStart: null,
      currentPeriodEnd: null,
      seatsPurchased: defaultSeatsForTier('free'),
      seatsInUse: await this.deps.seatsInUse(workspaceId),
    };
  }

  /** Find the single live Subscription node for a workspace (or null). */
  private async findNode(workspaceId: string): Promise<{ id: string; properties: Record<string, unknown> } | null> {
    const nodes = await this.deps.graph.query(workspaceId, { type: SUBSCRIPTION_NODE_TYPE, limit: 1 });
    const n = nodes[0];
    return n ? { id: n.id, properties: n.properties } : null;
  }

  /** Resolve the current subscription state (free when none) — read surface for GET /v1/billing. */
  async get(workspaceId: string): Promise<SubscriptionView> {
    const node = await this.findNode(workspaceId);
    if (!node) return this.freeView(workspaceId);
    const p = node.properties;
    return {
      id: node.id,
      workspaceId,
      planTier: String(p['planTier'] ?? 'free'),
      status: (p['status'] as SubscriptionStatus) ?? 'active',
      providerSubscriptionId: (p['providerSubscriptionId'] as string) ?? null,
      currentPeriodStart: (p['currentPeriodStart'] as string) ?? null,
      currentPeriodEnd: (p['currentPeriodEnd'] as string) ?? null,
      seatsPurchased: Number(p['seatsPurchased'] ?? 0),
      seatsInUse: await this.deps.seatsInUse(workspaceId),
    };
  }

  /** The plan tier in force (for the EntitlementService PlanResolver). */
  async planTier(workspaceId: string): Promise<string> {
    return (await this.get(workspaceId)).planTier;
  }

  /**
   * Subscribe a workspace to a paid plan via the provider, then upsert the durable Subscription node.
   * Seats requested cannot be below seats currently in use (FR-008).
   */
  async subscribe(
    workspaceId: string,
    actorId: string,
    planTier: string,
    seats: number,
    paymentToken?: string,
  ): Promise<SubscriptionView> {
    const requestedSeats = seats || defaultSeatsForTier(planTier);
    const inUse = await this.deps.seatsInUse(workspaceId);
    if (requestedSeats < inUse) {
      throw new ValidationFailedError('seats purchased cannot be below seats in use', {
        requested: requestedSeats,
        inUse,
      });
    }
    const sub = await this.deps.billing.subscribe({ workspaceId, planTier, seats: requestedSeats, ...(paymentToken ? { paymentToken } : {}) });
    return this.upsert(workspaceId, actorId, {
      providerSubscriptionId: sub.providerSubscriptionId,
      planTier: sub.planTier,
      status: sub.status,
      currentPeriodStart: sub.currentPeriodStart,
      currentPeriodEnd: sub.currentPeriodEnd,
      seatsPurchased: sub.seats,
      sequence: 0,
    });
  }

  /** Change the plan/seats on an existing subscription via the provider, then reconcile the node. */
  async changePlan(workspaceId: string, actorId: string, planTier: string, seats: number): Promise<SubscriptionView> {
    const node = await this.findNode(workspaceId);
    if (!node) throw new ValidationFailedError('no active subscription to change', { workspaceId });
    const providerId = String(node.properties['providerSubscriptionId'] ?? '');
    const requestedSeats = seats || defaultSeatsForTier(planTier);
    const inUse = await this.deps.seatsInUse(workspaceId);
    if (requestedSeats < inUse) {
      throw new ValidationFailedError('seats purchased cannot be below seats in use', { requested: requestedSeats, inUse });
    }
    const sub = await this.deps.billing.changePlan(providerId, planTier, requestedSeats);
    return this.upsert(workspaceId, actorId, {
      providerSubscriptionId: sub.providerSubscriptionId,
      planTier: sub.planTier,
      status: sub.status,
      currentPeriodStart: sub.currentPeriodStart,
      currentPeriodEnd: sub.currentPeriodEnd,
      seatsPurchased: sub.seats,
      sequence: 0,
    });
  }

  /** Cancel the subscription via the provider; the node reverts to a canceled/free state. */
  async cancel(workspaceId: string, actorId: string): Promise<SubscriptionView> {
    const node = await this.findNode(workspaceId);
    if (!node) return this.freeView(workspaceId);
    const providerId = String(node.properties['providerSubscriptionId'] ?? '');
    const sub = await this.deps.billing.cancel(providerId);
    return this.upsert(workspaceId, actorId, {
      providerSubscriptionId: sub.providerSubscriptionId,
      planTier: 'free',
      status: 'canceled',
      currentPeriodStart: sub.currentPeriodStart,
      currentPeriodEnd: sub.currentPeriodEnd,
      seatsPurchased: defaultSeatsForTier('free'),
      sequence: 0,
    });
  }

  /**
   * Apply a verified provider event EXACTLY ONCE (FR-004). Dedup is enforced by an INSERT into
   * provider_events keyed by (provider, event id): a replayed event id loses the insert and changes
   * nothing. An OLDER event (sequence <= the last applied) never regresses the node (no-stale-
   * regression). Returns the post-application view; idempotent on replay.
   */
  async applyEvent(event: ProviderEvent): Promise<SubscriptionView> {
    return withTransaction(this.deps.pool, async (client) => {
      // Dedup gate: exactly-once application (FR-004).
      const claim = await client.query(
        `INSERT INTO provider_events (provider, provider_event_id, workspace_id)
         VALUES ($1, $2, $3) ON CONFLICT (provider, provider_event_id) DO NOTHING RETURNING provider`,
        [event.provider, event.eventId, event.workspaceId],
      );
      if ((claim.rowCount ?? 0) === 0) {
        // Already applied — return current state unchanged (idempotent replay).
        return this.get(event.workspaceId);
      }

      // No-stale-regression: ignore an older event than the last applied sequence.
      const node = await this.findNode(event.workspaceId);
      const lastSeq = node ? Number(node.properties['lastEventSequence'] ?? -1) : -1;
      if (event.sequence < lastSeq) {
        await this.deps.audit.append(
          {
            workspaceId: event.workspaceId,
            action: MONETIZATION_AUDIT_ACTIONS.providerEventApplied,
            target: event.eventId,
            payload: { skipped: 'stale', sequence: event.sequence, lastSeq },
          },
          client,
        );
        return this.get(event.workspaceId);
      }

      const sub = event.subscription;
      const tier = event.type === 'subscription.canceled' ? 'free' : sub.planTier;
      const status: SubscriptionStatus =
        event.type === 'payment.failed'
          ? 'past_due'
          : event.type === 'subscription.canceled'
            ? 'canceled'
            : sub.status;
      return this.upsert(
        event.workspaceId,
        null,
        {
          providerSubscriptionId: sub.providerSubscriptionId,
          planTier: tier,
          status,
          currentPeriodStart: sub.currentPeriodStart,
          currentPeriodEnd: sub.currentPeriodEnd,
          seatsPurchased: sub.seats,
          sequence: event.sequence,
        },
        client,
        event.eventId,
      );
    });
  }

  /** Upsert the single Subscription node + write the transition audit entry (atomic when executor given). */
  private async upsert(
    workspaceId: string,
    actorId: string | null,
    props: {
      providerSubscriptionId: string;
      planTier: string;
      status: SubscriptionStatus;
      currentPeriodStart: string;
      currentPeriodEnd: string;
      seatsPurchased: number;
      sequence: number;
    },
    executor?: Queryable,
    eventId?: string,
  ): Promise<SubscriptionView> {
    const run = async (client: Queryable): Promise<SubscriptionView> => {
      const existing = await this.findNode(workspaceId);
      const properties = {
        providerSubscriptionId: props.providerSubscriptionId,
        planTier: props.planTier,
        status: props.status,
        currentPeriodStart: props.currentPeriodStart,
        currentPeriodEnd: props.currentPeriodEnd,
        seatsPurchased: props.seatsPurchased,
        lastEventSequence: props.sequence,
      };
      let nodeId: string;
      if (existing) {
        await this.deps.graph.updateNode(workspaceId, existing.id, properties, client);
        nodeId = existing.id;
      } else {
        const created = await this.deps.graph.createNode(
          { workspaceId, type: SUBSCRIPTION_NODE_TYPE, properties, ...(actorId ? { createdBy: actorId } : {}) },
          client,
        );
        nodeId = created.id;
      }
      await this.deps.audit.append(
        {
          workspaceId,
          actorId,
          action: eventId
            ? MONETIZATION_AUDIT_ACTIONS.providerEventApplied
            : MONETIZATION_AUDIT_ACTIONS.subscriptionChanged,
          target: eventId ?? props.providerSubscriptionId,
          payload: { planTier: props.planTier, status: props.status, seats: props.seatsPurchased },
        },
        client,
      );
      // Build the view from the values we just wrote (do NOT re-query on a separate connection, which
      // would not see the in-transaction writes). seatsInUse is a committed-state read and is safe.
      return {
        id: nodeId,
        workspaceId,
        planTier: props.planTier,
        status: props.status,
        providerSubscriptionId: props.providerSubscriptionId,
        currentPeriodStart: props.currentPeriodStart,
        currentPeriodEnd: props.currentPeriodEnd,
        seatsPurchased: props.seatsPurchased,
        seatsInUse: await this.deps.seatsInUse(workspaceId),
      };
    };
    return executor ? run(executor) : withTransaction(this.deps.pool, run);
  }
}

export { resolvePlanByTier };
