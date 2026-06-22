import type { Attachment } from '@repo/novaflow-api-client';

import {
  useAttachments,
  useDownloadAttachment,
  useRemoveAttachment,
} from '../hooks/use-attachments';
import { button, input, theme } from '../theme';
import { Empty, ErrorBanner, Loading } from './status';

const mono = { fontFamily: 'ui-monospace, monospace', fontSize: 12 } as const;

function formatSize(bytes: number | null): string {
  if (bytes == null) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Lists the ready attachments on an entity (058 US4). Each row shows name/type/size/uploader/time,
 * with a download action (obtains a URL and opens it) and a remove action (shown only when the client
 * believes it is permitted — an affordance only; the server is the sole authority). Failures render an
 * inline banner, never a blank screen (Art. IX).
 */
export function AttachmentList({ entityId, canRemove = false }: { entityId: string; canRemove?: boolean }) {
  const list = useAttachments(entityId);
  const download = useDownloadAttachment();
  const remove = useRemoveAttachment(entityId);

  if (list.isLoading) return <Loading label="Loading attachments…" />;
  if (list.error) return <ErrorBanner error={list.error} />;
  const items = list.data ?? [];
  if (items.length === 0) return <Empty label="No attachments yet" />;

  const open = (a: Attachment) => {
    download.mutate(a.id, {
      onSuccess: (dl) => {
        if (typeof window !== 'undefined') window.open(dl.url, '_blank', 'noopener');
      },
    });
  };

  return (
    <div>
      <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
        {items.map((a) => (
          <li
            key={a.id}
            style={{ border: `1px solid ${theme.border}`, borderRadius: 6, padding: 8, display: 'flex', gap: 8, alignItems: 'center' }}
          >
            <div style={{ flex: 1 }}>
              <div style={{ color: theme.text, fontSize: 13 }}>{a.filename}</div>
              <div style={{ ...mono, color: theme.muted }}>
                {a.contentType} · {formatSize(a.storedSize)} · {a.uploadedBy ?? 'unknown'} · {a.createdAt}
              </div>
            </div>
            <button type="button" style={button} disabled={download.isPending} onClick={() => open(a)}>
              Open
            </button>
            {canRemove && (
              <button
                type="button"
                aria-label={`Remove ${a.filename}`}
                style={{ ...input, cursor: 'pointer', color: theme.danger }}
                disabled={remove.isPending}
                onClick={() => remove.mutate(a.id)}
              >
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
      {download.error != null && <ErrorBanner error={download.error} />}
      {remove.error != null && <ErrorBanner error={remove.error} />}
    </div>
  );
}
