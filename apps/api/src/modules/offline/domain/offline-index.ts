/**
 * Download-index read model (050). The set of content/media items that make a published lesson playable
 * offline, each with a fresh short-lived 013 signed delivery link. No new server-side learning entity —
 * this is a read-only composition of 012 content blocks + 013 signing.
 */
export interface DownloadIndexItem {
  /** Stable id derived from the content block (the device keys per-item progress on this). */
  itemId: string;
  /** The 013 MediaAsset id (the content block's assetKey). */
  assetId: string;
  /** Content/media kind from the 012 content block (e.g. video | file). */
  kind: string;
  /** The 013 signed delivery link the device fetches the bytes under (never logged). */
  url: string;
  /** ISO-8601 instant the signed link expires (mirrors 013's expiresAt). */
  expiresAt: string;
  /** Declared on-device size in bytes (from the 013 MediaAsset). */
  sizeBytes: number;
}

export interface DownloadIndexView {
  lessonId: string;
  courseId: string;
  items: DownloadIndexItem[];
}

/**
 * What the offline-index use case reads from infrastructure. Pure-logic boundary (Art. III): no HTTP/SQL
 * leaks into the application service; the adapter resolves published-lesson + deliverable assets + signing.
 */
export interface DownloadableAsset {
  /** The content block id (becomes the item id). */
  blockId: string;
  /** The 013 MediaAsset id (the assetKey). */
  assetId: string;
  /** Content block kind. */
  kind: string;
  /** Declared size in bytes from the resolved MediaAsset. */
  sizeBytes: number;
  /** Fresh 013 signed link. */
  url: string;
  /** ISO-8601 link expiry. */
  expiresAt: string;
}

export interface OfflineIndexReader {
  /** True iff the lesson is a published, non-deleted lesson of the course in this tenant. */
  isPublishedLesson(tenantId: string, courseId: string, lessonId: string): Promise<boolean>;
  /**
   * The lesson's downloadable, currently-deliverable assets — one per assetKey-bearing content block whose
   * MediaAsset is `available`. Each carries a freshly issued 013 signed link. Non-deliverable assets are
   * omitted. Tenant-filtered on every read (Art. IV).
   */
  deliverableAssets(
    tenantId: string,
    learnerId: string,
    courseId: string,
    lessonId: string,
  ): Promise<DownloadableAsset[]>;
}
