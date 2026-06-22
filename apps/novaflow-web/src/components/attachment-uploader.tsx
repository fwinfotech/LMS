import { useRef, useState } from 'react';

import { useUploadAttachment } from '../hooks/use-attachments';
import { button, theme } from '../theme';
import { ErrorBanner } from './status';

/**
 * Drag-and-drop + file-picker uploader for a node (058 US4, FR-019). Shows a visible progress indicator
 * during the direct-to-store PUT, and renders an inline error banner on failure — never a blank screen,
 * and no half-uploaded entry appears in the list (the list only invalidates on a successful finalize).
 */
export function AttachmentUploader({ entityId }: { entityId: string }) {
  const upload = useUploadAttachment();
  const [progress, setProgress] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const start = (file: File) => {
    setProgress(0);
    upload.mutate(
      { entityId, file, onProgress: setProgress },
      {
        onSettled: () => setProgress(null),
      },
    );
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) start(file);
  };

  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        aria-label="Upload attachment"
        onClick={() => fileRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') fileRef.current?.click();
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        style={{
          border: `1px dashed ${dragOver ? theme.accent : theme.border}`,
          borderRadius: 8,
          padding: 16,
          textAlign: 'center',
          color: theme.muted,
          cursor: 'pointer',
          fontSize: 13,
        }}
      >
        Drop a file here, or click to choose
        <input
          ref={fileRef}
          type="file"
          aria-label="File input"
          style={{ display: 'none' }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) start(file);
            e.target.value = '';
          }}
        />
      </div>

      {progress !== null && (
        <div aria-label="Upload progress" style={{ marginTop: 8 }}>
          <div style={{ ...{ fontFamily: 'ui-monospace, monospace', fontSize: 12 }, color: theme.muted }}>
            Uploading… {Math.round(progress * 100)}%
          </div>
          <div style={{ height: 4, background: theme.border, borderRadius: 2, marginTop: 4 }}>
            <div style={{ height: 4, width: `${Math.round(progress * 100)}%`, background: theme.accent, borderRadius: 2 }} />
          </div>
        </div>
      )}

      {/* Inline error banner — never a blank screen, and no orphaned ready entry is shown (the list
          only refreshes on a successful finalize). */}
      {upload.error != null && <ErrorBanner error={upload.error} />}

      <div style={{ marginTop: 8 }}>
        <button type="button" style={button} onClick={() => fileRef.current?.click()} disabled={upload.isPending}>
          Choose file
        </button>
      </div>
    </div>
  );
}
