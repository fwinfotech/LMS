import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import { downloadJson, useEvidencePack } from '../../hooks/use-audit';

/**
 * Feature 009 US7 — the one-click evidence-pack export + verification-status
 * display. A single Export button downloads the JSON attachment; a panel shows the
 * embedded chain-verification status with a prominent, NON-COLOR-ONLY tamper
 * banner (text + position, WCAG 2.2 AA) when intact === false (the pack still
 * exports — the status IS the evidence). The seam sections render their labels.
 */
export function AuditEvidencePackPage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const [draft, setDraft] = useState('');
  const [sessionRef, setSessionRef] = useState<string | null>(null);
  const [downloaded, setDownloaded] = useState(false);

  const pack = useEvidencePack(org?.orgId ?? null, sessionRef, {
    enabled: sessionRef !== null,
  });

  useEffect(() => {
    if (sessionRef !== null && pack.isSuccess && pack.data !== undefined && !downloaded) {
      downloadJson(`evidence-pack-${sessionRef}.json`, pack.data);
      setDownloaded(true);
    }
  }, [sessionRef, pack.isSuccess, pack.data, downloaded]);

  if (org === null) return <SignInGate />;

  const data = pack.data;

  return (
    <main>
      <AdminNav />
      <h1>{t('audit.pack.title')}</h1>

      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          setDownloaded(false);
          setSessionRef(draft === '' ? null : draft);
        }}
      >
        <div>
          <label htmlFor="pack-session">{t('audit.timeline.sessionRefLabel')}</label>
          <input
            id="pack-session"
            type="text"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
        </div>
        <button type="submit" disabled={pack.isFetching}>
          {pack.isFetching ? t('audit.pack.generating') : t('audit.pack.export')}
        </button>
      </form>

      <ApiErrorAlert error={pack.error} />

      {data !== undefined ? (
        <section aria-label={t('audit.pack.verification')}>
          <h2>{t('audit.pack.verification')}</h2>
          {data.verification.intact ? (
            <p role="status">{t('audit.verify.intact')}</p>
          ) : (
            <p role="alert">
              {t('audit.verify.tampered', {
                n: data.verification.brokenAtSequence ?? '?',
              })}
            </p>
          )}

          <h2>{t('audit.pack.recording')}</h2>
          {data.recording.items.length === 0 ? (
            <p>{t('audit.pack.none')}</p>
          ) : (
            <ul>
              {data.recording.items.map((rec) => (
                <li key={rec.recordingId}>
                  {rec.status} — {t('audit.pack.contentHash')}:{' '}
                  <code>{rec.contentHash ?? t('audit.pack.none')}</code>
                </li>
              ))}
            </ul>
          )}

          <h2>{t('audit.pack.fileAccess')}</h2>
          <p>
            {data.fileAccess.length === 0
              ? t('audit.pack.seamPending')
              : String(data.fileAccess.length)}
          </p>

          <h2>{t('audit.pack.consent')}</h2>
          <p>
            {data.consent.length === 0
              ? t('audit.pack.seamPending')
              : String(data.consent.length)}
          </p>
        </section>
      ) : null}
    </main>
  );
}
