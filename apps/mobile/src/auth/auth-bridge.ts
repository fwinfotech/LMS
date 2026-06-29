import type { AuthBridge } from '@repo/api-client';

import { resolveTenantId } from '../lib/jwt';

/**
 * Builds the api-client `AuthBridge` from a live access-token getter and an optional refresh callback
 * (slice 203). `getOrgId` derives the tenant from the CURRENT token's claims, so every authenticated
 * request is scoped to the signed-in user's org — never a constant.
 */
export function createAuthBridge(deps: {
  getAccessToken: () => string | null;
  refresh?: () => Promise<boolean>;
}): AuthBridge {
  const bridge: AuthBridge = {
    getAccessToken: deps.getAccessToken,
    getOrgId: () => resolveTenantId(deps.getAccessToken()),
  };
  if (deps.refresh) bridge.refresh = deps.refresh;
  return bridge;
}
