import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

import { type IndexFetcher, makeIndexFetcher } from '../lib/api';
import { STORAGE_BUDGET_BYTES } from '../lib/offline/config';
import {
  markValidated,
  planIndex,
  playableOffline,
  storageUsage,
} from '../lib/offline/download-manager';
import { driveDownload } from '../lib/offline/drive';
import { makeItemFetcher } from '../lib/offline/fetcher';
import { createMemoryFileSystem, type FileSystemPort } from '../lib/offline/file-system';
import { loadIndex, saveIndex } from '../lib/offline/storage';
import type { DownloadedLesson, StorageUsage } from '../lib/offline/types';
import { createMemoryStore, type KeyValueStore } from '../offline/store';

const BASE_URL = 'http://localhost:3000';

export interface DownloadOutcome {
  /** True once every item finished and the lesson is `available` offline (INV-1). */
  available: boolean;
  /** True when the budget was insufficient to fetch the lesson (FR-006, SC-007). */
  storageFull: boolean;
}

interface DownloadValue {
  /** The current download index (one entry per downloaded/in-progress lesson). */
  downloads: DownloadedLesson[];
  /** Download a lesson's assets for offline use; drives every item then persists. */
  download: (courseId: string, lessonId: string) => Promise<DownloadOutcome>;
  /** Remove a download and reclaim its storage (learner-driven only — never automatic, INV-5). */
  remove: (lessonId: string) => Promise<void>;
  /** Retry a failed download (re-fetches its still-pending/failed items). */
  retry: (lessonId: string) => Promise<DownloadOutcome>;
  /** Re-fetch a stale lesson under fresh links so it is playable again (INV-6). */
  revalidate: (courseId: string, lessonId: string) => Promise<DownloadOutcome>;
  /** Derived storage view for the Offline/Downloads screen. */
  storage: () => StorageUsage;
  /** Whether a lesson can be played offline right now (available AND not stale, INV-1/INV-6). */
  canPlay: (lessonId: string) => boolean;
  /** Look up a single download by lesson id. */
  find: (lessonId: string) => DownloadedLesson | undefined;
  /** Delete EVERY download for the learner and clear the index (sign-out wipe, slice 210). */
  wipeAll: () => Promise<number>;
}

const DownloadContext = createContext<DownloadValue | null>(null);

/**
 * Download provider (050). Coordinates the on-device download index: fetches a lesson's offline-index, drives
 * each item through the pure core, persists the index behind the `KeyValueStore` port, and exposes
 * storage/remove/retry/revalidate. The index is a derived, reconcilable cache (Art. VIII), hydrated on mount
 * so downloads survive a restart. All native concerns (filesystem, fetch) are behind injected ports.
 */
export const DownloadProvider = ({
  children,
  learnerId,
  store = createMemoryStore(),
  fs = createMemoryFileSystem(),
  index = makeIndexFetcher(BASE_URL, () => null),
  now = () => Date.now(),
  budget = STORAGE_BUDGET_BYTES,
}: {
  children: ReactNode;
  learnerId: string;
  store?: KeyValueStore;
  fs?: FileSystemPort;
  index?: IndexFetcher;
  now?: () => number;
  budget?: number;
}): ReactNode => {
  const [downloads, setDownloads] = useState<DownloadedLesson[]>([]);
  const fetchItem = useMemo(() => makeItemFetcher(fs), [fs]);

  useEffect(() => {
    void loadIndex(store).then(setDownloads);
  }, [store]);

  const persist = useCallback(
    (next: DownloadedLesson[]) => {
      setDownloads(next);
      void saveIndex(store, next);
    },
    [store],
  );

  /** Drive a planned lesson to completion via the pure orchestration, then persist the result. */
  const drive = useCallback(
    async (planned: DownloadedLesson, others: DownloadedLesson[]): Promise<DownloadOutcome> => {
      const result = await driveDownload(
        planned,
        others,
        learnerId,
        { fetchItem, removeLesson: fs.removeLesson.bind(fs), now },
        budget,
      );
      persist([...others, result.lesson]);
      return { available: result.available, storageFull: result.storageFull };
    },
    [budget, fetchItem, fs, learnerId, now, persist],
  );

  const download = useCallback(
    async (courseId: string, lessonId: string): Promise<DownloadOutcome> => {
      const others = downloads.filter((l) => l.lessonId !== lessonId);
      const view = await index(courseId, lessonId);
      const planned = planIndex(view, now());
      return drive(planned, others);
    },
    [downloads, drive, index, now],
  );

  const retry = useCallback(
    async (lessonId: string): Promise<DownloadOutcome> => {
      const lesson = downloads.find((l) => l.lessonId === lessonId);
      if (lesson === undefined) return { available: false, storageFull: false };
      const others = downloads.filter((l) => l.lessonId !== lessonId);
      return drive({ ...lesson, state: 'downloading' }, others);
    },
    [downloads, drive],
  );

  const revalidate = useCallback(
    async (courseId: string, lessonId: string): Promise<DownloadOutcome> => {
      // Re-fetch under fresh links (the offline-index always mints fresh links), then mark validated.
      const others = downloads.filter((l) => l.lessonId !== lessonId);
      await fs.removeLesson(learnerId, lessonId);
      const view = await index(courseId, lessonId);
      const planned = planIndex(view, now());
      const outcome = await drive(planned, others);
      if (outcome.available) {
        const refreshed = downloads.find((l) => l.lessonId === lessonId);
        if (refreshed !== undefined) {
          // markValidated re-stamps validatedAt; drive already persisted the available lesson.
          setDownloads((cur) =>
            cur.map((l) => (l.lessonId === lessonId ? markValidated(l, now()) : l)),
          );
        }
      }
      return outcome;
    },
    [downloads, drive, fs, index, learnerId, now],
  );

  const remove = useCallback(
    async (lessonId: string): Promise<void> => {
      await fs.removeLesson(learnerId, lessonId);
      persist(downloads.filter((l) => l.lessonId !== lessonId));
    },
    [downloads, fs, learnerId, persist],
  );

  const storage = useCallback(
    (): StorageUsage => storageUsage(downloads, budget),
    [downloads, budget],
  );

  const canPlay = useCallback(
    (lessonId: string): boolean => {
      const lesson = downloads.find((l) => l.lessonId === lessonId);
      return lesson !== undefined && playableOffline(lesson, now());
    },
    [downloads, now],
  );

  const find = useCallback(
    (lessonId: string): DownloadedLesson | undefined =>
      downloads.find((l) => l.lessonId === lessonId),
    [downloads],
  );

  const wipeAll = useCallback(async (): Promise<number> => {
    const reclaimed = await fs.removeAll(learnerId);
    persist([]);
    return reclaimed;
  }, [fs, learnerId, persist]);

  const value = useMemo<DownloadValue>(
    () => ({ downloads, download, remove, retry, revalidate, storage, canPlay, find, wipeAll }),
    [downloads, download, remove, retry, revalidate, storage, canPlay, find, wipeAll],
  );
  return <DownloadContext.Provider value={value}>{children}</DownloadContext.Provider>;
};

export const useDownloads = (): DownloadValue => {
  const ctx = useContext(DownloadContext);
  if (ctx === null) throw new Error('useDownloads must be used within DownloadProvider');
  return ctx;
};
