import { describe, expect, it } from 'vitest';

import { PackageForbiddenError, ScoreUnboundError } from '../../domain/errors';
import { type Harness, makeHarness } from './fakes';

const learner = { accountId: 'learner-1', tenantId: 'org-1', role: 'learner' as const };

const seed = async (h: Harness, graded: boolean) => {
  await h.packages.create({
    id: 'pkg-1',
    tenantId: 'org-1',
    ownerId: 'instr-1',
    lessonId: 'lesson-1',
    courseId: 'course-1',
    standard: 'scorm_12',
    assetId: 'asset-1',
    manifest: null,
    entryHref: 'index.html',
    graded,
  });
  await h.packages.markReady('pkg-1', {
    lessonId: 'lesson-1',
    entryHref: 'index.html',
    manifest: {},
    graded,
  });
  const view = await h.service.openSession(learner, 'lesson-1');
  return view.session.id;
};

describe('commitRuntime (052)', () => {
  it('records completion once and writes the score once on a terminal commit', async () => {
    const h = makeHarness();
    await h.bindings.create({
      id: 'b-1',
      tenantId: 'org-1',
      activityType: 'package',
      activityId: 'pkg-1',
      gradebookItemId: 'gb-1',
      autoCreated: true,
    });
    const sessionId = await seed(h, true);
    await h.service.commitRuntime(learner, sessionId, {
      lessonStatus: 'passed',
      scoreRaw: 90,
      scoreMax: 100,
    });
    expect(h.completion.calls).toHaveLength(1);
    expect(h.grades.calls).toHaveLength(1);
    expect(h.grades.calls[0]?.value).toBeCloseTo(0.9);
  });

  it('is idempotent: re-committing the same terminal state writes completion + score once', async () => {
    const h = makeHarness();
    await h.bindings.create({
      id: 'b-1',
      tenantId: 'org-1',
      activityType: 'package',
      activityId: 'pkg-1',
      gradebookItemId: 'gb-1',
      autoCreated: true,
    });
    const sessionId = await seed(h, true);
    const commit = { lessonStatus: 'passed', scoreRaw: 90, scoreMax: 100 };
    await h.service.commitRuntime(learner, sessionId, commit);
    await h.service.commitRuntime(learner, sessionId, commit);
    await h.service.commitRuntime(learner, sessionId, commit);
    expect(h.completion.calls).toHaveLength(1);
    expect(h.grades.calls).toHaveLength(1);
  });

  it('rejects a graded score with no gradebook binding (fail-closed)', async () => {
    const h = makeHarness();
    const sessionId = await seed(h, true);
    await expect(
      h.service.commitRuntime(learner, sessionId, {
        lessonStatus: 'passed',
        scoreRaw: 90,
        scoreMax: 100,
      }),
    ).rejects.toBeInstanceOf(ScoreUnboundError);
    expect(h.grades.calls).toHaveLength(0);
  });

  it('refuses a commit from a different learner (learner-scoped, 403)', async () => {
    const h = makeHarness();
    const sessionId = await seed(h, false);
    const attacker = { accountId: 'learner-2', tenantId: 'org-1', role: 'learner' as const };
    await expect(
      h.service.commitRuntime(attacker, sessionId, { lessonStatus: 'completed' }),
    ).rejects.toBeInstanceOf(PackageForbiddenError);
    expect(h.completion.calls).toHaveLength(0);
  });

  it('rejects a malformed runtime payload and writes nothing', async () => {
    const h = makeHarness();
    const sessionId = await seed(h, false);
    await expect(h.service.commitRuntime(learner, sessionId, { scoreScaled: 5 })).rejects.toThrow();
    expect(h.completion.calls).toHaveLength(0);
  });

  it('preserves resume state on a non-terminal commit (no completion)', async () => {
    const h = makeHarness();
    const sessionId = await seed(h, false);
    const out = await h.service.commitRuntime(learner, sessionId, {
      lessonStatus: 'incomplete',
      location: 'page-3',
      suspendData: 'state',
    });
    expect(out.location).toBe('page-3');
    expect(out.suspendData).toBe('state');
    expect(h.completion.calls).toHaveLength(0);
  });
});
