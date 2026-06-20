import { describe, expect, it } from 'vitest';

import type { IndexUpdate, IndexUpdateRepository } from '../domain/ports';
import { type CourseChangeSignal, SearchIndexingService } from './search-indexing.service';

interface EnqueueArgs {
  id: string;
  tenantId: string;
  courseId: string;
  op: string;
  dedupeKey: string;
  now: Date;
}

const fakeLedger = (sink: EnqueueArgs[]): IndexUpdateRepository => ({
  enqueue: async (input) => {
    sink.push(input);
  },
  claimBatch: async (): Promise<IndexUpdate[]> => [],
  markProcessed: async () => undefined,
  markFailed: async () => undefined,
});

const fixedClock = { now: () => new Date('2026-06-20T00:00:00Z') };
let counter = 0;
const ids = { uuid: () => `id-${++counter}` };

describe('047 SearchIndexingService — event → one ledger row', () => {
  it('maps publish/edit/review to upsert and unpublish/remove to remove', async () => {
    const sink: EnqueueArgs[] = [];
    const svc = new SearchIndexingService(fakeLedger(sink), fixedClock, ids);
    const base = { tenantId: 't', courseId: 'c', sourceEventId: 'e1' };
    const kinds: Array<[CourseChangeSignal['kind'], string]> = [
      ['published', 'upsert'],
      ['edited', 'upsert'],
      ['reviewed', 'upsert'],
      ['unpublished', 'remove'],
      ['removed', 'remove'],
    ];
    for (const [kind] of kinds) {
      await svc.recordChange({ ...base, kind, sourceEventId: `e-${kind}` });
    }
    expect(sink.map((s) => s.op)).toEqual(['upsert', 'upsert', 'upsert', 'remove', 'remove']);
  });

  it('builds a stable dedupeKey courseId:op:sourceEventId (idempotent redelivery)', async () => {
    const sink: EnqueueArgs[] = [];
    const svc = new SearchIndexingService(fakeLedger(sink), fixedClock, ids);
    const signal: CourseChangeSignal = {
      tenantId: 't',
      courseId: 'course-1',
      kind: 'published',
      sourceEventId: 'evt-9',
    };
    await svc.recordChange(signal);
    await svc.recordChange(signal); // redelivery — same dedupeKey
    expect(sink[0]?.dedupeKey).toBe('course-1:upsert:evt-9');
    expect(sink[1]?.dedupeKey).toBe('course-1:upsert:evt-9'); // ledger upsert collapses these to one row
  });

  it('uses the injected clock for deterministic timestamps', async () => {
    const sink: EnqueueArgs[] = [];
    const svc = new SearchIndexingService(fakeLedger(sink), fixedClock, ids);
    await svc.recordChange({ tenantId: 't', courseId: 'c', kind: 'published', sourceEventId: 'e' });
    expect(sink[0]?.now.toISOString()).toBe('2026-06-20T00:00:00.000Z');
  });
});
