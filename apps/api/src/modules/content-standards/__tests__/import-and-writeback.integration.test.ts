import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { Clock, IdGenerator } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { ImportProcessor, type ManifestSourcePort } from '../application/import-processor';
import type { LessonBlockPort } from '../domain/ports';
import { ScaledScore } from '../domain/scaled-score';
import { ManifestParserAdapter } from '../infrastructure/manifest-parser.adapter';
import { PrismaPackageRepository } from '../infrastructure/prisma-repositories';
import { GradeWriteBackAdapter } from '../infrastructure/write-back-adapters';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const db = createTestClient();
const ids: IdGenerator = { uuid: () => randomUUID() };
const clock: Clock = { now: () => new Date() };

const SCORM_12 = `<manifest identifier="m1"><metadata><schemaversion>1.2</schemaversion></metadata><resources><resource identifier="r1" href="index.html"/></resources><adlcp:masteryscore>80</adlcp:masteryscore></manifest>`;

class FakeManifestSource implements ManifestSourcePort {
  content: string | null;
  constructor(content: string | null) {
    this.content = content;
  }
  async readManifest(): Promise<{ filename: string; content: string } | null> {
    return this.content === null ? null : { filename: 'imsmanifest.xml', content: this.content };
  }
}

const recordingBlocks = (): LessonBlockPort & { blocks: unknown[] } => {
  const blocks: unknown[] = [];
  return {
    blocks,
    async appendBlock(input) {
      blocks.push(input);
    },
  };
};

const makeProcessor = (source: ManifestSourcePort, blocks: LessonBlockPort): ImportProcessor =>
  new ImportProcessor(
    new PrismaPackageRepository(),
    new ManifestParserAdapter(),
    source,
    blocks,
    ids,
    clock,
  );

const seedProcessing = async (tenantId: string): Promise<string> => {
  const id = randomUUID();
  await db.contentPackage.create({
    data: {
      id,
      tenantId,
      ownerId: randomUUID(),
      courseId: randomUUID(),
      standard: 'scorm_12',
      assetId: randomUUID(),
      state: 'processing',
    },
  });
  return id;
};

describe.skipIf(!hasTestDb)('052 import job + write-back (integration)', () => {
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('a valid package becomes ready and emits PackageImported once (idempotent on replay)', async () => {
    const tenantId = randomUUID();
    const id = await seedProcessing(tenantId);
    const blocks = recordingBlocks();
    const proc = makeProcessor(new FakeManifestSource(SCORM_12), blocks);

    await proc.process(id);
    await proc.process(id); // replay — idempotent

    const pkg = await db.contentPackage.findFirst({ where: { id } });
    expect(pkg?.state).toBe('ready');
    expect(pkg?.entryHref).toBe('index.html');
    expect(pkg?.graded).toBe(true);
    expect(blocks.blocks).toHaveLength(1);
    const events = await db.outboxEvent.findMany({ where: { eventType: 'PackageImported' } });
    expect(events).toHaveLength(1);
  });

  it('a malformed package becomes rejected with a reason and no playable lesson', async () => {
    const tenantId = randomUUID();
    const id = await seedProcessing(tenantId);
    const proc = makeProcessor(new FakeManifestSource('<garbage/>'), recordingBlocks());
    await proc.process(id);
    const pkg = await db.contentPackage.findFirst({ where: { id } });
    expect(pkg?.state).toBe('rejected');
    expect(pkg?.rejectReason).toBe('manifest_invalid');
    expect(pkg?.lessonId).toBeNull();
  });

  it('a missing manifest is rejected manifest_missing', async () => {
    const tenantId = randomUUID();
    const id = await seedProcessing(tenantId);
    const proc = makeProcessor(new FakeManifestSource(null), recordingBlocks());
    await proc.process(id);
    const pkg = await db.contentPackage.findFirst({ where: { id } });
    expect(pkg?.state).toBe('rejected');
    expect(pkg?.rejectReason).toBe('manifest_missing');
  });

  it('GradeWriteBackAdapter emits a ScoreReturned outbox event', async () => {
    const adapter = new GradeWriteBackAdapter(clock);
    const tenantId = randomUUID();
    const attemptId = randomUUID();
    await adapter.writeBack({
      tenantId,
      attemptId,
      gradebookItemId: randomUUID(),
      learnerId: randomUUID(),
      score: ScaledScore.fromScormScaled(0.8),
    });
    const events = await db.outboxEvent.findMany({
      where: { tenantId, eventType: 'ScoreReturned' },
    });
    expect(events).toHaveLength(1);
  });
});
