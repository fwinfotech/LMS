import { describe, expect, it } from 'vitest';

import { NovaFlowClient } from './client';
import { isApiError } from './errors';
import type { Comment, Reaction, Subscription } from './index';
import { created, errEnvelope, FakeTransport, noContent, ok } from './test-support';

const auth = {
  current: () => ({ token: 't', accountId: 'u1', workspaceId: 'ws1', role: 'member' }),
  refresh: () => Promise.resolve(false),
};

const comment: Comment = {
  id: 'c1',
  targetId: 'task-1',
  parentId: 'task-1',
  authorId: 'u1',
  resolved: false,
  bodyDocId: 'doc-1',
  body: 'hello',
  created: '2026-06-20T00:00:00.000Z',
};

describe('collaboration client (shared)', () => {
  it('createComment unwraps the comment AND the unresolvedMentions from meta (FR-012)', async () => {
    const transport = new FakeTransport((req) => {
      if (req.method === 'POST' && req.url.endsWith('/v1/nodes/task-1/comments')) {
        return { status: 201, headers: {}, body: { data: comment, meta: { unresolvedMentions: ['ghost'] } } };
      }
      return errEnvelope(404, 'NOT_FOUND');
    });
    const client = new NovaFlowClient({ baseUrl: 'http://x', auth, transport });
    const r = await client.createComment('task-1', 'hi @ghost');
    expect(r.comment.id).toBe('c1');
    expect(r.unresolvedMentions).toEqual(['ghost']);
    // The POST carries an Idempotency-Key (unsafe write).
    expect(transport.sent[0]!.headers['idempotency-key']).toBeTruthy();
  });

  it('listComments unwraps the data array (envelope)', async () => {
    const transport = new FakeTransport(() => ok([comment]));
    const client = new NovaFlowClient({ baseUrl: 'http://x', auth, transport });
    expect(await client.listComments('task-1')).toEqual([comment]);
  });

  it('editComment / deleteComment hit the right routes', async () => {
    const transport = new FakeTransport((req) => {
      if (req.method === 'PATCH') return ok({ ...comment, resolved: true });
      if (req.method === 'DELETE') return noContent();
      return errEnvelope(404, 'NOT_FOUND');
    });
    const client = new NovaFlowClient({ baseUrl: 'http://x', auth, transport });
    expect((await client.editComment('c1', { resolved: true })).resolved).toBe(true);
    await expect(client.deleteComment('c1')).resolves.toBeUndefined();
    expect(transport.sent.map((s) => `${s.method} ${s.url}`)).toEqual([
      'PATCH http://x/v1/comments/c1',
      'DELETE http://x/v1/comments/c1',
    ]);
  });

  it('mentionsInbox returns the comments array', async () => {
    const transport = new FakeTransport(() => ok([comment]));
    const client = new NovaFlowClient({ baseUrl: 'http://x', auth, transport });
    expect(await client.mentionsInbox()).toEqual([comment]);
  });

  it('follow / unfollow / listSubscriptions', async () => {
    const subs: Subscription[] = [{ nodeId: 'task-1', since: '2026-06-20T00:00:00.000Z' }];
    const transport = new FakeTransport((req) => {
      if (req.method === 'POST' && req.url.endsWith('/follow')) return created({ id: 'e1', node: 'task-1', following: true });
      if (req.method === 'DELETE' && req.url.endsWith('/follow')) return noContent();
      if (req.url.endsWith('/v1/subscriptions')) return ok(subs);
      return errEnvelope(404, 'NOT_FOUND');
    });
    const client = new NovaFlowClient({ baseUrl: 'http://x', auth, transport });
    expect((await client.follow('task-1')).following).toBe(true);
    await expect(client.unfollow('task-1')).resolves.toBeUndefined();
    expect(await client.listSubscriptions()).toEqual(subs);
  });

  it('addReaction / removeReaction / listReactions', async () => {
    const reactions: Reaction[] = [{ emoji: '👍', count: 2, reactors: ['a', 'b'] }];
    const transport = new FakeTransport((req) => {
      if (req.method === 'POST' && req.url.endsWith('/reactions')) return created({ id: 'e1', node: 'task-1', emoji: '👍' });
      if (req.method === 'DELETE' && req.url.endsWith('/reactions')) return noContent();
      if (req.method === 'GET' && req.url.endsWith('/reactions')) return ok(reactions);
      return errEnvelope(404, 'NOT_FOUND');
    });
    const client = new NovaFlowClient({ baseUrl: 'http://x', auth, transport });
    expect((await client.addReaction('task-1', '👍')).emoji).toBe('👍');
    await expect(client.removeReaction('task-1', '👍')).resolves.toBeUndefined();
    expect(await client.listReactions('task-1')).toEqual(reactions);
  });

  it('maps an error envelope to a typed ApiError (Art. IX)', async () => {
    const transport = new FakeTransport(() => errEnvelope(422, 'VALIDATION_FAILED', 'empty body'));
    const client = new NovaFlowClient({ baseUrl: 'http://x', auth, transport });
    try {
      await client.createComment('task-1', '   ');
      expect.unreachable();
    } catch (e) {
      expect(isApiError(e)).toBe(true);
      if (isApiError(e)) expect(e.code).toBe('VALIDATION_FAILED');
    }
  });
});
