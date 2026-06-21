import { roleHasPermission } from '@repo/conferencing-domain';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import { ApiErrorAlert } from '../../components/api-error-alert';
import {
  type CertificateDto,
  useCertificates,
  useIssueCertificates,
  useRevokeCertificate,
} from '../../hooks/use-attendance';
import { apiBaseUrl } from '../../hooks/use-auth';

/**
 * T082/T085 — the admin certificate console (US5/US6). Lists the org's certificates with
 * the verify link, an issue-by-session control, and a revoke control. Statuses are explicit
 * TEXT (never color-only, WCAG 2.2 AA); the issue/revoke controls are disabled for a role
 * lacking `attendance:manage` (a UI hint only — the server authorizes). i18n (en + hi).
 */
export function AttendanceCertificatesPage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const [sessionId, setSessionId] = useState('');
  const [issuedLinks, setIssuedLinks] = useState<Record<string, string>>({});

  const certificates = useCertificates(org?.orgId ?? null, {}, { enabled: org !== null });
  const issue = useIssueCertificates(org?.orgId ?? '');
  const revoke = useRevokeCertificate(org?.orgId ?? '');

  if (org === null) return <SignInGate />;
  const canManage = roleHasPermission(org.role, 'attendance:manage');
  const items: CertificateDto[] = certificates.data?.items ?? [];

  const onIssue = (): void => {
    if (sessionId === '') return;
    issue.mutate(sessionId, {
      onSuccess: (result) => {
        const links: Record<string, string> = {};
        for (const item of result.items) {
          if (item.verifyUrl !== null && item.verifyUrl !== undefined) {
            links[item.certificateId] = `${apiBaseUrl}${item.verifyUrl}`;
          }
        }
        setIssuedLinks((prev) => ({ ...prev, ...links }));
      },
    });
  };

  return (
    <main>
      <AdminNav />
      <h1>{t('attendance.certificate.title')}</h1>

      <div data-testid="attendance-issue">
        <label>
          {t('attendance.filters.session')}
          <input
            type="text"
            value={sessionId}
            onChange={(e) => setSessionId(e.target.value)}
            data-testid="attendance-issue-session"
          />
        </label>
        <button
          type="button"
          onClick={onIssue}
          disabled={!canManage || issue.isPending}
          title={!canManage ? t('attendance.override.noPermission') : undefined}
          data-testid="attendance-issue-submit"
        >
          {issue.isPending
            ? t('attendance.certificate.issuing')
            : t('attendance.certificate.issue')}
        </button>
      </div>

      {certificates.isError ? (
        <ApiErrorAlert error={certificates.error} />
      ) : certificates.isLoading ? (
        <p>{t('attendance.loading')}</p>
      ) : items.length === 0 ? (
        <p>{t('attendance.certificate.empty')}</p>
      ) : (
        <table data-testid="attendance-certificates-table">
          <thead>
            <tr>
              <th>{t('attendance.columns.participant')}</th>
              <th>{t('attendance.columns.verdict')}</th>
              <th>{t('attendance.certificate.verifyLink')}</th>
              <th>{t('attendance.columns.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((cert) => (
              <tr key={cert.certificateId} data-testid={`certificate-row-${cert.certificateId}`}>
                <td>{cert.subject.displayName}</td>
                <td data-testid={`certificate-status-${cert.certificateId}`}>
                  {t(`attendance.certificate.status.${cert.status}`)}
                </td>
                <td>
                  {issuedLinks[cert.certificateId] !== undefined ? (
                    <a
                      href={issuedLinks[cert.certificateId]}
                      data-testid={`certificate-link-${cert.certificateId}`}
                    >
                      {t('attendance.certificate.verifyLink')}
                    </a>
                  ) : (
                    '—'
                  )}
                </td>
                <td>
                  {cert.status === 'ISSUED' && (
                    <button
                      type="button"
                      onClick={() => revoke.mutate({ certificateId: cert.certificateId })}
                      disabled={!canManage || revoke.isPending}
                      title={!canManage ? t('attendance.override.noPermission') : undefined}
                      data-testid={`certificate-revoke-${cert.certificateId}`}
                    >
                      {revoke.isPending
                        ? t('attendance.certificate.revoking')
                        : t('attendance.certificate.revoke')}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
