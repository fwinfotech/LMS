import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  fileContentUrl,
  type FileListItemDto,
  putFileBytes,
  useAuthorizeUpload,
  useFileList,
  useFinalizeUpload,
  useIssueFileAccess,
} from '../../hooks/use-files';
import { apiErrorCode } from '../../lib/api-error';

/**
 * T064 — the in-room file panel (US1/US2). An upload control (keyboard-operable, shown
 * only when the caller may upload), a role-gated file list (default-deny — only the
 * files the server returns; each row shows its scan/lifecycle state with a NON-COLOR
 * cue — icon + localized text), and preview/download affordances bounded by the
 * caller's effectiveCapability. Everything goes through `use-files` over the generated
 * client (Article XIX); the signed upload PUT / content GET are direct capability-URL
 * calls. State changes are announced via an ARIA live region (WCAG 2.2 AA).
 */
export function FilesPanel({
  sessionToken,
  meetingId,
  canUpload = false,
  enabled = true,
}: {
  sessionToken: string | null;
  meetingId: string;
  canUpload?: boolean;
  enabled?: boolean;
}) {
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [declaredType, setDeclaredType] = useState('application/pdf');
  const [bytes, setBytes] = useState<ArrayBuffer | null>(null);

  const list = useFileList(sessionToken, meetingId, { enabled });
  const authorize = useAuthorizeUpload(meetingId);
  const finalize = useFinalizeUpload(meetingId);
  const issueAccess = useIssueFileAccess();

  const items = list.data?.items ?? [];

  function mapError(err: unknown): string {
    const code = apiErrorCode(err);
    switch (code) {
      case 'FILE_TYPE_NOT_ALLOWED':
        return t('session.files.error.typeNotAllowed');
      case 'FILE_TOO_LARGE':
        return t('session.files.error.tooLarge');
      case 'FILE_SCAN_PENDING':
        return t('session.files.error.scanPending');
      case 'FILE_QUARANTINED':
        return t('session.files.error.quarantined');
      case 'FILE_NOT_PERMITTED':
        return t('session.files.error.notPermitted');
      case 'FILE_EXPIRED':
        return t('session.files.error.expired');
      case 'UPLOAD_AUTHORIZATION_EXPIRED':
        return t('session.files.error.uploadExpired');
      default:
        return t('session.files.error.generic');
    }
  }

  async function handleUpload(): Promise<void> {
    if (sessionToken === null || bytes === null || displayName.trim().length === 0) return;
    setError(null);
    setUploading(true);
    try {
      const auth = await authorize.mutateAsync({
        sessionToken,
        displayName: displayName.trim(),
        declaredType,
        declaredSize: bytes.byteLength,
      });
      const put = await putFileBytes(auth.uploadUrl, bytes);
      if (!put.ok) {
        setError(t('session.files.error.generic'));
        return;
      }
      await finalize.mutateAsync({
        sessionToken,
        fileId: auth.fileId,
        uploadAuthorizationId: auth.uploadAuthorizationId,
      });
      setDisplayName('');
      setBytes(null);
    } catch (err) {
      setError(mapError(err));
    } finally {
      setUploading(false);
    }
  }

  async function handleOpen(file: FileListItemDto, capability: 'VIEW' | 'DOWNLOAD'): Promise<void> {
    if (sessionToken === null) return;
    setError(null);
    try {
      const access = await issueAccess.mutateAsync({ sessionToken, fileId: file.id, capability });
      window.open(fileContentUrl(access.accessUrl), '_blank', 'noopener');
    } catch (err) {
      setError(mapError(err));
    }
  }

  return (
    <section aria-label={t('session.files.title')} className="files-panel">
      <h2>{t('session.files.title')}</h2>

      {canUpload && (
        <form
          aria-label={t('session.files.upload.heading')}
          onSubmit={(e) => {
            e.preventDefault();
            void handleUpload();
          }}
        >
          <h3>{t('session.files.upload.heading')}</h3>
          <label>
            {t('session.files.upload.nameLabel')}
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              aria-label={t('session.files.upload.nameLabel')}
            />
          </label>
          <label>
            {t('session.files.upload.typeLabel')}
            <select
              value={declaredType}
              onChange={(e) => setDeclaredType(e.target.value)}
              aria-label={t('session.files.upload.typeLabel')}
            >
              <option value="application/pdf">PDF</option>
              <option value="image/png">PNG</option>
              <option value="image/jpeg">JPEG</option>
              <option value="text/plain">Text</option>
            </select>
          </label>
          <label>
            {t('session.files.upload.fileLabel')}
            <input
              type="file"
              aria-label={t('session.files.upload.fileLabel')}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file !== undefined) {
                  if (displayName.trim().length === 0) setDisplayName(file.name);
                  void file.arrayBuffer().then((buf) => setBytes(buf));
                }
              }}
            />
          </label>
          <button type="submit" disabled={uploading || bytes === null}>
            {uploading ? t('session.files.upload.uploading') : t('session.files.upload.submit')}
          </button>
        </form>
      )}

      <section aria-label={t('session.files.list.heading')}>
        <h3>{t('session.files.list.heading')}</h3>
        <ul className="files-list" aria-label={t('session.files.list.heading')}>
          {items.length === 0 && <li>{t('session.files.empty')}</li>}
          {items.map((file) => (
            <FileRow key={file.id} file={file} onOpen={handleOpen} />
          ))}
        </ul>
        <div aria-live="polite" className="sr-only">
          {items.length > 0 ? t('session.files.liveRegion') : ''}
        </div>
      </section>

      {error !== null && (
        <p role="alert" className="files-error">
          {error}
        </p>
      )}
    </section>
  );
}

/** A file row with a NON-COLOR status cue (icon glyph + localized text). */
function FileRow({
  file,
  onOpen,
}: {
  file: FileListItemDto;
  onOpen: (file: FileListItemDto, capability: 'VIEW' | 'DOWNLOAD') => void;
}) {
  const { t } = useTranslation();
  const canDownload = file.effectiveCapability === 'DOWNLOAD';
  return (
    <li>
      <StatusBadge
        state={file.lifecycleState}
        scan={file.currentVersion?.scanStatus ?? 'PENDING'}
      />
      <span className="files-name">{file.displayName}</span>
      {file.currentVersion !== null && (
        <span className="files-version">
          {t('session.files.list.version', { n: file.currentVersion.versionSequence })}
          {' · '}
          {t('session.files.list.current')}
        </span>
      )}
      <span className="files-actions">
        <button type="button" onClick={() => onOpen(file, 'VIEW')}>
          {t('session.files.list.preview')}
        </button>
        {canDownload && (
          <button type="button" onClick={() => onOpen(file, 'DOWNLOAD')}>
            {t('session.files.list.download')}
          </button>
        )}
      </span>
    </li>
  );
}

/** A non-color lifecycle/scan cue (icon glyph + text label) — WCAG 2.2 AA. */
function StatusBadge({ state, scan }: { state: string; scan: string }) {
  const { t } = useTranslation();
  let glyph = '📄';
  let label = t('session.files.status.active');
  if (state === 'QUARANTINED') {
    glyph = '⛔';
    label = t('session.files.status.quarantined');
  } else if (state === 'EXPIRED_DELETED') {
    glyph = '🗑️';
    label = t('session.files.status.expired');
  } else if (state === 'PENDING_UPLOAD' || scan === 'PENDING') {
    glyph = '⏳';
    label = t('session.files.status.scanning');
  }
  return (
    <span className={`files-status files-status-${state.toLowerCase()}`}>
      <span aria-hidden="true">{glyph}</span> <span>{label}</span>
    </span>
  );
}
