import { describe, expect, it } from 'vitest';

import { PackageForbiddenError, PackageNotPlayableError } from '../../domain/errors';
import { type Harness, makeHarness } from './fakes';

const learner = { accountId: 'learner-1', tenantId: 'org-1', role: 'learner' as const };

const seedReadyPackage = async (h: Harness, standard: 'scorm_12' | 'xapi' = 'scorm_12') => {
  await h.packages.create({
    id: 'pkg-1',
    tenantId: 'org-1',
    ownerId: 'instr-1',
    lessonId: 'lesson-1',
    courseId: 'course-1',
    standard,
    assetId: 'asset-1',
    manifest: null,
    entryHref: 'index.html',
    graded: false,
  });
  await h.packages.markReady('pkg-1', {
    lessonId: 'lesson-1',
    entryHref: 'index.html',
    manifest: {},
    graded: false,
  });
};

describe('openSession (052)', () => {
  it('returns a resumable playable view for an enrolled learner of a ready package', async () => {
    const h = makeHarness();
    await seedReadyPackage(h);
    const view = await h.service.openSession(learner, 'lesson-1');
    expect(view.packageId).toBe('pkg-1');
    expect(view.entryHref).toBe('index.html');
    expect(view.signedAssetBaseUrl).toContain('https://');
    expect(view.session.completionStatus).toBe('incomplete');
  });

  it('issues an LRS credential only for xAPI packages', async () => {
    const h = makeHarness();
    await seedReadyPackage(h, 'xapi');
    const view = await h.service.openSession(learner, 'lesson-1');
    expect(view.lrsCredential).not.toBeNull();
    expect(h.lrs.issued).toHaveLength(1);
  });

  it('refuses a non-enrolled learner (403)', async () => {
    const h = makeHarness();
    await seedReadyPackage(h);
    h.enrollment.enrolled = false;
    await expect(h.service.openSession(learner, 'lesson-1')).rejects.toBeInstanceOf(
      PackageForbiddenError,
    );
  });

  it('refuses a non-ready package (no playable before clean)', async () => {
    const h = makeHarness();
    await h.packages.create({
      id: 'pkg-1',
      tenantId: 'org-1',
      ownerId: 'instr-1',
      lessonId: 'lesson-1',
      courseId: 'course-1',
      standard: 'scorm_12',
      assetId: 'asset-1',
      manifest: null,
      entryHref: null,
      graded: false,
    });
    await expect(h.service.openSession(learner, 'lesson-1')).rejects.toBeInstanceOf(
      PackageNotPlayableError,
    );
  });

  it('refuses when the backing asset is not yet available (scan pending)', async () => {
    const h = makeHarness();
    await seedReadyPackage(h);
    h.storage.available = false;
    await expect(h.service.openSession(learner, 'lesson-1')).rejects.toBeInstanceOf(
      PackageNotPlayableError,
    );
  });

  it('resumes the same attempt across opens (location/suspendData preserved)', async () => {
    const h = makeHarness();
    await seedReadyPackage(h);
    const first = await h.service.openSession(learner, 'lesson-1');
    await h.sessions.update('org-1', first.session.id, {
      location: 'page-5',
      suspendData: 'blob',
    });
    const second = await h.service.openSession(learner, 'lesson-1');
    expect(second.session.id).toBe(first.session.id);
    expect(second.session.location).toBe('page-5');
    expect(second.session.suspendData).toBe('blob');
  });
});
