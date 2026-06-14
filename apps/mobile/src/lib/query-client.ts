import { QueryClient } from '@tanstack/react-query';

/** TanStack Query owns server state on mobile too (Art. XIX). */
export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 30_000 } },
});
