/**
 * App configuration (slice 201). Replaces the base URLs and org id that were hardcoded across
 * lms-auth.ts / OfflineProvider / DownloadProvider. Values are overridable at startup via
 * `configure(...)`; wiring a native env source (react-native-config) is a documented follow-up.
 */
export interface AppConfig {
  /** API base URL INCLUDING the `/v1` prefix (the OpenAPI paths are prefix-relative). */
  apiBaseUrl: string;
  /**
   * Org/tenant id sent on the UNAUTHENTICATED login request (before a token exists). Authenticated
   * requests derive their org from the token's `tenantId` claim instead — see `resolveTenantId`.
   */
  loginOrgId: string;
}

const DEFAULTS: AppConfig = {
  apiBaseUrl: 'http://localhost:3000/v1',
  loginOrgId: '00000000-0000-7000-8000-000000000001',
};

let current: AppConfig = { ...DEFAULTS };

export function getConfig(): AppConfig {
  return current;
}

export function configure(overrides: Partial<AppConfig>): void {
  current = { ...current, ...overrides };
}

/** Test helper: restore the built-in defaults. */
export function resetConfig(): void {
  current = { ...DEFAULTS };
}
