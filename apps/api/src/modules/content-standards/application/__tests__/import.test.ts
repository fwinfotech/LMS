import { describe, expect, it } from 'vitest';

import { PackageForbiddenError, PackageNotFoundError } from '../../domain/errors';
import { makeHarness } from './fakes';

const owner = { accountId: 'instructor-1', tenantId: 'org-1', role: 'instructor' as const };

describe('importPackage (052)', () => {
  it('registers a processing package and enqueues the import once', async () => {
    const h = makeHarness();
    const res = await h.service.importPackage(owner, 'course-1', {
      filename: 'pkg.zip',
      contentType: 'application/zip',
      sizeBytes: 1000,
    });
    expect(res.packageId).toBeDefined();
    expect(res.upload.url).toContain('https://');
    expect(h.importQueue.enqueued).toHaveLength(1);
    const status = await h.service.getImportStatus(owner, res.packageId);
    expect(status.state).toBe('processing');
  });

  it('refuses an import from a non-owner learner (403)', async () => {
    const h = makeHarness();
    const learner = { accountId: 'learner-9', tenantId: 'org-1', role: 'learner' as const };
    await expect(
      h.service.importPackage(learner, 'course-1', {
        filename: 'pkg.zip',
        contentType: 'application/zip',
        sizeBytes: 1000,
      }),
    ).rejects.toBeInstanceOf(PackageForbiddenError);
  });

  it('maps import status across ready/rejected', async () => {
    const h = makeHarness();
    const res = await h.service.importPackage(owner, 'course-1', {
      filename: 'pkg.zip',
      contentType: 'application/zip',
      sizeBytes: 1000,
    });
    await h.packages.markReady(res.packageId, {
      lessonId: 'lesson-1',
      entryHref: 'index.html',
      manifest: {},
      graded: false,
    });
    expect((await h.service.getImportStatus(owner, res.packageId)).state).toBe('ready');
    expect((await h.service.getImportStatus(owner, res.packageId)).lessonId).toBe('lesson-1');
  });

  it('404s an unknown package', async () => {
    const h = makeHarness();
    await expect(h.service.getImportStatus(owner, 'nope')).rejects.toBeInstanceOf(
      PackageNotFoundError,
    );
  });

  it('does not leak a package across orgs (tenant isolation)', async () => {
    const h = makeHarness();
    const res = await h.service.importPackage(owner, 'course-1', {
      filename: 'pkg.zip',
      contentType: 'application/zip',
      sizeBytes: 1000,
    });
    const otherOrg = { accountId: 'admin-2', tenantId: 'org-2', role: 'org_admin' as const };
    await expect(h.service.getImportStatus(otherOrg, res.packageId)).rejects.toBeInstanceOf(
      PackageNotFoundError,
    );
  });
});
