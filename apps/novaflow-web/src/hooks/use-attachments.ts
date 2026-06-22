import { type Attachment, putBytes, type UploadProgress } from '@repo/novaflow-api-client';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';

import { useClient, useSession } from '../lib/runtime-context';

function useWorkspaceId(): string | null {
  return useSession((s) => s.auth?.workspaceId ?? null);
}

/**
 * Attachments for an entity (058, US4). The query is workspace-keyed so a tenant switch purges the
 * cache (WORKSPACE-PURGE) and a stale list never bleeds across workspaces. All upload/download/list/
 * remove logic comes from the shared `@repo/novaflow-api-client` — this hook is thin React glue only.
 */
export function useAttachments(entityId: string): UseQueryResult<Attachment[]> {
  const client = useClient();
  const ws = useWorkspaceId();
  return useQuery({
    queryKey: ['attachments', ws, entityId],
    enabled: ws !== null && entityId !== '',
    queryFn: () => client.listAttachments(entityId),
  });
}

export interface UploadInput {
  entityId: string;
  file: File;
  onProgress?: UploadProgress;
}

/**
 * The upload mutation: requestUpload → putBytes (direct to the store, with progress) → finalize, then
 * invalidate the entity's list. On any failure the mutation rejects so the UI renders an inline banner
 * and the list is left unchanged (no half-uploaded entry, FR-019).
 */
export function useUploadAttachment() {
  const client = useClient();
  const ws = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ entityId, file, onProgress }: UploadInput): Promise<Attachment> => {
      const pre = await client.requestUpload(entityId, {
        filename: file.name,
        contentType: file.type || 'application/octet-stream',
        size: file.size,
      });
      await putBytes(pre.uploadUrl, file, file.type || 'application/octet-stream', onProgress ? { onProgress } : {});
      return client.finalizeAttachment(pre.attachmentId);
    },
    onSuccess: (_a, vars) => {
      void qc.invalidateQueries({ queryKey: ['attachments', ws, vars.entityId] });
    },
  });
}

/** Obtain a short-lived download URL for an attachment (then the caller opens it). */
export function useDownloadAttachment() {
  const client = useClient();
  return useMutation({
    mutationFn: (attachmentId: string) => client.attachmentDownloadUrl(attachmentId),
  });
}

/** Remove an attachment; invalidates the entity's list on success. */
export function useRemoveAttachment(entityId: string) {
  const client = useClient();
  const ws = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (attachmentId: string) => client.removeAttachment(attachmentId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['attachments', ws, entityId] }),
  });
}
