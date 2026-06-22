import {
  ApiError,
  type Attachment,
  type NovaFlowClient,
  type PresignResult,
} from '@repo/novaflow-api-client';
import { describe, expect, it, vi } from 'vitest';

import { type PickedAsset, uploadPickedAsset } from './attachment-picker';

// putBytes does the direct-to-store PUT (outside the API). Stub it so the test drives the shared
// upload flow without a real object store.
vi.mock('@repo/novaflow-api-client', async (orig) => {
  const actual = await orig<typeof import('@repo/novaflow-api-client')>();
  return { ...actual, putBytes: vi.fn(() => Promise.resolve()) };
});

const presign: PresignResult = {
  attachmentId: 'att-1',
  uploadUrl: 'https://store/att-1',
  expiresAt: Date.now() + 60_000,
  storageKey: 'attachments/ws-1/att-1',
  filename: 'photo.jpg',
  contentType: 'image/jpeg',
  status: 'pending',
};

const ready: Attachment = {
  id: 'att-1',
  targetId: 'task-1',
  filename: 'photo.jpg',
  contentType: 'image/jpeg',
  declaredSize: 3,
  storedSize: 3,
  checksum: 'abc',
  status: 'ready',
  uploadedBy: 'u1',
  createdAt: 't',
  finalizedAt: 't',
};

const asset: PickedAsset = { name: 'photo.jpg', contentType: 'image/jpeg', size: 3, body: new Uint8Array([1, 2, 3]) };

describe('mobile uploadPickedAsset (US5)', () => {
  it('a picked image drives the shared requestUpload → putBytes → finalize flow', async () => {
    const client = {
      requestUpload: vi.fn(() => Promise.resolve(presign)),
      finalizeAttachment: vi.fn(() => Promise.resolve(ready)),
    } as unknown as NovaFlowClient;

    const result = await uploadPickedAsset(client, 'task-1', asset);
    expect(result.status).toBe('ready');
    expect(client.requestUpload).toHaveBeenCalledWith('task-1', {
      filename: 'photo.jpg',
      contentType: 'image/jpeg',
      size: 3,
    });
    expect(client.finalizeAttachment).toHaveBeenCalledWith('att-1');
  });

  it('a flaky-upload failure surfaces a retryable error and leaves no finalized (orphan) entry (Acc 2)', async () => {
    const finalize = vi.fn();
    const client = {
      requestUpload: vi.fn(() => Promise.resolve(presign)),
      finalizeAttachment: finalize,
    } as unknown as NovaFlowClient;

    // putBytes (the direct PUT) fails on a flaky connection.
    const { putBytes } = await import('@repo/novaflow-api-client');
    (putBytes as unknown as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new ApiError('NETWORK_ERROR', 'flaky', 0));

    await expect(uploadPickedAsset(client, 'task-1', asset)).rejects.toBeInstanceOf(ApiError);
    // finalize is never reached → no ready (orphan) attachment is created (it stays pending, reaped later).
    expect(finalize).not.toHaveBeenCalled();
  });
});
