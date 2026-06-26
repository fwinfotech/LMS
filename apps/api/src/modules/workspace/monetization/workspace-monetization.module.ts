import { Module } from '@nestjs/common';

import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { ENTITLEMENT_GATE, MONETIZATION_CONFIG, MONETIZATION_CONTEXT } from '../workspace.tokens';
import { BillingWebhookController } from './billing-webhook.controller';
import { MonetizationController } from './monetization.controller';
import { DEFAULT_MONETIZATION_CONFIG } from './monetization-config';
import { MonetizationContext } from './monetization-context';

/**
 * Monetization module (Task 6 / M11, blueprint group 20 — the finale): billing/entitlements/usage/webhooks/
 * connectors/marketplace + the PUBLIC signed billing webhook. MonetizationContext is the composition root
 * (monetization-local graph with the 9 node types + `closes` edge; billing fake/Stripe behind BillingPort;
 * subscription/metering/entitlement/sync/marketplace services). Reuses NOVAFLOW_POOL + POLICY_SERVICE.
 */
@Module({
  imports: [WorkspaceSharedModule],
  controllers: [MonetizationController, BillingWebhookController],
  providers: [
    { provide: MONETIZATION_CONFIG, useValue: DEFAULT_MONETIZATION_CONFIG },
    { provide: MONETIZATION_CONTEXT, useClass: MonetizationContext },
    // Narrow entitlement-flag gate for the share module's embed plan-gate (FR-026) — the same
    // EntitlementService the monetization routes use, exposed as a minimal port (hasFlag only).
    { provide: ENTITLEMENT_GATE, useFactory: (ctx: MonetizationContext) => ctx.entitlements, inject: [MONETIZATION_CONTEXT] },
  ],
  exports: [ENTITLEMENT_GATE],
})
export class WorkspaceMonetizationModule {}
