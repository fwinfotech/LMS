import { networkError } from './errors';
import type { Attachment, DownloadUrl, PresignResult, UploadFileMeta } from './types';

/**
 * The shared attachments client (Art. X / FR-021): all upload/download/list/remove logic lives HERE so
 * web and mobile reuse it. File bytes NEVER go through the API (FR-002): `requestUpload` mints a signed
 * upload URL, `putBytes` PUTs the bytes DIRECTLY to the object store, and `finalize` confirms. The
 * direct PUT is the only place a body is sent off the signed URL — the API only sees metadata.
 *
 * This module is a small surface that composes `NovaFlowClient`'s typed request pipeline (passed in)
 * with a direct-PUT helper. The client methods (`requestUpload`/`finalize`/`downloadUrl`/`list`/
 * `remove`) are exposed on the main client; `putBytes` is a free function because it bypasses the API.
 */

/** Progress callback for a direct PUT (0..1). */
export type UploadProgress = (fraction: number) => void;

export interface PutBytesOptions {
  onProgress?: UploadProgress;
  /** Inject a fetch impl for tests; defaults to the platform fetch. */
  fetchImpl?: typeof fetch;
}

/**
 * PUT the file bytes DIRECTLY to a presigned upload URL (no API proxy, FR-002). Uses XHR when available
 * (for progress) and falls back to fetch. Throws a typed network error on transport failure or a
 * non-2xx from the store so the caller never sees a raw rejection.
 */
export async function putBytes(
  url: string,
  body: Blob | ArrayBuffer | Uint8Array,
  contentType: string,
  options: PutBytesOptions = {},
): Promise<void> {
  const { onProgress } = options;
  // Prefer XHR for upload progress when in a browser-like environment.
  const XHR = (globalThis as { XMLHttpRequest?: typeof XMLHttpRequest }).XMLHttpRequest;
  if (XHR && onProgress) {
    await new Promise<void>((resolve, reject) => {
      const xhr = new XHR();
      xhr.open('PUT', url);
      xhr.setRequestHeader('content-type', contentType);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(e.loaded / e.total);
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress(1);
          resolve();
        } else {
          reject(networkError(`Upload failed (${xhr.status})`));
        }
      };
      xhr.onerror = () => reject(networkError('Upload failed'));
      xhr.send(body as XMLHttpRequestBodyInit);
    });
    return;
  }

  const fetchImpl = options.fetchImpl ?? (globalThis as { fetch?: typeof fetch }).fetch;
  if (!fetchImpl) throw networkError('No fetch implementation available for direct upload');
  let res: Response;
  try {
    res = await fetchImpl(url, { method: 'PUT', headers: { 'content-type': contentType }, body: body as BodyInit });
  } catch (err) {
    throw networkError(err instanceof Error ? err.message : 'Upload failed');
  }
  if (!res.ok) throw networkError(`Upload failed (${res.status})`);
  onProgress?.(1);
}

/** The request shapes the attachments client methods send (consumed by NovaFlowClient). */
export type { Attachment, DownloadUrl, PresignResult, UploadFileMeta };
