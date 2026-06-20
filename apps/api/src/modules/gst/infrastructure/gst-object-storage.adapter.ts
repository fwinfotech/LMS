import { Injectable } from '@nestjs/common';

import type { GstObjectStoragePort } from '../domain/ports';

/**
 * Local stand-in for object storage of rendered tax-invoice / credit-note documents (038, reuses the 013
 * object-storage contract). A real deployment swaps in an S3/GCS adapter; here the bytes are kept in a
 * process-local map and `signDownload` returns an inert signed URL so the async-document lifecycle is
 * exercisable end-to-end (FR-011, SC-006). The store is shared via a module-level singleton so the worker
 * renderer's writes are visible to the API's download path in-process.
 */
const STORE = new Map<string, { bytes: Buffer; contentType: string }>();

@Injectable()
export class LocalGstObjectStorage implements GstObjectStoragePort {
  async put(storageKey: string, bytes: Buffer, contentType: string): Promise<void> {
    STORE.set(storageKey, { bytes, contentType });
  }

  async signDownload(storageKey: string, ttlSeconds: number): Promise<string> {
    const exp = Date.now() + ttlSeconds * 1000;
    return `https://cdn.local/${encodeURIComponent(storageKey)}?exp=${exp}`;
  }

  /** Test/inspection helper — not part of the port. */
  has(storageKey: string): boolean {
    return STORE.has(storageKey);
  }
}
