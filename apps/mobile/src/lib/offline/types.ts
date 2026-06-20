/**
 * On-device offline-download types (050). No server-side learning entity — these are derived, reconcilable
 * caches (Art. VIII) held in app-sandboxed, per-learner storage. The completion queue shape (032's
 * `PendingCompletion`) is reused unchanged from `../../offline/sync`.
 */

/** Overall state of a downloaded lesson. `available` is reachable only when every item is `available`. */
export type DownloadState = 'not_started' | 'downloading' | 'available' | 'failed' | 'stale';

/** State of a single downloaded item (one content/media file). */
export type ItemState = 'pending' | 'downloading' | 'available' | 'failed';

/** A single stored content/media file on the device belonging to a downloaded lesson. */
export interface DownloadItem {
  /** Stable id derived from the content block / asset (the server's `itemId`). */
  readonly itemId: string;
  /** The 013 MediaAsset id. */
  readonly assetId: string;
  /** Content/media kind from the 012 content block. */
  readonly kind: string;
  /** The 013 signed delivery link the item was (or will be) fetched under — never logged. */
  readonly url: string;
  /** Epoch ms the signed link expires (mirrors 013's expiresAt). */
  readonly expiresAt: number;
  readonly state: ItemState;
  /** On-device size of the fetched file (0 until fetched). */
  readonly bytes: number;
  /** Sandbox path the bytes were written to; played from here offline. Null until fetched. */
  readonly localPath: string | null;
}

/**
 * A lesson a learner marked for offline use, with an overall state, the bytes it occupies, and validation
 * timestamps. Composed of one or more `DownloadItem`s — the unit of "fully available offline".
 */
export interface DownloadedLesson {
  readonly lessonId: string;
  readonly courseId: string;
  readonly state: DownloadState;
  readonly items: readonly DownloadItem[];
  /** Total on-device bytes occupied by this lesson's items. */
  readonly bytes: number;
  /** Epoch ms the lesson first became `available` (null until all items present). */
  readonly availableAt: number | null;
  /** Epoch ms of the last successful validation (drives the 30-day window). */
  readonly validatedAt: number;
}

/** A view of what the offline-index endpoint returned, used to plan a download. */
export interface DownloadIndexView {
  readonly lessonId: string;
  readonly courseId: string;
  readonly items: readonly DownloadIndexItemView[];
}

export interface DownloadIndexItemView {
  readonly itemId: string;
  readonly assetId: string;
  readonly kind: string;
  readonly url: string;
  /** ISO-8601 string from the server. */
  readonly expiresAt: string;
  readonly sizeBytes: number;
}

/** Derived storage view for the Offline/Downloads screen. */
export interface StorageUsage {
  readonly total: number;
  readonly budget: number;
  readonly remaining: number;
  readonly perLesson: ReadonlyArray<{ lessonId: string; courseId: string; bytes: number }>;
}
