import type { SyncEngine } from '@repo/novaflow-api-client';
import { useEffect, useState } from 'react';

import { useRuntime } from '../lib/runtime-context';

export function useSyncEngine(): SyncEngine {
  return useRuntime().engine;
}

export interface SyncStatus {
  online: boolean;
  pending: number;
}

/** Subscribe to the sync engine's online state + pending-write count for the UI indicator. */
export function useSyncStatus(): SyncStatus {
  const engine = useSyncEngine();
  const [status, setStatus] = useState<SyncStatus>({ online: engine.isOnline(), pending: 0 });

  useEffect(() => {
    let active = true;
    const update = (): void => {
      void engine.pending().then((pending) => {
        if (active) setStatus({ online: engine.isOnline(), pending });
      });
    };
    update();
    const unsub = engine.subscribe(update);
    return () => {
      active = false;
      unsub();
    };
  }, [engine]);

  return status;
}

/** Wire browser connectivity events to the engine (flush on reconnect). */
export function useOnlineDetection(): void {
  const engine = useSyncEngine();
  useEffect(() => {
    const on = (): void => void engine.setOnline(true);
    const off = (): void => void engine.setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, [engine]);
}
