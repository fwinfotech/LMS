import { describe, expect, it } from 'vitest';

import { AsyncStorageKeyValueStore, MemoryAsyncStorage } from './async-storage';

describe('AsyncStorageKeyValueStore', () => {
  const make = () => new AsyncStorageKeyValueStore(new MemoryAsyncStorage());

  it('round-trips get/set/delete', async () => {
    const kv = make();
    expect(await kv.get('a')).toBeNull();
    await kv.set('a', '1');
    expect(await kv.get('a')).toBe('1');
    await kv.delete('a');
    expect(await kv.get('a')).toBeNull();
  });

  it('lists keys, optionally by prefix', async () => {
    const kv = make();
    await kv.set('mq:1', 'x');
    await kv.set('mq:2', 'y');
    await kv.set('other', 'z');
    expect((await kv.keys()).sort()).toEqual(['mq:1', 'mq:2', 'other']);
    expect((await kv.keys('mq:')).sort()).toEqual(['mq:1', 'mq:2']);
  });
});
