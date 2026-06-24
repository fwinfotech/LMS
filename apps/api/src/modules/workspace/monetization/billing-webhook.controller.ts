import { Controller, Headers, Inject, Post, type RawBodyRequest, Req, Res, UseFilters, VERSION_NEUTRAL } from '@nestjs/common';
import { envelope, isDomainError, SignatureInvalidError } from '@repo/novaflow-shared-kernel';
import type { Request, Response } from 'express';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { MONETIZATION_CONTEXT } from '../workspace.tokens';
import { MonetizationContext } from './monetization-context';

/**
 * The signed provider billing-webhook receiver (060 T033), ported from `billing-webhook.ts`. PUBLIC and
 * principal-less (a payment provider presents no session/API key). Verify the provider signature over the
 * EXACT raw bytes (rawBody) — a missing/forged signature is a typed SIGNATURE_INVALID (400) with a
 * hand-built body (NOT reshaped by the envelope) and ZERO subscription state change (FR-003); a valid event
 * is applied EXACTLY ONCE via the SubscriptionService dedup. Needs `rawBody: true` on the Nest app.
 */
@Controller({ version: VERSION_NEUTRAL })
@UseFilters(WorkspaceExceptionFilter)
export class BillingWebhookController {
  constructor(@Inject(MONETIZATION_CONTEXT) private readonly ctx: MonetizationContext) {}

  @Post('v1/billing/webhook')
  async webhook(
    @Req() req: RawBodyRequest<Request>,
    @Res() res: Response,
    @Headers('stripe-signature') stripeSig?: string,
    @Headers('x-provider-signature') providerSig?: string,
  ): Promise<void> {
    const raw = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify((req.body as unknown) ?? {});
    const signature = stripeSig ?? providerSig;
    try {
      // verifyEvent throws SIGNATURE_INVALID on a forged/unsigned event — zero state change.
      const event = this.ctx.billing.verifyEvent(raw, signature);
      const view = await this.ctx.subscriptions.applyEvent(event);
      res.json(envelope({ applied: true, status: view.status, planTier: view.planTier }));
    } catch (err) {
      if (isDomainError(err) && err instanceof SignatureInvalidError) {
        // Hand-built SCIM-style body — NOT reshaped by the envelope; no workspace context for a forged event.
        res.status(err.httpStatus).json({ error: { code: err.code, message: err.message }, meta: { requestId: String(req.headers['x-request-id'] ?? 'webhook') } });
        return;
      }
      throw err;
    }
  }
}
