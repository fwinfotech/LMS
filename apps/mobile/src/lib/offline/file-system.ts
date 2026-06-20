/**
 * Filesystem port for downloaded bytes (050). On device this binds to RNFS writing under a per-learner
 * directory `downloads/<learnerId>/<lessonId>/<itemId>`; in tests an in-memory fake is used so the pure
 * logic stays runnable in CI (Complexity Tracking — the real RNFS binding is a documented native follow-up).
 */
export interface FileSystemPort {
  /** Download the bytes at `url` to `localPath`; resolves the written byte count. */
  writeItem(localPath: string, url: string): Promise<number>;
  /** Read previously written bytes back (offline playback reads from the local path). */
  readItem(localPath: string): Promise<Uint8Array | null>;
  /** Delete a lesson's per-learner directory and everything under it; resolves the bytes reclaimed. */
  removeLesson(learnerId: string, lessonId: string): Promise<number>;
  /** Delete EVERY download for a learner (used by the sign-out wipe); resolves the bytes reclaimed. */
  removeAll(learnerId: string): Promise<number>;
  /** Total bytes currently stored across all of a learner's downloads. */
  usedBytes(learnerId: string): Promise<number>;
}

/** The canonical per-learner local path for an item (stable, derivable). */
export const itemPath = (learnerId: string, lessonId: string, itemId: string): string =>
  `downloads/${learnerId}/${lessonId}/${itemId}`;

/** The per-learner-and-lesson directory prefix. */
const lessonPrefix = (learnerId: string, lessonId: string): string =>
  `downloads/${learnerId}/${lessonId}/`;
const learnerPrefix = (learnerId: string): string => `downloads/${learnerId}/`;

/**
 * In-memory FileSystemPort fake. `fetchBytes` lets a test inject the bytes a URL "returns" (and throw to
 * simulate a fetch failure). No native dependency — used as the default and in unit tests.
 */
export const createMemoryFileSystem = (
  fetchBytes: (url: string) => Promise<Uint8Array> = async () => new Uint8Array(0),
): FileSystemPort => {
  const files = new Map<string, Uint8Array>();
  return {
    writeItem: async (localPath, url) => {
      const bytes = await fetchBytes(url);
      files.set(localPath, bytes);
      return bytes.byteLength;
    },
    readItem: async (localPath) => files.get(localPath) ?? null,
    removeLesson: async (learnerId, lessonId) => {
      const prefix = lessonPrefix(learnerId, lessonId);
      let reclaimed = 0;
      for (const [path, bytes] of [...files.entries()]) {
        if (path.startsWith(prefix)) {
          reclaimed += bytes.byteLength;
          files.delete(path);
        }
      }
      return reclaimed;
    },
    removeAll: async (learnerId) => {
      const prefix = learnerPrefix(learnerId);
      let reclaimed = 0;
      for (const [path, bytes] of [...files.entries()]) {
        if (path.startsWith(prefix)) {
          reclaimed += bytes.byteLength;
          files.delete(path);
        }
      }
      return reclaimed;
    },
    usedBytes: async (learnerId) => {
      const prefix = learnerPrefix(learnerId);
      let total = 0;
      for (const [path, bytes] of files.entries()) {
        if (path.startsWith(prefix)) total += bytes.byteLength;
      }
      return total;
    },
  };
};
