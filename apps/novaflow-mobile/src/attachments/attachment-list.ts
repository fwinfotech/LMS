import type { Attachment, DownloadUrl, NovaFlowClient } from '@repo/novaflow-api-client';

/**
 * Mobile attachment list + open (058 US5, FR-020). Thin reuse of the shared `@repo/novaflow-api-client`:
 * list the ready attachments on a node and obtain a short-lived download URL to open a permitted one.
 * No upload/download logic is duplicated here — it lives once in the shared client (Art. X).
 */

/** List the ready attachments on a node. */
export function listNodeAttachments(client: NovaFlowClient, entityId: string): Promise<Attachment[]> {
  return client.listAttachments(entityId);
}

/** Obtain a short-lived signed download URL for a permitted attachment (the shell opens it). */
export function openAttachment(client: NovaFlowClient, attachmentId: string): Promise<DownloadUrl> {
  return client.attachmentDownloadUrl(attachmentId);
}
