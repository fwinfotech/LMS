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

/** A directory entry as returned by `react-native-fs` readDir. */
export interface RnfsDirEntry {
  path: string;
  size: number;
  isFile(): boolean;
  isDirectory(): boolean;
}

/** The minimal surface of `react-native-fs` this adapter needs. */
export interface RnfsLike {
  readonly DocumentDirectoryPath: string;
  mkdir(path: string): Promise<void>;
  downloadFile(options: { fromUrl: string; toFile: string }): {
    promise: Promise<{ bytesWritten: number; statusCode: number }>;
  };
  readFile(path: string, encoding: 'base64'): Promise<string>;
  unlink(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  readDir(path: string): Promise<RnfsDirEntry[]>;
}

const base64ToBytes = (b64: string): Uint8Array => {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

/**
 * RNFS-backed FileSystemPort (slice 209) — the device binding for downloaded media, writing under
 * `<DocumentDirectoryPath>/downloads/<learnerId>/<lessonId>/<itemId>`. DI over `RnfsLike` so the path,
 * size and recursive-delete logic is unit-testable; the real `react-native-fs` is injected in
 * src/native/persistence.ts. NOTE: not runtime-verified — QA on device.
 */
export const makeRnfsFileSystem = (rnfs: RnfsLike): FileSystemPort => {
  const abs = (rel: string): string => `${rnfs.DocumentDirectoryPath}/${rel}`;

  const dirSize = async (path: string): Promise<number> => {
    if (!(await rnfs.exists(path))) return 0;
    let total = 0;
    for (const entry of await rnfs.readDir(path)) {
      total += entry.isDirectory() ? await dirSize(entry.path) : entry.size;
    }
    return total;
  };

  const removeDir = async (path: string): Promise<number> => {
    if (!(await rnfs.exists(path))) return 0;
    const reclaimed = await dirSize(path);
    await rnfs.unlink(path);
    return reclaimed;
  };

  return {
    writeItem: async (localPath, url) => {
      const target = abs(localPath);
      await rnfs.mkdir(target.slice(0, target.lastIndexOf('/')));
      const { bytesWritten } = await rnfs.downloadFile({ fromUrl: url, toFile: target }).promise;
      return bytesWritten;
    },
    readItem: async (localPath) => {
      const target = abs(localPath);
      if (!(await rnfs.exists(target))) return null;
      return base64ToBytes(await rnfs.readFile(target, 'base64'));
    },
    removeLesson: (learnerId, lessonId) => removeDir(abs(`downloads/${learnerId}/${lessonId}`)),
    removeAll: (learnerId) => removeDir(abs(`downloads/${learnerId}`)),
    usedBytes: (learnerId) => dirSize(abs(`downloads/${learnerId}`)),
  };
};
