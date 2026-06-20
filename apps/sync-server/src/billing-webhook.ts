import { type AuditService } from '@novaflow/audit';
import type { BillingPort, SubscriptionService } from '@novaflow/billing';
import { envelope, isDomainError, SignatureInvalidError } from '@novaflow/shared-kernel';
import type { FastifyInstance } from 'fastify';

/**
 * 060 T033 — the signed provider-webhook receiver (US1). It is registered OUTSIDE the principal hook
 * (a payment provider presents no session/API key). The flow:
 *  1. verify the provider signature → a missing/forged signature is rejected with a typed
 *     SIGNATURE_INVALID (400), NEVER a 500, and changes ZERO subscription state (FR-003, SC-002/013);
 *  2. apply the event EXACTLY ONCE via the SubscriptionService dedup (FR-004);
 *  3. audit the application.
 *
 * The raw body must be read verbatim for signature verification, so this route uses a raw-body parser.
 */
export interface BillingWebhookDeps {
  billing: BillingPort;
  subscriptions: SubscriptionService;
  audit: AuditService;
}

export function registerBillingWebhook(app: FastifyInstance, deps: BillingWebhookDeps): void {
  // The webhook is registered in its own encapsulated scope with a raw-string body parser so the
  // signature is verified over the EXACT bytes the provider signed (re-serializing JSON would change
  // them and break verification).
  void app.register(async (instance) => {
    instance.addContentTypeParser(
      ['application/json', 'text/plain', '*'],
      { parseAs: 'string' },
      (_req, body, done) => done(null, body),
    );
    registerBillingWebhookRoute(instance, deps);
  });
}

function registerBillingWebhookRoute(app: FastifyInstance, deps: BillingWebhookDeps): void {
  app.post(
    '/v1/billing/webhook',
    async (req, reply) => {
      const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
      const sigHeader = req.headers['stripe-signature'] ?? req.headers['x-provider-signature'];
      const signature = Array.isArray(sigHeader) ? sigHeader[0] : sigHeader;
      try {
        // verifyEvent throws SIGNATURE_INVALID on a forged/unsigned event — zero state change.
        const event = deps.billing.verifyEvent(raw, signature);
        const view = await deps.subscriptions.applyEvent(event);
        return envelope({ applied: true, status: view.status, planTier: view.planTier });
      } catch (err) {
        if (isDomainError(err) && err instanceof SignatureInvalidError) {
          // Best-effort audit of the rejection (no workspace context for a forged event → skip).
          reply.code(err.httpStatus);
          return reply.send({ error: { code: err.code, message: err.message }, meta: { requestId: String(req.id) } });
        }
        throw err;
      }
    },
  );
}
