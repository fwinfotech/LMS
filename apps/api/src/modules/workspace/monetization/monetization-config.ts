/** The subset of server config the monetization stack needs (060). A dev/test default uses the in-memory
 * billing fake + a permissive sandbox so the gate stays green without a real Stripe/KMS. */
export interface MonetizationConfig {
  stripeSecretKey: string | undefined;
  stripeWebhookSecret: string | undefined;
  webhookDeliveryTimeoutMs: number;
  webhookRetryBaseMs: number;
  webhookQuarantineThreshold: number;
  egressAdminAllowlist: string[];
  sandboxWallClockMs: number;
}

export const DEFAULT_MONETIZATION_CONFIG: MonetizationConfig = {
  stripeSecretKey: process.env.STRIPE_SECRET_KEY?.trim() || undefined,
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET?.trim() || undefined,
  webhookDeliveryTimeoutMs: 5000,
  webhookRetryBaseMs: 1000,
  webhookQuarantineThreshold: 5,
  egressAdminAllowlist: [],
  sandboxWallClockMs: 5000,
};
