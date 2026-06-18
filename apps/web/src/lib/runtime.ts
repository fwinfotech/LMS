import { NovaFlowClient, type Transport } from '@novaflow/api-client';
import { QueryClient } from '@tanstack/react-query';

import { createSessionStore, type SessionStore, storeAuthProvider } from '../store/session';

export interface RuntimeConfig {
  baseUrl?: string;
  /** Inject a fake transport in tests; production uses the default FetchTransport. */
  transport?: Transport;
}

export interface Runtime {
  queryClient: QueryClient;
  sessionStore: SessionStore;
  client: NovaFlowClient;
}

function defaultBaseUrl(): string {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  return env?.['VITE_API_URL'] ?? 'http://localhost:3100';
}

/**
 * Build the app runtime: a QueryClient, a session store whose context changes PURGE the query cache
 * (WORKSPACE-PURGE), and a NovaFlowClient bound to that session for auth headers. Constructed once
 * per app (or per test), passed down via context.
 */
export function createRuntime(config: RuntimeConfig = {}): Runtime {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  const sessionStore = createSessionStore({ onContextChange: () => queryClient.clear() });
  const client = new NovaFlowClient({
    baseUrl: config.baseUrl ?? defaultBaseUrl(),
    auth: storeAuthProvider(sessionStore),
    ...(config.transport ? { transport: config.transport } : {}),
  });
  return { queryClient, sessionStore, client };
}
