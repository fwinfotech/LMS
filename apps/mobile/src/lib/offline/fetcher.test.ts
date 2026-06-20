import { describe, expect, it } from 'vitest';

import { makeItemFetcher } from './fetcher';
import { createMemoryFileSystem, itemPath } from './file-system';

describe('item fetcher (050)', () => {
  it('writes bytes to the local path and returns the written size', async () => {
    const fs = createMemoryFileSystem(async () => new Uint8Array(256));
    const fetchItem = makeItemFetcher(fs);
    const path = itemPath('learner-1', 'lesson-1', 'item-1');
    const size = await fetchItem(path, 'https://cdn.local/signed');
    expect(size).toBe(256);
    expect((await fs.readItem(path))?.byteLength).toBe(256);
  });

  it('surfaces a fetch failure as a throw (so the manager can retain the item as failed)', async () => {
    const fs = createMemoryFileSystem(async () => {
      throw new Error('network');
    });
    const fetchItem = makeItemFetcher(fs);
    await expect(
      fetchItem(itemPath('learner-1', 'lesson-1', 'item-1'), 'https://cdn.local/x'),
    ).rejects.toThrow();
  });
});
