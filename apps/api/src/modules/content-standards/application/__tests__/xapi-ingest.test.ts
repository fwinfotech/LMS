import { describe, expect, it } from 'vitest';

import { ScoreUnauthenticatedError } from '../../domain/errors';
import { type Harness, makeHarness } from './fakes';

const learner = { accountId: 'learner-1', tenantId: 'org-1', role: 'learner' as const };

const seedXapi = async (h: Harness) => {
  await h.packages.create({
    id: 'pkg-1',
    tenantId: 'org-1',
    ownerId: 'instr-1',
    lessonId: 'lesson-1',
    courseId: 'course-1',
    standard: 'xapi',
    assetId: 'asset-1',
    manifest: null,
    entryHref: 'index.html',
    graded: true,
  });
  await h.packages.markReady('pkg-1', {
    lessonId: 'lesson-1',
    entryHref: 'index.html',
    manifest: {},
    graded: true,
  });
  const view = await h.service.openSession(learner, 'lesson-1');
  return view.session.id;
};

const ctx = { tenantId: 'org-1', learnerId: 'learner-1', role: 'learner' };

describe('ingestStatement (052)', () => {
  it('derives completion + score from a completed/scored statement set', async () => {
    const h = makeHarness();
    await h.bindings.create({
      id: 'b-1',
      tenantId: 'org-1',
      activityType: 'package',
      activityId: 'pkg-1',
      gradebookItemId: 'gb-1',
      autoCreated: true,
    });
    const sessionId = await seedXapi(h);
    await h.service.ingestStatement(ctx, sessionId, {
      actor: { mbox: 'mailto:l@example.com' },
      verb: { id: 'http://adlnet.gov/expapi/verbs/scored' },
      object: { id: 'act-1' },
      result: { score: { scaled: 0.7 } },
    });
    await h.service.ingestStatement(ctx, sessionId, {
      actor: { mbox: 'mailto:l@example.com' },
      verb: { id: 'http://adlnet.gov/expapi/verbs/completed' },
      object: { id: 'act-1' },
      result: { completion: true },
    });
    expect(h.completion.calls).toHaveLength(1);
    expect(h.grades.calls).toHaveLength(1);
    expect(h.grades.calls[0]?.value).toBeCloseTo(0.7);
  });

  it('rejects a statement for a session the actor does not own (no write)', async () => {
    const h = makeHarness();
    const sessionId = await seedXapi(h);
    await expect(
      h.service.ingestStatement(
        { tenantId: 'org-1', learnerId: 'attacker', role: 'learner' },
        sessionId,
        {
          actor: { mbox: 'mailto:x@example.com' },
          verb: { id: 'http://adlnet.gov/expapi/verbs/completed' },
          object: {},
        },
      ),
    ).rejects.toBeInstanceOf(ScoreUnauthenticatedError);
    expect(h.completion.calls).toHaveLength(0);
  });

  it('rejects a malformed statement', async () => {
    const h = makeHarness();
    const sessionId = await seedXapi(h);
    await expect(
      h.service.ingestStatement(ctx, sessionId, { not: 'a statement' }),
    ).rejects.toThrow();
  });
});
