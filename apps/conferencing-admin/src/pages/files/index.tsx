import { roleHasPermission } from '@repo/conferencing-domain';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { useAuth } from '../../hooks/use-auth';
import {
  type FileLibraryItemDto,
  useFileAccessLog,
  useFileLibrary,
  useGrantFileAccess,
  useRevokeFileGrant,
} from '../../hooks/use-files';
import { apiErrorCode } from '../../lib/api-error';

/**
 * The admin file library (FR-014). Read-only library + per-file access-log over the
 * generated `@repo/conferencing-api-client` (the `file:read` permission — Owner/Admin/Auditor);
 * grant/revoke through the PUBLIC host surface (a host/admin session token — there is
 * NO admin grant/revoke route, FR-014). An AUDITOR (file:read, read-only) sees the
 * library + access log but NO grant/revoke controls. Tenant isolation + the permission
 * are enforced server-side (a foreign org → 404; a member lacking file:read → 403).
 * Lifecycle states surface with a NON-COLOR cue (text label).
 */
export function AdminFilesPage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const { session } = useAuth();
  const [selected, setSelected] = useState<{ fileId: string; meetingId: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const library = useFileLibrary(org?.orgId ?? null);
  const accessLog = useFileAccessLog(org?.orgId ?? null, selected?.fileId ?? null, {
    enabled: selected !== null,
  });
  const grant = useGrantFileAccess(selected?.meetingId ?? '');
  const revoke = useRevokeFileGrant(selected?.meetingId ?? '');

  if (org === null) return <SignInGate />;

  // Grant/revoke is a host/admin mutation; an AUDITOR (file:read only) is read-only.
  const canManageGrants = org.role === 'OWNER' || org.role === 'ADMIN' || org.role === 'HOST';
  const canRead = roleHasPermission(org.role, 'file:read');
  void canRead;

  function statusLabel(state: string): string {
    switch (state) {
      case 'QUARANTINED':
        return t('files.status.quarantined');
      case 'EXPIRED_DELETED':
        return t('files.status.deleted');
      case 'PENDING_UPLOAD':
        return t('files.status.pending');
      default:
        return t('files.status.active');
    }
  }

  function onGrant(): void {
    if (session === null || selected === null) return;
    setActionError(null);
    grant.mutate(
      {
        sessionToken: session.accessToken,
        fileId: selected.fileId,
        subjectType: 'ROLE',
        subjectRole: 'PARTICIPANT',
        capability: 'VIEW',
      },
      {
        onError: (err) => {
          const code = apiErrorCode(err);
          setActionError(
            code === 'FILE_NOT_PERMITTED'
              ? t('files.error.notPermitted')
              : t('files.error.generic'),
          );
        },
        onSuccess: () => void accessLog.refetch(),
      },
    );
  }

  if (library.isError) {
    return (
      <main>
        <AdminNav />
        <h1>{t('files.title')}</h1>
        <ApiErrorAlert error={library.error} />
      </main>
    );
  }

  const items = library.data?.items ?? [];

  return (
    <main>
      <AdminNav />
      <h1>{t('files.title')}</h1>

      {actionError !== null && (
        <p role="alert" data-testid="files-action-error">
          {actionError}
        </p>
      )}

      <table data-testid="files-table">
        <thead>
          <tr>
            <th>{t('files.columns.name')}</th>
            <th>{t('files.columns.status')}</th>
            <th>{t('files.columns.versions')}</th>
            <th>{t('files.columns.actions')}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item: FileLibraryItemDto) => (
            <tr key={item.id} data-testid={`file-row-${item.id}`}>
              <td>{item.displayName}</td>
              <td data-testid={`file-status-${item.id}`}>
                {statusLabel(item.lifecycleState)}
                {item.legalHold && ` · ${t('files.status.legalHold')}`}
              </td>
              <td>{item.versionCount}</td>
              <td>
                <button
                  type="button"
                  onClick={() => setSelected({ fileId: item.id, meetingId: item.meetingId })}
                  data-testid={`file-access-log-${item.id}`}
                >
                  {t('files.actions.viewAccessLog')}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {items.length === 0 && <p>{t('files.empty')}</p>}

      {selected !== null && (
        <section aria-label={t('files.accessLog.title')} data-testid="files-access-log">
          <h2>{t('files.accessLog.title')}</h2>
          <button type="button" onClick={() => setSelected(null)}>
            {t('files.accessLog.close')}
          </button>
          {accessLog.isError ? (
            <ApiErrorAlert error={accessLog.error} />
          ) : (
            <>
              <h3>{t('files.accessLog.versionsHeading')}</h3>
              <ul>
                {(accessLog.data?.versions ?? []).map((v) => (
                  <li key={v.id}>
                    {t('files.list.version', { n: v.versionSequence })} · {v.scanStatus}
                    {v.integrityMismatch && ` · ${t('files.status.integrityMismatch')}`}
                  </li>
                ))}
              </ul>
              <h3>{t('files.accessLog.eventsHeading')}</h3>
              <ul>
                {(accessLog.data?.events ?? []).map((e, i) => (
                  <li key={`${e.eventType}-${e.createdAt}-${i}`}>
                    {`${e.actor.type} · ${e.eventType}`}
                    {e.capability !== null && ` (${e.capability})`}
                    {e.reason !== null && ` — ${e.reason}`}
                  </li>
                ))}
              </ul>
              {canManageGrants && (
                <div data-testid="files-grant-controls">
                  <button type="button" onClick={onGrant} data-testid="file-grant-participant-view">
                    {t('files.actions.grantParticipantView')}
                  </button>
                  {(accessLog.data?.events ?? []).length >= 0 && (
                    <RevokeControls
                      orgId={org.orgId}
                      meetingId={selected.meetingId}
                      fileId={selected.fileId}
                      onRevoked={() => void accessLog.refetch()}
                      revoke={(grantId) => {
                        if (session === null) return;
                        revoke.mutate({
                          sessionToken: session.accessToken,
                          fileId: selected.fileId,
                          grantId,
                        });
                      }}
                    />
                  )}
                </div>
              )}
            </>
          )}
        </section>
      )}
    </main>
  );
}

/** A minimal revoke affordance (a host/admin enters a grant id to revoke). */
function RevokeControls({
  orgId,
  meetingId,
  fileId,
  onRevoked,
  revoke,
}: {
  orgId: string;
  meetingId: string;
  fileId: string;
  onRevoked: () => void;
  revoke: (grantId: string) => void;
}) {
  const { t } = useTranslation();
  const [grantId, setGrantId] = useState('');
  void orgId;
  void meetingId;
  void fileId;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (grantId.trim().length > 0) {
          revoke(grantId.trim());
          setGrantId('');
          onRevoked();
        }
      }}
    >
      <label>
        {t('files.actions.revokeLabel')}
        <input
          type="text"
          value={grantId}
          onChange={(e) => setGrantId(e.target.value)}
          aria-label={t('files.actions.revokeLabel')}
        />
      </label>
      <button type="submit" data-testid="file-revoke">
        {t('files.actions.revoke')}
      </button>
    </form>
  );
}
