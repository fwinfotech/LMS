import { describe, expect, it } from 'vitest';

import { createMemoryFileSystem, itemPath } from './file-system';

const bytesOf = (n: number) => new Uint8Array(n);

describe('FileSystemPort in-memory fake (050)', () => {
  it('writeItem stores bytes, readItem reads them back, returns the written size', async () => {
    const fs = createMemoryFileSystem(async (url) => bytesOf(url.includes('big') ? 500 : 100));
    const path = itemPath('learner-1', 'lesson-1', 'item-1');
    const size = await fs.writeItem(path, 'https://cdn.local/small');
    expect(size).toBe(100);
    const read = await fs.readItem(path);
    expect(read?.byteLength).toBe(100);
  });

  it('removeLesson deletes only that lesson directory and reclaims its bytes (SC-006)', async () => {
    const fs = createMemoryFileSystem(async () => bytesOf(100));
    await fs.writeItem(itemPath('learner-1', 'lesson-1', 'a'), 'u');
    await fs.writeItem(itemPath('learner-1', 'lesson-1', 'b'), 'u');
    await fs.writeItem(itemPath('learner-1', 'lesson-2', 'c'), 'u');
    expect(await fs.usedBytes('learner-1')).toBe(300);

    const reclaimed = await fs.removeLesson('learner-1', 'lesson-1');
    expect(reclaimed).toBe(200);
    expect(await fs.usedBytes('learner-1')).toBe(100); // lesson-2 untouched
    expect(await fs.readItem(itemPath('learner-1', 'lesson-2', 'c'))).not.toBeNull();
  });

  it('removeLesson scopes to the LEARNER directory (never another learner)', async () => {
    const fs = createMemoryFileSystem(async () => bytesOf(100));
    await fs.writeItem(itemPath('learner-1', 'lesson-1', 'a'), 'u');
    await fs.writeItem(itemPath('learner-2', 'lesson-1', 'a'), 'u');
    await fs.removeLesson('learner-1', 'lesson-1');
    expect(await fs.usedBytes('learner-1')).toBe(0);
    expect(await fs.usedBytes('learner-2')).toBe(100); // a different learner's bytes survive
  });

  it('removeAll wipes every download for a learner (sign-out wipe)', async () => {
    const fs = createMemoryFileSystem(async () => bytesOf(100));
    await fs.writeItem(itemPath('learner-1', 'lesson-1', 'a'), 'u');
    await fs.writeItem(itemPath('learner-1', 'lesson-2', 'b'), 'u');
    const reclaimed = await fs.removeAll('learner-1');
    expect(reclaimed).toBe(200);
    expect(await fs.usedBytes('learner-1')).toBe(0);
  });
});
