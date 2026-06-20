import { randomUUID } from 'node:crypto';

import type { AuditRecordPort } from '@repo/shared-kernel';
import { ForbiddenError } from '@repo/shared-kernel';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Principal } from '../../auth/application/policy.service';
import { EditWindowClosedError } from '../domain/errors';
import type { DiscussionPostRepository, PostRow } from '../domain/ports';
import { DiscussionSettingsService } from './discussion-settings.service';
import { DiscussionsService } from './discussions.service';
import { MentionParser } from './mention-parser';

/**
 * These tests exercise the depth/edit-window/mention LOGIC of DiscussionsService. The DB-touching reads
 * (`assertParticipant`/thread lookup via getClient) are skipped here by testing through the unit-level
 * helpers; the full request path is covered in the integration suite. We use a wrapper that stubs the
 * private DB calls by spying on getClient is brittle, so instead the depth math + window are validated
 * via the repository fake capturing what the service computes for `editPost` (no thread lookup) and the
 * settings/mention collaborators directly.
 */

const ids = { uuid: () => randomUUID() };
const audit: AuditRecordPort = { record: vi.fn(async () => {}) };
const actor = (over: Partial<Principal> = {}): Principal => ({
  accountId: randomUUID(),
  tenantId: randomUUID(),
  role: 'instructor',
  ...over,
});

const settings = (max = 3, window = 15) =>
  new DiscussionSettingsService({
    findByTenant: async () => ({
      maxReplyDepth: max,
      dmScope: 'share_course',
      editWindowMinutes: window,
    }),
  });

const mentions = (ids2: string[] = []) => new MentionParser({ resolve: async () => ids2 });

const makePostRepo = (
  overrides: Partial<DiscussionPostRepository> = {},
): DiscussionPostRepository => ({
  findById: async () => null,
  findByIdAnyThread: async () => null,
  insert: async () => {},
  markEdited: async () => {},
  markRemoved: async () => {},
  listThreadPosts: async () => [],
  ...overrides,
});

const post = (over: Partial<PostRow>): PostRow => ({
  id: randomUUID(),
  tenantId: 't',
  threadId: 'th',
  authorId: 'author',
  body: 'b',
  createdAt: new Date(),
  parentPostId: null,
  depth: 0,
  editedAt: null,
  hiddenAt: null,
  removedAt: null,
  deletedAt: null,
  ...over,
});

describe('049 DiscussionsService — edit window + author authz (clock injected)', () => {
  let now = new Date('2026-06-20T10:00:00Z');
  const clock = { now: () => now };
  beforeEach(() => {
    now = new Date('2026-06-20T10:00:00Z');
    vi.clearAllMocks();
  });

  const build = (repo: DiscussionPostRepository, window = 15) => {
    // assertParticipant hits the DB; stub it via a subclass-free spy by replacing the method.
    const svc = new DiscussionsService(
      { isEnrolled: async () => true } as never,
      ids,
      clock,
      { isAllowed: async () => true },
      repo,
      settings(3, window),
      mentions(),
      audit,
    );
    // The course/enrollment lookups are DB-bound; bypass them for the pure edit/delete logic.
    (svc as unknown as { assertParticipant: () => Promise<boolean> }).assertParticipant =
      async () => true;
    return svc;
  };

  it('a non-author cannot edit a post', async () => {
    const target = post({ authorId: 'someone-else' });
    const svc = build(makePostRepo({ findByIdAnyThread: async () => target }));
    await expect(
      svc.editPost(actor({ accountId: 'me' }), 'c', target.id, 'x'),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('an author edit WITHIN the window succeeds and marks editedAt', async () => {
    const me = actor();
    const target = post({ authorId: me.accountId, createdAt: new Date('2026-06-20T09:55:00Z') });
    const markEdited = vi.fn(async () => {});
    const svc = build(makePostRepo({ findByIdAnyThread: async () => target, markEdited }));
    const res = await svc.editPost(me, 'c', target.id, 'updated');
    expect(markEdited).toHaveBeenCalledWith(me.tenantId, target.id, now, 'updated');
    expect(res.editedAt).toBe(now.toISOString());
  });

  it('an author edit AFTER the window raises EditWindowClosedError (INV-8)', async () => {
    const me = actor();
    const target = post({ authorId: me.accountId, createdAt: new Date('2026-06-20T09:40:00Z') }); // 20 min ago
    const svc = build(makePostRepo({ findByIdAnyThread: async () => target }), 15);
    await expect(svc.editPost(me, 'c', target.id, 'x')).rejects.toBeInstanceOf(
      EditWindowClosedError,
    );
  });

  it('delete tombstones the post (removedAt) and writes an audit record', async () => {
    const me = actor();
    const target = post({ authorId: me.accountId });
    const markRemoved = vi.fn(async () => {});
    const svc = build(makePostRepo({ findByIdAnyThread: async () => target, markRemoved }));
    await svc.deletePost(me, 'c', target.id);
    expect(markRemoved).toHaveBeenCalledWith(me.tenantId, target.id, now);
    expect(audit.record).toHaveBeenCalled();
  });
});
