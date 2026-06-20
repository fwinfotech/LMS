import { describe, expect, it } from 'vitest';

import type { MentionResolverPort } from '../domain/ports';
import { MentionParser } from './mention-parser';

describe('049 MentionParser (INV-11 eligible-only)', () => {
  it('extracts distinct, normalized @handle tokens', () => {
    expect(MentionParser.extractHandles('hi @Alice and @bob, also @Alice')).toEqual([
      'alice',
      'bob',
    ]);
    expect(MentionParser.extractHandles('no mentions here')).toEqual([]);
  });

  it('resolves only to eligible participants and excludes the author', async () => {
    // resolver maps alice→A, bob→B; charlie (non-participant) is absent.
    const resolver: MentionResolverPort = {
      resolve: async (_t, _c, handles) =>
        handles.flatMap((h) => (h === 'alice' ? ['A'] : h === 'bob' ? ['B'] : [])),
    };
    const parser = new MentionParser(resolver);
    const ids = await parser.resolve('t', 'c', 'hey @alice @bob @charlie', 'B');
    expect(ids).toEqual(['A']); // bob is the author (B) → dropped; charlie not a participant → dropped
  });

  it('a body with no mentions resolves to no recipients (no resolver call needed)', async () => {
    const resolver: MentionResolverPort = { resolve: async () => ['SHOULD_NOT_APPEAR'] };
    const parser = new MentionParser(resolver);
    expect(await parser.resolve('t', 'c', 'plain text', 'author')).toEqual([]);
  });
});
