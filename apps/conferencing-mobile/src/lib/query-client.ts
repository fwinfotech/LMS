import { QueryClient } from '@tanstack/react-query';

/** Shared TanStack Query client (mirrors apps/web defaults). */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        refetchOnWindowFocus: false,
      },
      mutations: {
        retry: false,
      },
    },
  });
}
