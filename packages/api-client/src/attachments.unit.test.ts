import { describe, expect, it } from 'vitest';

import { putBytes } from './attachments';
import { NovaFlowClient } from './client';
import { isApiError } from './errors';
import type { Attachment, DownloadUrl, PresignResult } from './index';
import { created, errEnvelope, FakeTransport, noContent, ok } from './test-support';

const auth = {
  current: () => ({ token: 't', accountId: 'u1', workspaceId: 'ws1', role: 'member' }),
  refresh: () => Promise.resolve(false),
};

const presign: PresignResult = {
  attachmentId: 'att-1',
  uploadUrl: 'https://store/upload/att-1',
  expiresAt: Date.now() + 60_000,
  storageKey: 'attachments/ws1/att-1',
  filename: 'a.txt',
  contentType: 'text/plain',
  status: 'pending',
};

const ready: Attachment = {
  id: 'att-1',
  targetId: 'task-1',
  filename: 'a.txt',
  contentType: 'text/plain',
  declaredSize: 3,
  storedSize: 3,
  checksum: 'abc',
  status: 'ready',
  uploadedBy: 'u1',
  createdAt: 't',
  finalizedAt: 't',
};

const dl: DownloadUrl = { url: 'https://store/get/att-1', expiresAt: Date.now() + 30_000, filename: 'a.txt', contentType: 'text/plain' };

describe('attachments client (shared)', () => {
  it('requestUpload → finalize happy path', async () => {
    const transport = new FakeTransport((req) => {
      if (req.method === 'POST' && req.url.endsWith('/v1/attachments')) return created(presign);
      if (req.url.endsWith('/finalize')) return ok(ready);
      return errEnvelope(404, 'NOT_FOUND');
    });
    const client = new NovaFlowClient({ baseUrl: 'http://x', auth, transport });
    const pre = await client.requestUpload('task-1', { filename: 'a.txt', contentType: 'text/plain', size: 3 });
    expect(pre.attachmentId).toBe('att-1');
    const fin = await client.finalizeAttachment(pre.attachmentId);
    expect(fin.status).toBe('ready');
  });

  it('putBytes PUTs directly to the signed URL (never the API) with progress', async () => {
    const calls: string[] = [];
    const fakeFetch = ((url: string, init: RequestInit) => {
      calls.push(`${init.method} ${url}`);
      return Promise.resolve({ ok: true, status: 200 } as Response);
    }) as typeof fetch;
    let progress = 0;
    await putBytes('https://store/upload/att-1', new Uint8Array([1, 2, 3]), 'text/plain', {
      fetchImpl: fakeFetch,
      onProgress: (f) => (progress = f),
    });
    expect(calls).toEqual(['PUT https://store/upload/att-1']);
    expect(progress).toBe(1);
  });

  it('putBytes maps a non-2xx store response to a typed network error', async () => {
    const fakeFetch = (() => Promise.resolve({ ok: false, status: 403 } as Response)) as typeof fetch;
    await expect(
      putBytes('https://store/upload/att-1', new Uint8Array([1]), 'text/plain', { fetchImpl: fakeFetch }),
    ).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  });

  it('maps oversize at presign to a typed QUOTA_EXCEEDED error', async () => {
    const transport = new FakeTransport(() => errEnvelope(429, 'QUOTA_EXCEEDED', 'too big'));
    const client = new NovaFlowClient({ baseUrl: 'http://x', auth, transport });
    await client.requestUpload('task-1', { filename: 'big', contentType: 'text/plain', size: 99 }).then(
      () => expect.fail('should reject'),
      (e) => {
        expect(isApiError(e)).toBe(true);
        expect(e.code).toBe('QUOTA_EXCEEDED');
      },
    );
  });

  it('maps a disallowed type to VALIDATION_FAILED', async () => {
    const transport = new FakeTransport(() => errEnvelope(422, 'VALIDATION_FAILED'));
    const client = new NovaFlowClient({ baseUrl: 'http://x', auth, transport });
    await expect(
      client.requestUpload('task-1', { filename: 'x.exe', contentType: 'application/x-msdownload', size: 1 }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('finalize idempotent-retry reuses the supplied Idempotency-Key', async () => {
    const transport = new FakeTransport((req) => {
      if (req.url.endsWith('/finalize')) return ok(ready);
      return errEnvelope(404, 'NOT_FOUND');
    });
    const client = new NovaFlowClient({ baseUrl: 'http://x', auth, transport });
    await client.finalizeAttachment('att-1', { idempotencyKey: 'k1' });
    await client.finalizeAttachment('att-1', { idempotencyKey: 'k1' });
    expect(transport.sent.every((r) => r.headers['idempotency-key'] === 'k1')).toBe(true);
  });

  it('downloadUrl typed unwrap + not-available mapping (US2)', async () => {
    const transport = new FakeTransport((req) => {
      if (req.url.endsWith('/download-url')) return ok(dl);
      return errEnvelope(404, 'NOT_FOUND');
    });
    const client = new NovaFlowClient({ baseUrl: 'http://x', auth, transport });
    const got = await client.attachmentDownloadUrl('att-1');
    expect(got.url).toBe(dl.url);

    const badTransport = new FakeTransport(() => errEnvelope(409, 'INVALID_STATE_TRANSITION', 'not ready'));
    const c2 = new NovaFlowClient({ baseUrl: 'http://x', auth, transport: badTransport });
    await expect(c2.attachmentDownloadUrl('att-1')).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
  });

  it('listAttachments + removeAttachment typed unwrap + mapping (US3)', async () => {
    const transport = new FakeTransport((req) => {
      if (req.method === 'GET' && req.url.endsWith('/attachments')) return ok([ready]);
      if (req.method === 'DELETE') return noContent();
      return errEnvelope(404, 'NOT_FOUND');
    });
    const client = new NovaFlowClient({ baseUrl: 'http://x', auth, transport });
    const list = await client.listAttachments('task-1');
    expect(list).toHaveLength(1);
    await expect(client.removeAttachment('att-1')).resolves.toBeUndefined();

    const forbidden = new FakeTransport(() => errEnvelope(403, 'FORBIDDEN'));
    const c2 = new NovaFlowClient({ baseUrl: 'http://x', auth, transport: forbidden });
    await expect(c2.removeAttachment('att-1')).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
