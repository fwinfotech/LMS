import { describe, expect, it } from 'vitest';

import { COMPLETIONS_KEY, DOWNLOADS_KEY } from './config';
import { createMemoryEncryptedStore } from './encrypted-store';

describe('EncryptedStore at-rest binding (050)', () => {
  it('protected get/set/remove round-trip', async () => {
    const store = createMemoryEncryptedStore();
    await store.setItem('k', 'secret');
    expect(await store.getItem('k')).toBe('secret');
    await store.removeItem('k');
    expect(await store.getItem('k')).toBeNull();
  });

  it('clearAll leaves NO key readable (sign-out clears everything at rest, INV-7)', async () => {
    const store = createMemoryEncryptedStore();
    await store.setItem(COMPLETIONS_KEY, '[{"courseId":"c","lessonId":"l","capturedAt":1}]');
    await store.setItem(DOWNLOADS_KEY, '[{"lessonId":"l"}]');
    expect(await store.keys()).toHaveLength(2);

    await store.clearAll();

    expect(await store.keys()).toEqual([]);
    expect(await store.getItem(COMPLETIONS_KEY)).toBeNull();
    expect(await store.getItem(DOWNLOADS_KEY)).toBeNull();
  });
});
