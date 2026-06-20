/**
 * Download-index (de)serialization (050). Persists the `DownloadedLesson[]` index behind 032's
 * `KeyValueStore` port (mem default for tests; AsyncStorage on device) under `DOWNLOADS_KEY`. The index is
 * a derived, reconcilable cache (Art. VIII) — never the source of delivery or completion authority.
 */
import type { KeyValueStore } from '../../offline/store';
import { DOWNLOADS_KEY } from './config';
import type { DownloadedLesson } from './types';

export const serializeIndex = (lessons: readonly DownloadedLesson[]): string =>
  JSON.stringify(lessons);

export const parseIndex = (raw: string | null): DownloadedLesson[] => {
  if (raw === null) return [];
  try {
    const parsed = JSON.parse(raw) as DownloadedLesson[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

/** Load the persisted download index (empty when nothing has been downloaded yet). */
export const loadIndex = async (store: KeyValueStore): Promise<DownloadedLesson[]> =>
  parseIndex(await store.getItem(DOWNLOADS_KEY));

/** Persist the download index so downloads survive an app restart (FR-003/007). */
export const saveIndex = (
  store: KeyValueStore,
  lessons: readonly DownloadedLesson[],
): Promise<void> => store.setItem(DOWNLOADS_KEY, serializeIndex(lessons));
