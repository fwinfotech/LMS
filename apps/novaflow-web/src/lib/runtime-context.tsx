import type { NovaFlowClient } from '@repo/novaflow-api-client';
import { QueryClientProvider } from '@tanstack/react-query';
import { createContext, type ReactNode, useContext } from 'react';

import type { SessionState } from '../store/session';
import type { Runtime } from './runtime';

const RuntimeContext = createContext<Runtime | null>(null);

export function RuntimeProvider({ runtime, children }: { runtime: Runtime; children: ReactNode }) {
  return (
    <RuntimeContext.Provider value={runtime}>
      <QueryClientProvider client={runtime.queryClient}>{children}</QueryClientProvider>
    </RuntimeContext.Provider>
  );
}

export function useRuntime(): Runtime {
  const rt = useContext(RuntimeContext);
  if (!rt) throw new Error('useRuntime must be used within a RuntimeProvider');
  return rt;
}

export function useClient(): NovaFlowClient {
  return useRuntime().client;
}

/** Subscribe to a slice of session state (re-renders on change). */
export function useSession<T>(selector: (state: SessionState) => T): T {
  return useRuntime().sessionStore(selector);
}
