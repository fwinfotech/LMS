import { MemoryKeyValueStore } from '@repo/novaflow-api-client';
import { describe, expect, it } from 'vitest';

import { Journal } from './journal';

/**
 * JOURNAL-PER-DATE: each day's wrap-up is an independent entry — writing one date never alters
 * another, an overwrite replaces in place, and entries survive a reload (a fresh Journal over the same
 * store reads them back). A journal that bled one day's notes into another would be worse than useless.
 */
describe('INVARIANT JOURNAL-PER-DATE', () => {
  it('reads back what was written for a date; other dates stay empty', async () => {
    const j = new Journal(new MemoryKeyValueStore());
    await j.write('2026-06-18', 'shipped 030');
    expect(await j.read('2026-06-18')).toBe('shipped 030');
    expect(await j.read('2026-06-19')).toBe(''); // independent
  });

  it('overwrites in place', async () => {
    const j = new Journal(new MemoryKeyValueStore());
    await j.write('2026-06-18', 'draft');
    await j.write('2026-06-18', 'final');
    expect(await j.read('2026-06-18')).toBe('final');
    expect(await j.dates()).toEqual(['2026-06-18']);
  });

  it('persists across a reload (new Journal, same store)', async () => {
    const store = new MemoryKeyValueStore();
    await new Journal(store).write('2026-06-18', 'persisted');
    expect(await new Journal(store).read('2026-06-18')).toBe('persisted');
  });

  it('lists dates with entries, sorted', async () => {
    const j = new Journal(new MemoryKeyValueStore());
    await j.write('2026-06-19', 'b');
    await j.write('2026-06-17', 'a');
    expect(await j.dates()).toEqual(['2026-06-17', '2026-06-19']);
  });
});
