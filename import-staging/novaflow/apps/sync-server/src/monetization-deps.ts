import { AuditService } from '@novaflow/audit';
import {
  type BillingPort,
  FakeBillingAdapter,
  MeteringService,
  StripeBillingAdapter,
  SubscriptionPlanResolver,
  SubscriptionService,
} from '@novaflow/billing';
import { SyncEngine } from '@novaflow/connectors';
import type { Pool } from '@novaflow/database';
import {
  EdgeTypeRegistry,
  GraphService,
  NodeTypeRegistry,
  PgEdgeRepository,
  PgNodeRepository,
  RECOGNIZED_EDGE_TYPES,
  SYSTEM_NODE_TYPES,
} from '@novaflow/graph-core';
import { InstallService } from '@novaflow/marketplace';
import {
  type ConsumptionCounter,
  type EntitlementLimit,
  EntitlementService,
} from '@novaflow/permissions';
import { systemClock } from '@novaflow/shared-kernel';
import { WorkerSandboxHost } from '@novaflow/workflow-engine';

import type { ServerConfig } from './config';
import { PgMarketplaceStore } from './marketplace-store';

/**
 * 060 — the monetization composition root. Builds the GraphService (with the new node/edge types), the
 * billing/subscription/metering services, the entitlement engine (PlanResolver from the Subscription +
 * a NovaQL-style consumption counter), the connector SyncEngine, and the marketplace InstallService —
 * all wired to the one pool. The concrete provider (Stripe vs in-memory fake) is chosen here behind the
 * BillingPort so routes never name a provider (Art. X).
 */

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

export interface MonetizationDeps {
  graph: GraphService;
  billing: BillingPort;
  subscriptions: SubscriptionService;
  metering: MeteringService;
  entitlements: EntitlementService;
  syncEngine: SyncEngine;
  installs: InstallService;
  sandbox: WorkerSandboxHost;
  audit: AuditService;
  marketplaceStore: PgMarketplaceStore;
  currentPeriod: () => string;
}

/** Current billing period key (YYYY-MM) from the injected clock. */
export function currentPeriod(): string {
  const d = systemClock.now();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function buildMonetizationDeps(pool: Pool, config: ServerConfig): MonetizationDeps {
  const nodeTypes = new NodeTypeRegistry(SYSTEM_NODE_TYPES);
  for (const name of MONETIZATION_NODE_TYPES) {
    nodeTypes.register({ name, properties: {} });
  }
  // `closes` (PR → issue) is a 060 connector relationship edge type.
  const edgeTypes = new EdgeTypeRegistry([...RECOGNIZED_EDGE_TYPES, 'closes']);
  const graph = new GraphService({
    nodes: new PgNodeRepository(pool),
    edges: new PgEdgeRepository(pool),
    nodeTypes,
    edgeTypes,
  });

  const audit = new AuditService(pool);

  // Provider: Stripe when configured, else the in-memory fake (dev/test never 500 on a missing key).
  const billing: BillingPort =
    config.stripeSecretKey && config.stripeWebhookSecret
      ? new StripeBillingAdapter({
          secretKey: config.stripeSecretKey,
          webhookSecret: config.stripeWebhookSecret,
          priceIds: {},
        })
      : new FakeBillingAdapter(config.stripeWebhookSecret ?? 'whsec_test');

  // Seats in use = live workspace members.
  const seatsInUse = async (workspaceId: string): Promise<number> => {
    const { rows } = await pool.query<{ n: string }>(
      `SELECT COUNT(*) AS n FROM workspace_members WHERE workspace_id = $1`,
      [workspaceId],
    );
    return Number(rows[0]?.n ?? 0);
  };

  const subscriptions = new SubscriptionService({ pool, graph, billing, audit, seatsInUse });
  const metering = new MeteringService({ pool, billing });

  // Consumption counter: numeric-limit checks as live workspace-scoped aggregates (FR-011).
  const consumption: ConsumptionCounter = {
    async count(workspaceId: string, limit: EntitlementLimit): Promise<number> {
      switch (limit) {
        case 'max_seats':
          return seatsInUse(workspaceId);
        case 'max_active_connectors':
          return countLiveNodes(pool, workspaceId, 'Connector');
        case 'max_webhook_endpoints':
          return countLiveNodes(pool, workspaceId, 'WebhookEndpoint');
        case 'marketplace_install_allowance':
          return countLiveNodes(pool, workspaceId, 'PackageInstallation');
        case 'monthly_metered_events':
          return metering.meteredEventCount(workspaceId, currentPeriod());
        default:
          return 0;
      }
    },
  };

  const planResolver = new SubscriptionPlanResolver(subscriptions);
  const entitlements = new EntitlementService(planResolver, consumption);

  const sandbox = new WorkerSandboxHost();
  const syncEngine = new SyncEngine({
    pool,
    graph,
    fetcher: async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
      const res = await fetch(url, {
        method: init?.method ?? 'GET',
        ...(init?.headers ? { headers: init.headers } : {}),
        ...(init?.body !== undefined ? { body: init.body } : {}),
      });
      return { status: res.status, body: await res.text() };
    },
    wallClockMs: config.sandboxWallClockMs,
  });

  const marketplaceStore = new PgMarketplaceStore(pool);
  const installs = new InstallService({ store: marketplaceStore, adminAllowlist: config.egressAdminAllowlist });

  return {
    graph,
    billing,
    subscriptions,
    metering,
    entitlements,
    syncEngine,
    installs,
    sandbox,
    audit,
    marketplaceStore,
    currentPeriod,
  };
}

async function countLiveNodes(pool: Pool, workspaceId: string, type: string): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(
    `SELECT COUNT(*) AS n FROM nodes WHERE workspace_id = $1 AND type = $2 AND deleted IS NULL`,
    [workspaceId, type],
  );
  return Number(rows[0]?.n ?? 0);
}
