import { QueryClient } from '@tanstack/react-query';

/** TanStack Query owns server state (Art. XIX). No server data is duplicated into a client store. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 30_000, refetchOnWindowFocus: false },
  },
});
