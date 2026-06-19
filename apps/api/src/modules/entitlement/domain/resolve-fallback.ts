import type { FallbackPolicy } from './entitlement-decision';

/**
 * The pure, environment-driven fallback rule (FR-003). Used ONLY when no real entitlement provider is
 * present:
 *
 *   - `production` fails closed automatically → `deny` (paid content is never silently free);
 *   - every other environment keeps today's behavior → `allow`;
 *   - an operator override (`ENTITLEMENT_FALLBACK_POLICY`) wins in either direction.
 *
 * Both inputs are injected (never read from the global environment) so the rule is deterministic.
 */
export const resolveFallback = (nodeEnv: string, override?: FallbackPolicy): FallbackPolicy =>
  override ?? (nodeEnv === 'production' ? 'deny' : 'allow');
