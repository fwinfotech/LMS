import { type KeyValueStore, MemoryKeyValueStore, NovaFlowClient, SyncEngine, type Transport } from '@repo/novaflow-api-client';
import { QueryClient } from '@tanstack/react-query';

import { createSessionStore, type SessionStore, storeAuthProvider } from '../store/session';
import { Journal } from './journal';
import { browserLocalStorage, LocalStorageKeyValueStore } from './local-storage';

export interface RuntimeConfig {
  baseUrl?: string;
  /** Inject a fake transport in tests; production uses the default FetchTransport. */
  transport?: Transport;
  /** Override the offline-queue store (tests pass a MemoryKeyValueStore). */
  store?: KeyValueStore;
  /** Initial connectivity (tests pass false to exercise offline). */
  online?: boolean;
}

export interface Runtime {
  queryClient: QueryClient;
  sessionStore: SessionStore;
  client: NovaFlowClient;
  /** Offline-first write engine: web writes route through this (OFFLINE-REPLAY). */
  engine: SyncEngine;
  /** Private per-day wrap-up journal, persisted to the same store. */
  journal: Journal;
}

function defaultStore(): KeyValueStore {
  const ls = browserLocalStorage();
  return ls ? new LocalStorageKeyValueStore(ls) : new MemoryKeyValueStore();
}

function defaultOnline(): boolean {
  const nav = (globalThis as { navigator?: { onLine?: boolean } }).navigator;
  return nav?.onLine ?? true;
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
  // The auth provider's refresh() calls back into the client (POST /v1/auth/refresh); we resolve the
  // client lazily through a holder to break the construction cycle (client needs the provider; the
  // provider's refresh needs the client).
  const holder: { client?: NovaFlowClient } = {};
  const client = new NovaFlowClient({
    baseUrl: config.baseUrl ?? defaultBaseUrl(),
    auth: storeAuthProvider(sessionStore, () => holder.client!),
    ...(config.transport ? { transport: config.transport } : {}),
  });
  holder.client = client;
  const store = config.store ?? defaultStore();
  const engine = new SyncEngine(client, { store, online: config.online ?? defaultOnline() });
  const journal = new Journal(store);
  return { queryClient, sessionStore, client, engine, journal };
}
