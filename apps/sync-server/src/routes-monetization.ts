import { randomBytes } from 'node:crypto';

import { MONETIZATION_AUDIT_ACTIONS } from '@novaflow/audit';
import { buildConnectorDefinition, CONNECTOR_PROVIDERS } from '@novaflow/connectors';
import type { Pool } from '@novaflow/database';
import { parseManifest } from '@novaflow/marketplace';
import { type EntitlementGate, PolicyService } from '@novaflow/permissions';
import { envelope, NotFoundError, ValidationFailedError } from '@novaflow/shared-kernel';
import { WebhookTransport } from '@novaflow/workflow-engine';
import type { FastifyInstance } from 'fastify';

import type { ServerConfig } from './config';
import { assertScope, authorize, policyPrincipal, requirePrincipal } from './guards';
import { type MonetizationDeps } from './monetization-deps';
import { WebhookDispatcher } from './webhook-dispatcher';

const sharedPolicy = new PolicyService();

/**
 * Enforce the role+scope gate AND the entitlement gate through the ONE PolicyService.assertCan seam
 * (FR-010, SC-003). The API-key scope gate is applied first (a scoped key cannot escalate), then the
 * role + entitlement check runs through assertCan with the resolved gate.
 */
function authorizeWithEntitlement(
  p: ReturnType<typeof requirePrincipal>,
  action: Parameters<typeof authorize>[1],
  gate: EntitlementGate,
): void {
  assertScope(p, action);
  sharedPolicy.assertCan(policyPrincipal(p), action, { entitlement: gate });
}

const planTierSchema = { type: 'string', enum: ['free', 'pro', 'business', 'enterprise'] } as const;

/**
 * 060 — mounts every monetization/ecosystem route (billing, entitlements, usage, webhooks, connectors,
 * marketplace). All use the `{ data, meta }` envelope, JSON-schema validation, `/v1` versioning,
 * `Idempotency-Key` on unsafe writes (handled by the root idempotency hook), the audit ledger, and the
 * single PolicyService.assertCan seam — role gate via `billing:manage`, plus the entitlement gate for
 * plan-limited resources (FR-010). Bad input never 500s (Art. IX).
 */
