import { Module } from '@nestjs/common';

import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { MONETIZATION_CONFIG, MONETIZATION_CONTEXT } from '../workspace.tokens';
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
  ],
})
export class WorkspaceMonetizationModule {}
