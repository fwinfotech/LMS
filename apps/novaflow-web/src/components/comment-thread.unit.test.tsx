// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { RuntimeProvider } from '../lib/runtime-context';
import { apiErr, data, type HttpResponseLike, routeTransport, runtimeWith } from '../test-runtime';
import { CommentThread } from './comment-thread';

const comment = (id: string, body: string, parentId: string | null = 'task-1', authorId = 'a'): HttpResponseLike['body'] => ({
  id,
  targetId: parentId ?? 'task-1',
  parentId,
  authorId,
  resolved: false,
  bodyDocId: `doc-${id}`,
  body,
  created: `2026-06-20T00:00:0${id.slice(-1)}.000Z`,
});

const mount = (handler: (m: string, p: string, b: unknown) => HttpResponseLike) =>
  render(
    <RuntimeProvider runtime={runtimeWith(routeTransport(handler))}>
      <CommentThread nodeId="task-1" />
    </RuntimeProvider>,
  );

describe('CommentThread', () => {
  it('renders threaded comments (parent + reply nested)', async () => {
    const handler = (method: string, path: string): HttpResponseLike => {
      if (method === 'GET' && path === '/v1/nodes/task-1/comments') {
        return data(200, [comment('c1', 'parent'), comment('c2', 'a reply', 'c1')]);
      }
      return apiErr(404, 'NOT_FOUND', 'no route');
    };
    mount(handler);
    await waitFor(() => expect(screen.getByText('parent')).toBeTruthy());
    expect(screen.getByText('a reply')).toBeTruthy();
  });

  it('posting a comment calls create and refreshes the list', async () => {
    let created = false;
    const handler = (method: string, path: string): HttpResponseLike => {
      if (method === 'POST' && path === '/v1/nodes/task-1/comments') {
        created = true;
        return { status: 201, headers: {}, body: { data: comment('c9', 'new one'), meta: { unresolvedMentions: [] } } };
      }
      if (method === 'GET' && path === '/v1/nodes/task-1/comments') {
        return data(200, created ? [comment('c9', 'new one')] : []);
      }
      return apiErr(404, 'NOT_FOUND', 'no route');
    };
    mount(handler);
    await waitFor(() => expect(screen.getByText('No comments yet')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('New comment'), { target: { value: 'new one' } });
    fireEvent.click(screen.getByText('Comment'));
    await waitFor(() => expect(screen.getByText('new one')).toBeTruthy());
  });

  it('renders an inline error banner on a failed list (never blank-screens, Art. IX)', async () => {
    const handler = (): HttpResponseLike => apiErr(500, 'INTERNAL', 'boom');
    mount(handler);
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
  });

  it('shows edit/delete affordances for the author’s own comment', async () => {
    const handler = (method: string, path: string): HttpResponseLike => {
      if (method === 'GET' && path === '/v1/nodes/task-1/comments') return data(200, [comment('c1', 'mine', 'task-1', 'a')]);
      return apiErr(404, 'NOT_FOUND', 'no route');
    };
    mount(handler);
    await waitFor(() => expect(screen.getByText('mine')).toBeTruthy());
    expect(screen.getByLabelText('Delete comment')).toBeTruthy();
  });
});
