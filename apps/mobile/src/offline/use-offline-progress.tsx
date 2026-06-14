import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

import { type CompletionSender, makeCompletionSender } from '../lib/api';
import { createMemoryStore, type KeyValueStore, loadQueue, saveQueue } from './store';
import { enqueue, type PendingCompletion, replay } from './sync';

interface OfflineValue {
  pending: PendingCompletion[];
  syncing: boolean;
  markComplete: (courseId: string, lessonId: string) => void;
  sync: () => Promise<void>;
}

const OfflineContext = createContext<OfflineValue | null>(null);

const BASE_URL = 'http://localhost:3000';

/**
 * Offline progress provider (032). Captures completions locally (persisted via the store port) and
 * replays them through the idempotent sender on demand / reconnect. State is the single source of truth;
 * the persisted queue is rehydrated on mount so progress survives an app restart.
 */
export const OfflineProvider = ({
  children,
  store = createMemoryStore(),
  sender = makeCompletionSender(BASE_URL, () => null),
}: {
  children: ReactNode;
  store?: KeyValueStore;
  sender?: CompletionSender;
}): ReactNode => {
  const [pending, setPending] = useState<PendingCompletion[]>([]);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    void loadQueue(store).then(setPending);
  }, [store]);

  const persist = useCallback(
    (next: PendingCompletion[]) => {
      setPending(next);
      void saveQueue(store, next);
    },
    [store],
  );

  const markComplete = useCallback(
    (courseId: string, lessonId: string) => {
      persist(enqueue(pending, { courseId, lessonId, capturedAt: Date.now() }));
    },
    [pending, persist],
  );

  const sync = useCallback(async () => {
    setSyncing(true);
    try {
      const { remaining } = await replay(pending, sender);
      persist(remaining);
    } finally {
      setSyncing(false);
    }
  }, [pending, persist, sender]);

  const value = useMemo<OfflineValue>(
    () => ({ pending, syncing, markComplete, sync }),
    [pending, syncing, markComplete, sync],
  );
  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>;
};

export const useOfflineProgress = (): OfflineValue => {
  const ctx = useContext(OfflineContext);
  if (ctx === null) throw new Error('useOfflineProgress must be used within OfflineProvider');
  return ctx;
};
