import { createApiClient } from '@repo/conferencing-api-client';
import { useQuery } from '@tanstack/react-query';

const envBaseUrl: unknown = import.meta.env.VITE_API_URL;
const baseUrl: string =
  typeof envBaseUrl === 'string' && envBaseUrl !== '' ? envBaseUrl : 'http://localhost:3000';

// Resolve `globalThis.fetch` at call time rather than letting openapi-fetch
// capture it at construction. This module's client is created at import (before
// a test's MSW `server.listen()` patches fetch); a lazy reference ensures the
// patched fetch is used so the single typed mock layer (Article XX) intercepts.
export const apiClient = createApiClient(baseUrl, {
  fetch: (...args: Parameters<typeof fetch>) => globalThis.fetch(...args),
});

/**
 * Health status straight from the generated OpenAPI client — response types
 * come from @repo/conferencing-api-client's generated schema, never hand-written.
 */
export function useHealth() {
  return useQuery({
    queryKey: ['health'],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/health');
      if (error !== undefined || data === undefined) {
        throw new Error('Health check failed');
      }
      return data;
    },
  });
}
