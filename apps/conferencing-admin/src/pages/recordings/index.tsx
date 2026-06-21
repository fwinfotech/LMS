import { roleHasPermission } from '@repo/conferencing-domain';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { useAuth } from '../../hooks/use-auth';
import {
  type RecordingLibraryItemDto,
  useIssueRecordingAccess,
  useRecordingAccessLog,
  useRecordingLibrary,
  useVerifyRecording,
} from '../../hooks/use-recordings';
import { apiErrorCode } from '../../lib/api-error';

/**
 * The admin recording library (US6/US4). Read-only library + per-recording access
 * log over the generated `@repo/conferencing-api-client`; role-gated playback/download via a
 * signed capability URL (a "request access" action mints the URL, the caller opens
 * it as a DIRECT browser GET — NOT a generated-client call, Article XIX); an
 * integrity-verify action. Tenant isolation + the `recording:read` permission are
 * enforced server-side. An AUDITOR (recording:read, read-only) sees the library +
 * access log; the playback/download is surfaced but gated by the server's audience
 * check (a 403 → "you don't have access"). No transcript/search/clip affordance.
 */
export function AdminRecordingsPage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const { session } = useAuth();
  const [selected, setSelected] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const library = useRecordingLibrary(org?.orgId ?? null);
  const accessLog = useRecordingAccessLog(org?.orgId ?? null, selected, {
    enabled: selected !== null,
  });
  const verify = useVerifyRecording(org?.orgId ?? '');
  const issueAccess = useIssueRecordingAccess();

  if (org === null) return <SignInGate />;

  const canVerify = roleHasPermission(org.role, 'recording:read');

  const onRequestAccess = (recordingId: string, capability: 'VIEW' | 'DOWNLOAD'): void => {
    setActionError(null);
    if (session === null) return;
    issueAccess.mutate(
      { sessionToken: session.accessToken, recordingId, capability },
      {
        onSuccess: (result) => {
          // Open the signed capability URL as a direct browser GET (presigned-style).
          window.open(result.absoluteUrl, '_blank', 'noopener');
        },
        onError: (err) => {
          const code = apiErrorCode(err);
          if (code === 'RECORDING_ACCESS_DENIED') {
            setActionError(t('recordings.error.accessDenied'));
          } else if (code === 'RECORDING_DELETED_BY_RETENTION') {
            setActionError(t('recordings.error.deletedByRetention'));
          } else if (code === 'RECORDING_INTEGRITY_FAILED') {
            setActionError(t('recordings.error.integrityFailed'));
          } else if (code === 'ACCESS_URL_EXPIRED') {
            setActionError(t('recordings.error.accessExpired'));
          } else {
            setActionError(t('recordings.error.generic'));
          }
        },
      },
    );
  };

  if (library.isError) {
    return (
      <main>
        <AdminNav />
        <h1>{t('recordings.title')}</h1>
        <ApiErrorAlert error={library.error} />
      </main>
    );
  }

  const items = library.data?.items ?? [];

  return (
    <main>
      <AdminNav />
      <h1>{t('recordings.title')}</h1>

      {actionError !== null && (
        <p role="alert" data-testid="recordings-action-error">
          {actionError}
        </p>
      )}

      <table data-testid="recordings-table">
        <thead>
          <tr>
            <th>{t('recordings.columns.session')}</th>
            <th>{t('recordings.columns.status')}</th>
            <th>{t('recordings.columns.startedBy')}</th>
            <th>{t('recordings.columns.integrity')}</th>
            <th>{t('recordings.columns.actions')}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item: RecordingLibraryItemDto) => (
            <tr key={item.id} data-testid={`recording-row-${item.id}`}>
              <td>{item.meetingId}</td>
              <td data-testid={`recording-status-${item.id}`}>
                {item.status === 'DELETED_BY_RETENTION'
                  ? t('recordings.status.deleted')
                  : item.status === 'FAILED'
                    ? t('recordings.status.failed')
                    : t('recordings.status.finalized')}
              </td>
              <td>{item.startedByDisplayName}</td>
              <td>
                {item.integrityMismatch
                  ? t('recordings.integrity.mismatch')
                  : item.integrityVerifiedAt !== null
                    ? t('recordings.integrity.verified')
                    : t('recordings.integrity.unverified')}
                {item.legalHold && ` · ${t('recordings.integrity.legalHold')}`}
              </td>
              <td>
                <button
                  type="button"
                  onClick={() => setSelected(item.id)}
                  data-testid={`recording-access-log-${item.id}`}
                >
                  {t('recordings.actions.viewAccessLog')}
                </button>
                {item.status === 'FINALIZED' && !item.integrityMismatch && (
                  <>
                    <button
                      type="button"
                      onClick={() => onRequestAccess(item.id, 'VIEW')}
                      data-testid={`recording-view-${item.id}`}
                    >
                      {t('recordings.actions.view')}
                    </button>
                    <button
                      type="button"
                      onClick={() => onRequestAccess(item.id, 'DOWNLOAD')}
                      data-testid={`recording-download-${item.id}`}
                    >
                      {t('recordings.actions.download')}
                    </button>
                  </>
                )}
                {canVerify && item.status === 'FINALIZED' && (
                  <button
                    type="button"
                    onClick={() => verify.mutate(item.id)}
                    data-testid={`recording-verify-${item.id}`}
                  >
                    {t('recordings.actions.verify')}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {items.length === 0 && <p>{t('recordings.empty')}</p>}

      {selected !== null && (
        <section aria-label={t('recordings.accessLog.title')} data-testid="recordings-access-log">
          <h2>{t('recordings.accessLog.title')}</h2>
          <button type="button" onClick={() => setSelected(null)}>
            {t('recordings.accessLog.close')}
          </button>
          {accessLog.isError ? (
            <ApiErrorAlert error={accessLog.error} />
          ) : (
            <>
              <h3>{t('recordings.accessLog.accessHeading')}</h3>
              <ul>
                {(accessLog.data?.access ?? []).map((e) => (
                  <li key={e.id}>
                    {`${e.actorDisplayName} · ${e.eventType}`}
                    {e.capability !== null && ` (${e.capability})`}
                    {e.reason !== null && ` — ${e.reason}`}
                  </li>
                ))}
              </ul>
              <h3>{t('recordings.accessLog.custodyHeading')}</h3>
              <ul>
                {(accessLog.data?.custody ?? []).map((e) => (
                  <li key={e.id}>{`${e.actorDisplayName ?? 'system'} · ${e.eventType}`}</li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}
    </main>
  );
}
