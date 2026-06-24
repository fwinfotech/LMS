import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '@repo/audit';
import {
  type BillingPort,
  FakeBillingAdapter,
  MeteringService,
  StripeBillingAdapter,
  SubscriptionPlanResolver,
  SubscriptionService,
} from '@repo/billing';
import { SyncEngine } from '@repo/connectors';
import {
  EdgeTypeRegistry,
  GraphService,
  NodeTypeRegistry,
  PgEdgeRepository,
  PgNodeRepository,
  RECOGNIZED_EDGE_TYPES,
  SYSTEM_NODE_TYPES,
} from '@repo/graph-core';
import { InstallService } from '@repo/marketplace';
import type { Pool } from '@repo/novaflow-database';
import { systemClock } from '@repo/novaflow-shared-kernel';
import { type ConsumptionCounter, type EntitlementLimit, EntitlementService } from '@repo/permissions';
import { WorkerSandboxHost } from '@repo/workflow-engine';

import { MONETIZATION_CONFIG, NOVAFLOW_POOL } from '../workspace.tokens';
import { PgMarketplaceStore } from './marketplace-store';
import type { MonetizationConfig } from './monetization-config';

/** Node types the monetization surfaces add to the graph (Art. I — modeled as nodes). */
export const MONETIZATION_NODE_TYPES = [
  'Subscription',
  'WebhookEndpoint',
  'Connector',
  'MarketplacePackage',
  'PackageInstallation',
  'GithubIssue',
  'GithubPullRequest',
  'SlackMessage',
  'CalendarEvent',
] as const;

/** Current billing period key (YYYY-MM). */
export function currentPeriod(): string {
  const d = systemClock.now();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * The 060 monetization composition root, ported from `monetization-deps.ts` into one injectable. Builds a
 * monetization-LOCAL GraphService whose registries ADD the 9 node types + the `closes` edge (leaving the
 * shared registry untouched), the billing/subscription/metering services, the entitlement engine, the
 * connector SyncEngine, and the marketplace InstallService — all on the one pool. The concrete provider
 * (Stripe vs in-memory fake) is chosen here behind BillingPort so routes never name a provider (Art. X).
 */
@Injectable()
export class MonetizationContext {
  readonly graph: GraphService;
  readonly audit: AuditService;
  readonly billing: BillingPort;
  readonly subscriptions: SubscriptionService;
  readonly metering: MeteringService;
  readonly entitlements: EntitlementService;
  readonly syncEngine: SyncEngine;
  readonly installs: InstallService;
  readonly sandbox: WorkerSandboxHost;
  readonly marketplaceStore: PgMarketplaceStore;
  readonly currentPeriod = currentPeriod;

  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    @Inject(MONETIZATION_CONFIG) readonly config: MonetizationConfig,
  ) {
    const nodeTypes = new NodeTypeRegistry(SYSTEM_NODE_TYPES);
    for (const name of MONETIZATION_NODE_TYPES) nodeTypes.register({ name, properties: {} });
    const edgeTypes = new EdgeTypeRegistry([...RECOGNIZED_EDGE_TYPES, 'closes']);
    this.graph = new GraphService({ nodes: new PgNodeRepository(pool), edges: new PgEdgeRepository(pool), nodeTypes, edgeTypes });
    this.audit = new AuditService(pool);

    this.billing =
      config.stripeSecretKey && config.stripeWebhookSecret
        ? new StripeBillingAdapter({ secretKey: config.stripeSecretKey, webhookSecret: config.stripeWebhookSecret, priceIds: {} })
        : new FakeBillingAdapter(config.stripeWebhookSecret ?? 'whsec_test');

    const seatsInUse = async (workspaceId: string): Promise<number> => {
      const { rows } = await pool.query<{ n: string }>(`SELECT COUNT(*) AS n FROM workspace_members WHERE workspace_id = $1`, [workspaceId]);
      return Number(rows[0]?.n ?? 0);
    };
    this.subscriptions = new SubscriptionService({ pool, graph: this.graph, billing: this.billing, audit: this.audit, seatsInUse });
    this.metering = new MeteringService({ pool, billing: this.billing });

    const consumption: ConsumptionCounter = {
      count: async (workspaceId: string, limit: EntitlementLimit): Promise<number> => {
        switch (limit) {
          case 'max_seats':
            return seatsInUse(workspaceId);
          case 'max_active_connectors':
            return this.countLiveNodes(workspaceId, 'Connector');
          case 'max_webhook_endpoints':
            return this.countLiveNodes(workspaceId, 'WebhookEndpoint');
          case 'marketplace_install_allowance':
            return this.countLiveNodes(workspaceId, 'PackageInstallation');
          case 'monthly_metered_events':
            return this.metering.meteredEventCount(workspaceId, currentPeriod());
          default:
            return 0;
        }
      },
    };
    this.entitlements = new EntitlementService(new SubscriptionPlanResolver(this.subscriptions), consumption);

    this.sandbox = new WorkerSandboxHost();
    this.syncEngine = new SyncEngine({
      pool,
      graph: this.graph,
      fetcher: async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
        const res = await fetch(url, { method: init?.method ?? 'GET', ...(init?.headers ? { headers: init.headers } : {}), ...(init?.body !== undefined ? { body: init.body } : {}) });
        return { status: res.status, body: await res.text() };
      },
      wallClockMs: config.sandboxWallClockMs,
    });
    this.marketplaceStore = new PgMarketplaceStore(pool);
    this.installs = new InstallService({ store: this.marketplaceStore, adminAllowlist: config.egressAdminAllowlist });
  }

  private async countLiveNodes(workspaceId: string, type: string): Promise<number> {
    const { rows } = await this.pool.query<{ n: string }>(`SELECT COUNT(*) AS n FROM nodes WHERE workspace_id = $1 AND type = $2 AND deleted IS NULL`, [workspaceId, type]);
    return Number(rows[0]?.n ?? 0);
  }
}
