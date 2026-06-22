import { type Attachment, type NovaFlowClient, putBytes, type UploadProgress } from '@repo/novaflow-api-client';

/**
 * Mobile attachment upload (058 US5, FR-020/FR-021). Framework-agnostic: a picked asset (camera /
 * library / document) is described by {@link PickedAsset}; the shared `@repo/novaflow-api-client` upload
 * flow (requestUpload → putBytes → finalize) is reused verbatim — NO duplicated upload logic (Art. X).
 * A flaky-connection failure rejects with the typed client error and leaves no orphaned ready entry
 * (the finalize never runs / never succeeds, so the attachment stays pending and is reaped server-side).
 */
export interface PickedAsset {
  /** Original file name. */
  name: string;
  /** MIME content type. */
  contentType: string;
  /** Byte size. */
  size: number;
  /** The bytes to upload (an RN Blob/ArrayBuffer/Uint8Array). */
  body: Blob | ArrayBuffer | Uint8Array;
}

export interface UploadAssetOptions {
  onProgress?: UploadProgress;
}

/**
 * Upload a picked asset to a target node, returning the finalized attachment. Throws the shared typed
 * ApiError on failure so the RN shell can show a retryable banner.
 */
export async function uploadPickedAsset(
  client: NovaFlowClient,
  entityId: string,
  asset: PickedAsset,
  options: UploadAssetOptions = {},
): Promise<Attachment> {
  const pre = await client.requestUpload(entityId, {
    filename: asset.name,
    contentType: asset.contentType,
    size: asset.size,
  });
  await putBytes(pre.uploadUrl, asset.body, asset.contentType, options.onProgress ? { onProgress: options.onProgress } : {});
  return client.finalizeAttachment(pre.attachmentId);
}
