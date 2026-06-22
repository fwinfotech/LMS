import type { KeyValueStore } from '@repo/novaflow-api-client';

/**
 * Wrap-up journal (PRD §16) — a private, per-day note persisted to a KeyValueStore (localStorage on
 * web). Each date is an independent entry; writing one date never affects another, and entries
 * survive a reload (they live in the store). Device-local by design (the "private" in the spec).
 */
export class Journal {
  constructor(
    private readonly store: KeyValueStore,
    private readonly prefix = 'novaflow:journal:',
  ) {}

  private key(date: string): string {
    return this.prefix + date;
  }

  async read(date: string): Promise<string> {
    return (await this.store.get(this.key(date))) ?? '';
  }

  write(date: string, text: string): Promise<void> {
    return this.store.set(this.key(date), text);
  }

  async dates(): Promise<string[]> {
    const keys = await this.store.keys(this.prefix);
    return keys.map((k) => k.slice(this.prefix.length)).sort();
  }
}
