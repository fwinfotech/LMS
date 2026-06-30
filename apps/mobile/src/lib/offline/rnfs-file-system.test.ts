import { describe, expect, it } from 'vitest';

import { itemPath, makeRnfsFileSystem, type RnfsLike } from './file-system';

/** A fake react-native-fs modelling a file tree as an absolute-path → bytes map. */
function fakeRnfs(): RnfsLike {
  const files = new Map<string, Uint8Array>();
  return {
    DocumentDirectoryPath: '/doc',
    mkdir: async () => {},
    downloadFile: ({ fromUrl, toFile }) => ({
      promise: (async () => {
        const bytes = new Uint8Array(fromUrl.length); // deterministic size = url length
        files.set(toFile, bytes);
        return { bytesWritten: bytes.byteLength, statusCode: 200 };
      })(),
    }),
    readFile: async (path) => {
      const bytes = files.get(path);
      if (bytes === undefined) throw new Error('ENOENT');
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return btoa(binary);
    },
    unlink: async (path) => {
      const prefix = `${path}/`;
      for (const key of [...files.keys()]) {
        if (key === path || key.startsWith(prefix)) files.delete(key);
      }
    },
    exists: async (path) => {
      const prefix = `${path}/`;
      for (const key of files.keys()) if (key === path || key.startsWith(prefix)) return true;
      return false;
    },
    readDir: async (dir) => {
      const prefix = `${dir}/`;
      const children = new Map<string, { isDir: boolean; size: number; path: string }>();
      for (const [p, bytes] of files) {
        if (!p.startsWith(prefix)) continue;
        const rest = p.slice(prefix.length);
        const slash = rest.indexOf('/');
        if (slash === -1) {
          children.set(rest, { isDir: false, size: bytes.byteLength, path: p });
        } else {
          const name = rest.slice(0, slash);
          if (!children.has(name))
            children.set(name, { isDir: true, size: 0, path: prefix + name });
        }
      }
      return [...children.values()].map((ch) => ({
        path: ch.path,
        size: ch.size,
        isFile: () => !ch.isDir,
        isDirectory: () => ch.isDir,
      }));
    },
  };
}

describe('makeRnfsFileSystem', () => {
  it('writes an item via downloadFile and reads it back', async () => {
    const fs = makeRnfsFileSystem(fakeRnfs());
    const path = itemPath('L', 'les1', 'i1');
    const written = await fs.writeItem(path, 'http://x/abc'); // url length 12
    expect(written).toBe(12);
    expect((await fs.readItem(path))?.byteLength).toBe(12);
  });

  it('readItem returns null when the file is absent', async () => {
    const fs = makeRnfsFileSystem(fakeRnfs());
    expect(await fs.readItem(itemPath('L', 'les1', 'missing'))).toBeNull();
  });

  it('usedBytes sums a learner directory and removeAll reclaims + clears it', async () => {
    const fs = makeRnfsFileSystem(fakeRnfs());
    await fs.writeItem(itemPath('L', 'les1', 'i1'), 'http://x/aaaa'); // 13
    await fs.writeItem(itemPath('L', 'les2', 'i2'), 'http://x/bb'); // 11
    expect(await fs.usedBytes('L')).toBe(24);
    expect(await fs.removeAll('L')).toBe(24);
    expect(await fs.usedBytes('L')).toBe(0);
  });

  it('removeLesson removes only that lesson', async () => {
    const fs = makeRnfsFileSystem(fakeRnfs());
    await fs.writeItem(itemPath('L', 'les1', 'i1'), 'http://x/aaaa'); // 13
    await fs.writeItem(itemPath('L', 'les2', 'i2'), 'http://x/bb'); // 11
    expect(await fs.removeLesson('L', 'les1')).toBe(13);
    expect(await fs.usedBytes('L')).toBe(11);
  });
});
