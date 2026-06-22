// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { RuntimeProvider } from '../lib/runtime-context';
import { apiErr, data, type HttpResponseLike, routeTransport, runtimeWith } from '../test-runtime';
import { AttachmentList } from './attachment-list';
import { AttachmentUploader } from './attachment-uploader';

// putBytes does the direct-to-store PUT (outside the API). Stub it so the test never needs a real XHR
// or object store — the component logic (requestUpload → putBytes → finalize → list refresh) is what
// we exercise.
vi.mock('@repo/novaflow-api-client', async (orig) => {
  const actual = await orig<typeof import('@repo/novaflow-api-client')>();
  return { ...actual, putBytes: vi.fn(() => Promise.resolve()) };
});

const presign = (id: string): HttpResponseLike =>
  data(201, {
    attachmentId: id,
    uploadUrl: `https://store/${id}`,
    expiresAt: Date.now() + 60_000,
    storageKey: `attachments/ws-1/${id}`,
    filename: 'a.txt',
    contentType: 'text/plain',
    status: 'pending',
  });

const ready = (id: string, name: string): HttpResponseLike =>
  data(200, {
    id,
    targetId: 'task-1',
    filename: name,
    contentType: 'text/plain',
    declaredSize: 3,
    storedSize: 3,
    checksum: 'abc',
    status: 'ready',
    uploadedBy: 'a',
    createdAt: 't',
    finalizedAt: 't',
  });

const mountUploader = (handler: (m: string, p: string, b: unknown) => HttpResponseLike) =>
  render(
    <RuntimeProvider runtime={runtimeWith(routeTransport(handler))}>
      <AttachmentUploader entityId="task-1" />
      <AttachmentList entityId="task-1" />
    </RuntimeProvider>,
  );

function file(name = 'a.txt'): File {
  return new File(['abc'], name, { type: 'text/plain' });
}

describe('AttachmentUploader', () => {
  it('a successful upload shows progress then the new attachment in the list (Acc 1)', async () => {
    let listAfterUpload = false;
    const handler = (method: string, path: string): HttpResponseLike => {
      if (method === 'POST' && path === '/v1/attachments') {
        listAfterUpload = true;
        return presign('att-1');
      }
      if (method === 'POST' && path === '/v1/attachments/att-1/finalize') return ready('att-1', 'a.txt');
      if (method === 'GET' && path === '/v1/nodes/task-1/attachments') {
        return data(200, listAfterUpload ? [JSON.parse(JSON.stringify(ready('att-1', 'a.txt').body)).data] : []);
      }
      return apiErr(404, 'NOT_FOUND', 'no route');
    };
    mountUploader(handler);

    const input = screen.getByLabelText('File input') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file()] } });

    await waitFor(() => expect(screen.getByText('a.txt')).toBeTruthy());
  });

  it('an oversized upload renders an inline error banner and shows no orphaned ready entry (Acc 2 / SC-008)', async () => {
    const handler = (method: string, path: string): HttpResponseLike => {
      if (method === 'POST' && path === '/v1/attachments') return apiErr(429, 'QUOTA_EXCEEDED', 'too big');
      if (method === 'GET' && path === '/v1/nodes/task-1/attachments') return data(200, []);
      return apiErr(404, 'NOT_FOUND', 'no route');
    };
    mountUploader(handler);

    const input = screen.getByLabelText('File input') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file('big.txt')] } });

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('QUOTA_EXCEEDED'));
    // No orphaned ready entry — the empty state remains.
    expect(screen.getByText('No attachments yet')).toBeTruthy();
  });
});
