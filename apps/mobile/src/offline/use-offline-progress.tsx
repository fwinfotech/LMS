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
import { enqueue, type PendingCompletion, replay, type ReplayOutcome } from './sync';

interface OfflineValue {
  pending: PendingCompletion[];
  syncing: boolean;
  markComplete: (courseId: string, lessonId: string) => void;
  sync: () => Promise<void>;
  /** Replay the queue and return the outcome (used by the sign-out wipe, slice 210). */
  flush: () => Promise<ReplayOutcome>;
  /** Clear the persisted completion queue (sign-out wipe). */
  clear: () => Promise<void>;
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

  const flush = useCallback(async (): Promise<ReplayOutcome> => {
    const outcome = await replay(pending, sender);
    persist(outcome.remaining);
    return outcome;
  }, [pending, persist, sender]);

  const clear = useCallback(async (): Promise<void> => {
    persist([]);
  }, [persist]);

  const value = useMemo<OfflineValue>(
    () => ({ pending, syncing, markComplete, sync, flush, clear }),
    [pending, syncing, markComplete, sync, flush, clear],
  );
  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>;
};

export const useOfflineProgress = (): OfflineValue => {
  const ctx = useContext(OfflineContext);
  if (ctx === null) throw new Error('useOfflineProgress must be used within OfflineProvider');
  return ctx;
};