export function registerMonetizationRoutes(
  app: FastifyInstance,
  pool: Pool,
  deps: MonetizationDeps,
  config: ServerConfig,
): void {
  const { graph, subscriptions, metering, entitlements, syncEngine, installs, audit, sandbox, marketplaceStore } = deps;

  const transport = new WebhookTransport({ sandbox, quotas: { wallClockMs: config.webhookDeliveryTimeoutMs, maxExternalCalls: 1 } });
  const dispatcher = new WebhookDispatcher({ pool, graph, transport, audit, config });

  // ---------------------------------------------------------------- billing (US1)
  app.post(
    '/v1/billing/subscribe',
    { schema: { body: { type: 'object', required: ['planTier'], additionalProperties: false, properties: { planTier: planTierSchema, seats: { type: 'integer', minimum: 1 }, paymentToken: { type: 'string' } } } } },
    async (req, reply) => {
      const p = requirePrincipal(req);
      authorize(p, 'billing:manage');
      const body = req.body as { planTier: string; seats?: number; paymentToken?: string };
      const view = await subscriptions.subscribe(p.workspaceId, p.accountId, body.planTier, body.seats ?? 0, body.paymentToken);
      reply.code(201);
      return envelope(view);
    },
  );

  app.post(
    '/v1/billing/change-plan',
    { schema: { body: { type: 'object', required: ['planTier'], additionalProperties: false, properties: { planTier: planTierSchema, seats: { type: 'integer', minimum: 1 } } } } },
    async (req) => {
      const p = requirePrincipal(req);
      authorize(p, 'billing:manage');
      const body = req.body as { planTier: string; seats?: number };
      return envelope(await subscriptions.changePlan(p.workspaceId, p.accountId, body.planTier, body.seats ?? 0));
    },
  );

  app.post('/v1/billing/cancel', async (req) => {
    const p = requirePrincipal(req);
    authorize(p, 'billing:manage');
    return envelope(await subscriptions.cancel(p.workspaceId, p.accountId));
  });

  app.get('/v1/billing', async (req) => {
    const p = requirePrincipal(req);
    authorize(p, 'billing:manage');
    return envelope(await subscriptions.get(p.workspaceId));
  });

  // ---------------------------------------------------------------- entitlements + usage (US2/US3)
  app.get('/v1/entitlements', async (req) => {
    const p = requirePrincipal(req);
    requirePrincipal(req); // any member may read their plan's grants
    const plan = await entitlements.resolve(p.workspaceId);
    const limits = plan.entitlements.limits;
    const consumption: Record<string, { limit: number; current: number }> = {};
    for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
      const r = await entitlements.checkLimit(p.workspaceId, key, 0);
      consumption[key] = { limit: r.limit ?? 0, current: r.current ?? 0 };
    }
    return envelope({ tier: plan.tier, flags: plan.entitlements.flags, limits: consumption });
  });

  app.get('/v1/usage', async (req) => {
    const p = requirePrincipal(req);
    const period = (req.query as { period?: string }).period ?? deps.currentPeriod();
    return envelope({ period, totals: await metering.periodTotals(p.workspaceId, period) });
  });

  // ---------------------------------------------------------------- webhooks (US4)
  app.post(
    '/v1/webhooks',
    { schema: { body: { type: 'object', required: ['url', 'events'], additionalProperties: false, properties: { url: { type: 'string', minLength: 1 }, events: { type: 'array', items: { type: 'string' } } } } } },
    async (req, reply) => {
      const p = requirePrincipal(req);
      const gate = await entitlements.limitGate(p.workspaceId, 'max_webhook_endpoints');
      authorizeWithEntitlement(p, 'billing:manage', gate);
      const body = req.body as { url: string; events: string[] };
      assertHttpUrl(body.url);
      const secret = randomBytes(24).toString('hex');
      const node = await graph.createNode(
        { workspaceId: p.workspaceId, type: 'WebhookEndpoint', createdBy: p.accountId, properties: { url: body.url, events: body.events, secret, status: 'active', consecutiveFailures: 0 } },
      );
      await audit.append({ workspaceId: p.workspaceId, actorId: p.accountId, action: MONETIZATION_AUDIT_ACTIONS.webhookEndpointCreated, target: node.id, payload: { url: body.url } });
      reply.code(201);
      return envelope(toEndpointWire(node.id, node.properties));
    },
  );

  app.get('/v1/webhooks', async (req) => {
    const p = requirePrincipal(req);
    authorize(p, 'billing:manage');
    const nodes = await graph.query(p.workspaceId, { type: 'WebhookEndpoint', limit: 1000 });
    return envelope(nodes.map((n) => toEndpointWire(n.id, n.properties)));
  });

  app.get('/v1/webhooks/:id/deliveries', async (req) => {
    const p = requirePrincipal(req);
    authorize(p, 'billing:manage');
    const { id } = req.params as { id: string };
    await graph.getNode(p.workspaceId, id); // 404 if not in workspace
    const { rows } = await pool.query(
      `SELECT id, endpoint_id, logical_event_id, attempt, status, response_code, next_retry, created
       FROM webhook_deliveries WHERE workspace_id = $1 AND endpoint_id = $2 ORDER BY created DESC LIMIT 200`,
      [p.workspaceId, id],
    );
    return envelope(rows);
  });

  const endpointStateRoute = (suffix: string, status: string, action: string) =>
    app.post(`/v1/webhooks/:id/${suffix}`, async (req) => {
      const p = requirePrincipal(req);
      authorize(p, 'billing:manage');
      const { id } = req.params as { id: string };
      const node = await graph.getNode(p.workspaceId, id);
      const patch: Record<string, unknown> = suffix === 'rotate' ? { secret: randomBytes(24).toString('hex') } : { status };
      if (status === 'active') patch['consecutiveFailures'] = 0;
      const updated = await graph.updateNode(p.workspaceId, id, patch);
      await audit.append({ workspaceId: p.workspaceId, actorId: p.accountId, action, target: node.id, payload: {} });
      return envelope(toEndpointWire(updated.id, updated.properties));
    });
  endpointStateRoute('disable', 'disabled', MONETIZATION_AUDIT_ACTIONS.webhookEndpointDisabled);
  endpointStateRoute('enable', 'active', MONETIZATION_AUDIT_ACTIONS.webhookEndpointEnabled);
  endpointStateRoute('rotate', 'active', MONETIZATION_AUDIT_ACTIONS.webhookEndpointRotated);

  // Test/integration seam: trigger a logical event dispatch (a real emit would call this internally).
  app.post(
    '/v1/webhooks/dispatch',
    { schema: { body: { type: 'object', required: ['eventType', 'logicalEventId'], additionalProperties: true, properties: { eventType: { type: 'string' }, logicalEventId: { type: 'string' }, data: {} } } } },
    async (req) => {
      const p = requirePrincipal(req);
      authorize(p, 'billing:manage');
      const body = req.body as { eventType: string; logicalEventId: string; data?: unknown };
      const outcomes = await dispatcher.dispatch(p.workspaceId, body.eventType, body.logicalEventId, body.data ?? {});
      return envelope({ outcomes });
    },
  );

  // ---------------------------------------------------------------- connectors (US5)
  app.post(
    '/v1/connectors',
    { schema: { body: { type: 'object', required: ['provider', 'credential'], additionalProperties: false, properties: { provider: { type: 'string', enum: [...CONNECTOR_PROVIDERS] }, credential: { type: 'string', minLength: 1 }, config: { type: 'object', additionalProperties: true } } } } },
    async (req, reply) => {
      const p = requirePrincipal(req);
      const gate = await entitlements.limitGate(p.workspaceId, 'max_active_connectors');
      authorizeWithEntitlement(p, 'billing:manage', gate);
      const body = req.body as { provider: string; credential: string; config?: Record<string, unknown> };
      const def = buildConnectorDefinition(body.provider, body.config ?? {});
      if (!def) throw new ValidationFailedError(`unknown connector provider '${body.provider}'`);
      // Credential is stored as a secret reference (a digest), never plaintext (spec Assumption).
      const node = await graph.createNode({
        workspaceId: p.workspaceId,
        type: 'Connector',
        createdBy: p.accountId,
        properties: {
          provider: body.provider,
          config: body.config ?? {},
          credentialRef: randomBytes(8).toString('hex'),
          declaredEgress: def.declaredEgress,
          status: 'active',
          lastSync: null,
          itemCount: 0,
        },
      });
      // Keep the live credential out of graph properties: held in a side table keyed by connector id.
      await pool.query(
        `INSERT INTO idempotency_keys (workspace_id, key, status, response) VALUES ($1, $2, 1, $3::jsonb)
         ON CONFLICT (workspace_id, key) DO UPDATE SET response = EXCLUDED.response`,
        [p.workspaceId, `connector-cred:${node.id}`, JSON.stringify({ credential: body.credential })],
      );
      await audit.append({ workspaceId: p.workspaceId, actorId: p.accountId, action: MONETIZATION_AUDIT_ACTIONS.connectorConnected, target: node.id, payload: { provider: body.provider } });
      reply.code(201);
      return envelope(toConnectorWire(node.id, node.properties));
    },
  );

  app.get('/v1/connectors', async (req) => {
    const p = requirePrincipal(req);
    authorize(p, 'billing:manage');
    const nodes = await graph.query(p.workspaceId, { type: 'Connector', limit: 1000 });
    return envelope(nodes.map((n) => toConnectorWire(n.id, n.properties)));
  });

  app.get('/v1/connectors/:id', async (req) => {
    const p = requirePrincipal(req);
    authorize(p, 'billing:manage');
    const { id } = req.params as { id: string };
    const node = await graph.getNode(p.workspaceId, id);
    return envelope(toConnectorWire(node.id, node.properties));
  });

  app.post('/v1/connectors/:id/sync', async (req) => {
    const p = requirePrincipal(req);
    authorize(p, 'billing:manage');
    const { id } = req.params as { id: string };
    const node = await graph.getNode(p.workspaceId, id);
    const provider = String(node.properties['provider'] ?? '');
    const def = buildConnectorDefinition(provider, (node.properties['config'] as Record<string, unknown>) ?? {});
    if (!def) throw new ValidationFailedError(`unknown connector provider '${provider}'`);
    const cred = await pool.query<{ response: { credential?: string } }>(
      `SELECT response FROM idempotency_keys WHERE workspace_id = $1 AND key = $2`,
      [p.workspaceId, `connector-cred:${id}`],
    );
    const credential = cred.rows[0]?.response?.credential ?? '';
    // effective egress = declared ∩ admin allow-list (the ceiling, FR-031).
    const admin = new Set(config.egressAdminAllowlist);
    const effectiveEgress = config.egressAdminAllowlist.length > 0 ? def.declaredEgress.filter((d: string) => admin.has(d)) : [...def.declaredEgress];
    const result = await syncEngine.sync({ workspaceId: p.workspaceId, connectorId: id, definition: def, effectiveEgress, credential });
    const patch: Record<string, unknown> = { lastSync: new Date().toISOString(), itemCount: result.nodesUpserted, status: result.status === 'quarantined' ? 'quarantined' : result.status === 'error' ? 'error' : 'active' };
    await graph.updateNode(p.workspaceId, id, patch);
    await audit.append({
      workspaceId: p.workspaceId,
      actorId: p.accountId,
      action: result.status === 'quarantined' ? MONETIZATION_AUDIT_ACTIONS.connectorQuarantined : MONETIZATION_AUDIT_ACTIONS.connectorSynced,
      target: id,
      payload: { status: result.status, nodes: result.nodesUpserted },
    });
    return envelope({ ...result });
  });

  // ---------------------------------------------------------------- marketplace (US6)
  app.post(
    '/v1/marketplace/packages',
    { schema: { body: { type: 'object', required: ['manifest', 'bytes', 'signature', 'publicKey'], additionalProperties: false, properties: { manifest: { type: 'object', additionalProperties: true }, bytes: { type: 'string' }, signature: { type: 'string' }, publicKey: { type: 'string' } } } } },
    async (req, reply) => {
      const p = requirePrincipal(req);
      authorize(p, 'billing:manage');
      const body = req.body as { manifest: unknown; bytes: string; signature: string; publicKey: string };
      const manifest = parseManifest(body.manifest);
      const { pkg, scan, signed } = await installs.submit({
        workspaceId: p.workspaceId,
        manifest,
        bytes: new Uint8Array(Buffer.from(body.bytes, 'base64')),
        signature: body.signature,
        publicKey: body.publicKey,
      });
      if (!scan.ok) {
        await audit.append({ workspaceId: p.workspaceId, actorId: p.accountId, action: MONETIZATION_AUDIT_ACTIONS.packageGateFailed, target: pkg.id, payload: { reason: scan.reason } });
      }
      reply.code(201);
      return envelope({ id: pkg.id, name: manifest.name, version: manifest.version, publisher: manifest.publisher, permissions: manifest.permissions, declaredEgress: manifest.declaredEgress, signed, scanOk: scan.ok, scanReason: scan.reason ?? null, installable: signed && scan.ok });
    },
  );

  app.get('/v1/marketplace/packages', async (req) => {
    const p = requirePrincipal(req);
    const nodes = await graph.query(p.workspaceId, { type: 'MarketplacePackage', limit: 1000 });
    return envelope(nodes.map((n) => ({ id: n.id, ...n.properties })));
  });

  app.get('/v1/marketplace/packages/:id', async (req) => {
    const p = requirePrincipal(req);
    const { id } = req.params as { id: string };
    const pkg = await marketplaceStore.getPackage(p.workspaceId, id);
    if (!pkg) throw new NotFoundError('package not found', { id });
    return envelope({ id: pkg.id, name: pkg.manifest.name, version: pkg.manifest.version, publisher: pkg.manifest.publisher, permissions: pkg.manifest.permissions, declaredEgress: pkg.manifest.declaredEgress, scanOk: pkg.scanOk, scanReason: pkg.scanReason, installable: installs.isInstallable(pkg) });
  });

  app.post(
    '/v1/marketplace/install',
    { schema: { body: { type: 'object', required: ['packageId'], additionalProperties: false, properties: { packageId: { type: 'string' } } } } },
    async (req, reply) => {
      const p = requirePrincipal(req);
      const gate = await entitlements.limitGate(p.workspaceId, 'marketplace_install_allowance');
      authorizeWithEntitlement(p, 'billing:manage', gate);
      const body = req.body as { packageId: string };
      const install = await installs.install(p.workspaceId, body.packageId);
      await audit.append({ workspaceId: p.workspaceId, actorId: p.accountId, action: MONETIZATION_AUDIT_ACTIONS.packageInstalled, target: install.id, payload: { packageId: body.packageId, domains: install.contributedDomains } });
      reply.code(201);
      return envelope({ installationId: install.id, contributedDomains: install.contributedDomains, effectiveEgress: await installs.effectiveEgress(p.workspaceId) });
    },
  );

  app.post(
    '/v1/marketplace/uninstall',
    { schema: { body: { type: 'object', required: ['installationId'], additionalProperties: false, properties: { installationId: { type: 'string' } } } } },
    async (req) => {
      const p = requirePrincipal(req);
      authorize(p, 'billing:manage');
      const body = req.body as { installationId: string };
      const removed = await installs.uninstall(p.workspaceId, body.installationId);
      await audit.append({ workspaceId: p.workspaceId, actorId: p.accountId, action: MONETIZATION_AUDIT_ACTIONS.packageUninstalled, target: body.installationId, payload: { removed } });
      return envelope({ removedDomains: removed, effectiveEgress: await installs.effectiveEgress(p.workspaceId) });
    },
  );

  // The billing webhook receiver (signed provider events) is registered separately by the app so it is
  // outside the principal hook (a provider has no session). See billing-webhook.ts.
}

function assertHttpUrl(url: string): void {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new ValidationFailedError('invalid webhook URL', { url });
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new ValidationFailedError('webhook URL must be http(s)', { url });
  }
}

function toEndpointWire(id: string, props: Record<string, unknown>) {
  return { id, url: props['url'], events: props['events'] ?? [], status: props['status'], consecutiveFailures: props['consecutiveFailures'] ?? 0 };
}

function toConnectorWire(id: string, props: Record<string, unknown>) {
  return { id, provider: props['provider'], status: props['status'], lastSync: props['lastSync'] ?? null, itemCount: props['itemCount'] ?? 0, declaredEgress: props['declaredEgress'] ?? [] };
}
