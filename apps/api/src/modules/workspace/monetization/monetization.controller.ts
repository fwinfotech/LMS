import { randomBytes } from 'node:crypto';

import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, UseFilters, UseGuards, VERSION_NEUTRAL } from '@nestjs/common';
import { MONETIZATION_AUDIT_ACTIONS } from '@repo/audit';
import { buildConnectorDefinition, CONNECTOR_PROVIDERS } from '@repo/connectors';
import { parseManifest } from '@repo/marketplace';
import type { Pool } from '@repo/novaflow-database';
import { envelope, NotFoundError, ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { type EntitlementGate, type PolicyService } from '@repo/permissions';
import { WebhookTransport } from '@repo/workflow-engine';

import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { assertScope, authorize, policyPrincipal } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { MONETIZATION_CONTEXT, NOVAFLOW_POOL, POLICY_SERVICE } from '../workspace.tokens';
import { MonetizationContext } from './monetization-context';
import { WebhookDispatcher } from './webhook-dispatcher';

function assertHttpUrl(url: string): void {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new ValidationFailedError('invalid webhook URL', { url });
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new ValidationFailedError('webhook URL must be http(s)', { url });
}
const toEndpointWire = (id: string, props: Record<string, unknown>) => ({ id, url: props['url'], events: props['events'] ?? [], status: props['status'], consecutiveFailures: props['consecutiveFailures'] ?? 0 });
const toConnectorWire = (id: string, props: Record<string, unknown>) => ({ id, provider: props['provider'], status: props['status'], lastSync: props['lastSync'] ?? null, itemCount: props['itemCount'] ?? 0, declaredEgress: props['declaredEgress'] ?? [] });

/**
 * 060 monetization/ecosystem routes (billing, entitlements, usage, webhooks, connectors, marketplace),
 * ported from `routes-monetization.ts`. Role gate via billing:manage + the entitlement gate for plan-limited
 * resources through the ONE PolicyService.assertCan seam (FR-010). Audited via the concrete AuditService.
 * Bad input never 500s. The PUBLIC signed billing webhook lives in BillingWebhookController.
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class MonetizationController {
  private readonly dispatcher: WebhookDispatcher;

  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    @Inject(MONETIZATION_CONTEXT) private readonly ctx: MonetizationContext,
    @Inject(POLICY_SERVICE) private readonly policy: PolicyService,
  ) {
    const transport = new WebhookTransport({ sandbox: ctx.sandbox, quotas: { wallClockMs: ctx.config.webhookDeliveryTimeoutMs, maxExternalCalls: 1 } });
    this.dispatcher = new WebhookDispatcher({ pool: this.pool, graph: ctx.graph, transport, audit: ctx.audit, config: ctx.config });
  }

  /** Role+scope gate AND the entitlement gate through the one assertCan seam (FR-010). */
  private authorizeWithEntitlement(p: Principal, action: Parameters<typeof authorize>[1], gate: EntitlementGate): void {
    assertScope(p, action);
    this.policy.assertCan(policyPrincipal(p), action, { entitlement: gate });
  }

  // --- billing ---
  @Post('v1/billing/subscribe')
  @HttpCode(201)
  async subscribe(@CurrentPrincipal() p: Principal, @Body() body: { planTier?: string; seats?: number; paymentToken?: string }) {
    authorize(p, 'billing:manage');
    if (!body?.planTier) throw new ValidationFailedError('planTier is required', { field: 'planTier' });
    return envelope(await this.ctx.subscriptions.subscribe(p.workspaceId, p.accountId, body.planTier, body.seats ?? 0, body.paymentToken));
  }

  @Post('v1/billing/change-plan')
  @HttpCode(200)
  async changePlan(@CurrentPrincipal() p: Principal, @Body() body: { planTier?: string; seats?: number }) {
    authorize(p, 'billing:manage');
    if (!body?.planTier) throw new ValidationFailedError('planTier is required', { field: 'planTier' });
    return envelope(await this.ctx.subscriptions.changePlan(p.workspaceId, p.accountId, body.planTier, body.seats ?? 0));
  }

  @Post('v1/billing/cancel')
  @HttpCode(200)
  async cancel(@CurrentPrincipal() p: Principal) {
    authorize(p, 'billing:manage');
    return envelope(await this.ctx.subscriptions.cancel(p.workspaceId, p.accountId));
  }

  @Get('v1/billing')
  async getBilling(@CurrentPrincipal() p: Principal) {
    authorize(p, 'billing:manage');
    return envelope(await this.ctx.subscriptions.get(p.workspaceId));
  }

  // --- entitlements + usage ---
  @Get('v1/entitlements')
  async entitlements(@CurrentPrincipal() p: Principal) {
    const plan = await this.ctx.entitlements.resolve(p.workspaceId);
    const limits = plan.entitlements.limits;
    const consumption: Record<string, { limit: number; current: number }> = {};
    for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
      const r = await this.ctx.entitlements.checkLimit(p.workspaceId, key, 0);
      consumption[key] = { limit: r.limit ?? 0, current: r.current ?? 0 };
    }
    return envelope({ tier: plan.tier, flags: plan.entitlements.flags, limits: consumption });
  }

  @Get('v1/usage')
  async usage(@CurrentPrincipal() p: Principal, @Query('period') period?: string) {
    const periodKey = period ?? this.ctx.currentPeriod();
    return envelope({ period: periodKey, totals: await this.ctx.metering.periodTotals(p.workspaceId, periodKey) });
  }

  // --- webhooks ---
  @Post('v1/webhooks')
  @HttpCode(201)
  async createWebhook(@CurrentPrincipal() p: Principal, @Body() body: { url?: string; events?: string[] }) {
    const gate = await this.ctx.entitlements.limitGate(p.workspaceId, 'max_webhook_endpoints');
    this.authorizeWithEntitlement(p, 'billing:manage', gate);
    if (!body?.url || !Array.isArray(body.events)) throw new ValidationFailedError('url and events are required', {});
    assertHttpUrl(body.url);
    const secret = randomBytes(24).toString('hex');
    const node = await this.ctx.graph.createNode({
      workspaceId: p.workspaceId,
      type: 'WebhookEndpoint',
      createdBy: p.accountId,
      properties: { url: body.url, events: body.events, secret, status: 'active', consecutiveFailures: 0 },
    });
    await this.ctx.audit.append({ workspaceId: p.workspaceId, actorId: p.accountId, action: MONETIZATION_AUDIT_ACTIONS.webhookEndpointCreated, target: node.id, payload: { url: body.url } });
    return envelope(toEndpointWire(node.id, node.properties));
  }

  @Get('v1/webhooks')
  async listWebhooks(@CurrentPrincipal() p: Principal) {
    authorize(p, 'billing:manage');
    const nodes = await this.ctx.graph.query(p.workspaceId, { type: 'WebhookEndpoint', limit: 1000 });
    return envelope(nodes.map((n) => toEndpointWire(n.id, n.properties)));
  }

  @Get('v1/webhooks/:id/deliveries')
  async deliveries(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    authorize(p, 'billing:manage');
    await this.ctx.graph.getNode(p.workspaceId, id);
    const { rows } = await this.pool.query(
      `SELECT id, endpoint_id, logical_event_id, attempt, status, response_code, next_retry, created
       FROM webhook_deliveries WHERE workspace_id = $1 AND endpoint_id = $2 ORDER BY created DESC LIMIT 200`,
      [p.workspaceId, id],
    );
    return envelope(rows);
  }

  private async setEndpointState(p: Principal, id: string, suffix: 'disable' | 'enable' | 'rotate', status: string, action: string) {
    authorize(p, 'billing:manage');
    const node = await this.ctx.graph.getNode(p.workspaceId, id);
    const patch: Record<string, unknown> = suffix === 'rotate' ? { secret: randomBytes(24).toString('hex') } : { status };
    if (status === 'active') patch['consecutiveFailures'] = 0;
    const updated = await this.ctx.graph.updateNode(p.workspaceId, id, patch);
    await this.ctx.audit.append({ workspaceId: p.workspaceId, actorId: p.accountId, action, target: node.id, payload: {} });
    return envelope(toEndpointWire(updated.id, updated.properties));
  }

  @Post('v1/webhooks/:id/disable')
  @HttpCode(200)
  disable(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.setEndpointState(p, id, 'disable', 'disabled', MONETIZATION_AUDIT_ACTIONS.webhookEndpointDisabled);
  }

  @Post('v1/webhooks/:id/enable')
  @HttpCode(200)
  enable(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.setEndpointState(p, id, 'enable', 'active', MONETIZATION_AUDIT_ACTIONS.webhookEndpointEnabled);
  }

  @Post('v1/webhooks/:id/rotate')
  @HttpCode(200)
  rotate(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.setEndpointState(p, id, 'rotate', 'active', MONETIZATION_AUDIT_ACTIONS.webhookEndpointRotated);
  }

  @Post('v1/webhooks/dispatch')
  @HttpCode(200)
  async dispatch(@CurrentPrincipal() p: Principal, @Body() body: { eventType?: string; logicalEventId?: string; data?: unknown }) {
    authorize(p, 'billing:manage');
    if (!body?.eventType || !body.logicalEventId) throw new ValidationFailedError('eventType and logicalEventId are required', {});
    return envelope({ outcomes: await this.dispatcher.dispatch(p.workspaceId, body.eventType, body.logicalEventId, body.data ?? {}) });
  }

  // --- connectors ---
  @Post('v1/connectors')
  @HttpCode(201)
  async createConnector(@CurrentPrincipal() p: Principal, @Body() body: { provider?: string; credential?: string; config?: Record<string, unknown> }) {
    const gate = await this.ctx.entitlements.limitGate(p.workspaceId, 'max_active_connectors');
    this.authorizeWithEntitlement(p, 'billing:manage', gate);
    if (!body?.provider || !body.credential) throw new ValidationFailedError('provider and credential are required', {});
    const def = buildConnectorDefinition(body.provider, body.config ?? {});
    if (!def) throw new ValidationFailedError(`unknown connector provider '${body.provider}'`);
    const node = await this.ctx.graph.createNode({
      workspaceId: p.workspaceId,
      type: 'Connector',
      createdBy: p.accountId,
      properties: { provider: body.provider, config: body.config ?? {}, credentialRef: randomBytes(8).toString('hex'), declaredEgress: def.declaredEgress, status: 'active', lastSync: null, itemCount: 0 },
    });
    await this.pool.query(
      `INSERT INTO idempotency_keys (workspace_id, key, status, response) VALUES ($1, $2, 1, $3::jsonb)
       ON CONFLICT (workspace_id, key) DO UPDATE SET response = EXCLUDED.response`,
      [p.workspaceId, `connector-cred:${node.id}`, JSON.stringify({ credential: body.credential })],
    );
    await this.ctx.audit.append({ workspaceId: p.workspaceId, actorId: p.accountId, action: MONETIZATION_AUDIT_ACTIONS.connectorConnected, target: node.id, payload: { provider: body.provider } });
    return envelope(toConnectorWire(node.id, node.properties));
  }

  @Get('v1/connectors')
  async listConnectors(@CurrentPrincipal() p: Principal) {
    authorize(p, 'billing:manage');
    const nodes = await this.ctx.graph.query(p.workspaceId, { type: 'Connector', limit: 1000 });
    return envelope(nodes.map((n) => toConnectorWire(n.id, n.properties)));
  }

  @Get('v1/connectors/:id')
  async getConnector(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    authorize(p, 'billing:manage');
    const node = await this.ctx.graph.getNode(p.workspaceId, id);
    return envelope(toConnectorWire(node.id, node.properties));
  }

  @Post('v1/connectors/:id/sync')
  @HttpCode(200)
  async syncConnector(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    authorize(p, 'billing:manage');
    const node = await this.ctx.graph.getNode(p.workspaceId, id);
    const provider = String(node.properties['provider'] ?? '');
    const def = buildConnectorDefinition(provider, (node.properties['config'] as Record<string, unknown>) ?? {});
    if (!def) throw new ValidationFailedError(`unknown connector provider '${provider}'`);
    const cred = await this.pool.query<{ response: { credential?: string } }>(`SELECT response FROM idempotency_keys WHERE workspace_id = $1 AND key = $2`, [p.workspaceId, `connector-cred:${id}`]);
    const credential = cred.rows[0]?.response?.credential ?? '';
    const admin = new Set(this.ctx.config.egressAdminAllowlist);
    const effectiveEgress = this.ctx.config.egressAdminAllowlist.length > 0 ? def.declaredEgress.filter((d: string) => admin.has(d)) : [...def.declaredEgress];
    const result = await this.ctx.syncEngine.sync({ workspaceId: p.workspaceId, connectorId: id, definition: def, effectiveEgress, credential });
    await this.ctx.graph.updateNode(p.workspaceId, id, { lastSync: new Date().toISOString(), itemCount: result.nodesUpserted, status: result.status === 'quarantined' ? 'quarantined' : result.status === 'error' ? 'error' : 'active' });
    await this.ctx.audit.append({ workspaceId: p.workspaceId, actorId: p.accountId, action: result.status === 'quarantined' ? MONETIZATION_AUDIT_ACTIONS.connectorQuarantined : MONETIZATION_AUDIT_ACTIONS.connectorSynced, target: id, payload: { status: result.status, nodes: result.nodesUpserted } });
    return envelope({ ...result });
  }

  // --- marketplace ---
  @Post('v1/marketplace/packages')
  @HttpCode(201)
  async submitPackage(@CurrentPrincipal() p: Principal, @Body() body: { manifest?: unknown; bytes?: string; signature?: string; publicKey?: string }) {
    authorize(p, 'billing:manage');
    if (!body?.bytes || !body.signature || !body.publicKey) throw new ValidationFailedError('manifest, bytes, signature and publicKey are required', {});
    const manifest = parseManifest(body.manifest);
    const { pkg, scan, signed } = await this.ctx.installs.submit({ workspaceId: p.workspaceId, manifest, bytes: new Uint8Array(Buffer.from(body.bytes, 'base64')), signature: body.signature, publicKey: body.publicKey });
    if (!scan.ok) {
      await this.ctx.audit.append({ workspaceId: p.workspaceId, actorId: p.accountId, action: MONETIZATION_AUDIT_ACTIONS.packageGateFailed, target: pkg.id, payload: { reason: scan.reason } });
    }
    return envelope({ id: pkg.id, name: manifest.name, version: manifest.version, publisher: manifest.publisher, permissions: manifest.permissions, declaredEgress: manifest.declaredEgress, signed, scanOk: scan.ok, scanReason: scan.reason ?? null, installable: signed && scan.ok });
  }

  @Get('v1/marketplace/packages')
  async listPackages(@CurrentPrincipal() p: Principal) {
    const nodes = await this.ctx.graph.query(p.workspaceId, { type: 'MarketplacePackage', limit: 1000 });
    return envelope(nodes.map((n) => ({ id: n.id, ...n.properties })));
  }

  @Get('v1/marketplace/packages/:id')
  async getPackage(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    const pkg = await this.ctx.marketplaceStore.getPackage(p.workspaceId, id);
    if (!pkg) throw new NotFoundError('package not found', { id });
    return envelope({ id: pkg.id, name: pkg.manifest.name, version: pkg.manifest.version, publisher: pkg.manifest.publisher, permissions: pkg.manifest.permissions, declaredEgress: pkg.manifest.declaredEgress, scanOk: pkg.scanOk, scanReason: pkg.scanReason, installable: this.ctx.installs.isInstallable(pkg) });
  }

  @Post('v1/marketplace/install')
  @HttpCode(201)
  async install(@CurrentPrincipal() p: Principal, @Body() body: { packageId?: string }) {
    const gate = await this.ctx.entitlements.limitGate(p.workspaceId, 'marketplace_install_allowance');
    this.authorizeWithEntitlement(p, 'billing:manage', gate);
    if (!body?.packageId) throw new ValidationFailedError('packageId is required', { field: 'packageId' });
    const installed = await this.ctx.installs.install(p.workspaceId, body.packageId);
    await this.ctx.audit.append({ workspaceId: p.workspaceId, actorId: p.accountId, action: MONETIZATION_AUDIT_ACTIONS.packageInstalled, target: installed.id, payload: { packageId: body.packageId, domains: installed.contributedDomains } });
    return envelope({ installationId: installed.id, contributedDomains: installed.contributedDomains, effectiveEgress: await this.ctx.installs.effectiveEgress(p.workspaceId) });
  }

  @Post('v1/marketplace/uninstall')
  @HttpCode(200)
  async uninstall(@CurrentPrincipal() p: Principal, @Body() body: { installationId?: string }) {
    authorize(p, 'billing:manage');
    if (!body?.installationId) throw new ValidationFailedError('installationId is required', { field: 'installationId' });
    const removed = await this.ctx.installs.uninstall(p.workspaceId, body.installationId);
    await this.ctx.audit.append({ workspaceId: p.workspaceId, actorId: p.accountId, action: MONETIZATION_AUDIT_ACTIONS.packageUninstalled, target: body.installationId, payload: { removed } });
    return envelope({ removedDomains: removed, effectiveEgress: await this.ctx.installs.effectiveEgress(p.workspaceId) });
  }
}

// CONNECTOR_PROVIDERS is re-exported so a future DTO/enum can reference the same source of truth.
export { CONNECTOR_PROVIDERS };
