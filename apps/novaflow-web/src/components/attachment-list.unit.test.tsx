// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { RuntimeProvider } from '../lib/runtime-context';
import { apiErr, data, type HttpResponseLike, routeTransport, runtimeWith } from '../test-runtime';
import { AttachmentList } from './attachment-list';

const attachment = (id: string, name: string): HttpResponseLike['body'] => ({
  id,
  targetId: 'task-1',
  filename: name,
  contentType: 'text/plain',
  declaredSize: 3,
  storedSize: 1234,
  checksum: 'abc',
  status: 'ready',
  uploadedBy: 'u1',
  createdAt: '2026-06-20T00:00:00Z',
  finalizedAt: '2026-06-20T00:00:00Z',
});

const mount = (handler: (m: string, p: string, b: unknown) => HttpResponseLike, canRemove = true) =>
  render(
    <RuntimeProvider runtime={runtimeWith(routeTransport(handler))}>
      <AttachmentList entityId="task-1" canRemove={canRemove} />
    </RuntimeProvider>,
  );

describe('AttachmentList', () => {
  it('renders ready attachments with name/type/size/uploader/time deterministically', async () => {
    const handler = (method: string, path: string): HttpResponseLike => {
      if (method === 'GET' && path === '/v1/nodes/task-1/attachments') {
        return data(200, [attachment('a1', 'one.txt'), attachment('a2', 'two.txt')]);
      }
      return apiErr(404, 'NOT_FOUND', 'no route');
    };
    mount(handler);
    await waitFor(() => expect(screen.getByText('one.txt')).toBeTruthy());
    expect(screen.getByText('two.txt')).toBeTruthy();
    expect(screen.getAllByText(/1.2 KB|u1/).length).toBeGreaterThan(0);
  });

  it('a download click obtains a URL and opens it', async () => {
    const openSpy = vi.fn();
    vi.stubGlobal('open', openSpy);
    const handler = (method: string, path: string): HttpResponseLike => {
      if (method === 'GET' && path === '/v1/nodes/task-1/attachments') return data(200, [attachment('a1', 'one.txt')]);
      if (method === 'POST' && path === '/v1/attachments/a1/download-url') {
        return data(200, { url: 'https://store/get/a1', expiresAt: Date.now() + 30_000, filename: 'one.txt', contentType: 'text/plain' });
      }
      return apiErr(404, 'NOT_FOUND', 'no route');
    };
    mount(handler);
    await waitFor(() => expect(screen.getByText('one.txt')).toBeTruthy());
    fireEvent.click(screen.getByText('Open'));
    await waitFor(() => expect(openSpy).toHaveBeenCalledWith('https://store/get/a1', '_blank', 'noopener'));
    vi.unstubAllGlobals();
  });

  it('a remove action removes the row', async () => {
    let removed = false;
    const handler = (method: string, path: string): HttpResponseLike => {
      if (method === 'GET' && path === '/v1/nodes/task-1/attachments') {
        return data(200, removed ? [] : [attachment('a1', 'one.txt')]);
      }
      if (method === 'DELETE' && path === '/v1/attachments/a1') {
        removed = true;
        return { status: 204, headers: {}, body: null };
      }
      return apiErr(404, 'NOT_FOUND', 'no route');
    };
    mount(handler);
    await waitFor(() => expect(screen.getByText('one.txt')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('Remove one.txt'));
    await waitFor(() => expect(screen.getByText('No attachments yet')).toBeTruthy());
  });

  it('a list error renders a banner rather than blank-screening (Art. IX)', async () => {
    const handler = (): HttpResponseLike => apiErr(403, 'FORBIDDEN', 'nope');
    mount(handler);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('FORBIDDEN'));
  });
});
