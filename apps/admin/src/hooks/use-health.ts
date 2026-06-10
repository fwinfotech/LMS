import { useQuery } from '@tanstack/react-query';
import { createApiClient } from '@repo/api-client';

const envBaseUrl: unknown = import.meta.env.VITE_API_URL;
const baseUrl: string =
  typeof envBaseUrl === 'string' && envBaseUrl !== ''
    ? envBaseUrl
    : 'http://localhost:3000';

export const apiClient = createApiClient(baseUrl);

/**
 * Health status straight from the generated OpenAPI client — response types
 * come from @repo/api-client's generated schema, never hand-written.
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
