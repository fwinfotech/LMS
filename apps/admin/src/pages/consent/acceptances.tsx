import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import {
  useConsentAcceptances,
  useConsentPolicyDetail,
  useExportConsentAcceptances,
  type ConsentAcceptanceItemDto,
} from '../../hooks/use-consent-policies';

/**
 * T047 — the auditor acceptances view (US3, SC-006). A read-only table of the
 * immutable consent records for a policy: subject, the EXACT version (v1 vs v2 are
 * distinguishable), the decision badge (non-color text label), the recorded-by
 * actor, and the timestamp — newest-first. An export button downloads the JSON
 * evidence. There are NO mutation affordances (the Auditor read-only invariant);
 * `consent:read` is server-enforced + tenant-scoped (a foreign id → 404). All
 * strings via i18n keys (en + hi).
 */

/** A self-describing subject/actor label (kind + opaque id; never PII beyond the id). */
function partyLabel(
  party: ConsentAcceptanceItemDto['subject'],
  t: (key: string) => string,
): string {
  const kind = t(`consent.acceptances.party.${party.type}`);
  const id = party.accountId ?? party.guestId ?? '';
  return id === '' ? kind : `${kind} · ${id}`;
}

export function ConsentAcceptancesPage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const { id } = useParams<'id'>();
  const policyId = id ?? null;

  const detail = useConsentPolicyDetail(org?.orgId ?? null, policyId, {
    enabled: org !== null && policyId !== null,
  });
  const acceptances = useConsentAcceptances(org?.orgId ?? null, policyId, {}, {
    enabled: org !== null && policyId !== null,
  });
  const exportRows = useExportConsentAcceptances(org?.orgId ?? null);
  const [exported, setExported] = useState<number | null>(null);

  if (org === null) return <SignInGate />;

  const onExport = (): void => {
    if (policyId === null) return;
    exportRows.mutate(policyId, {
      onSuccess: (data) => setExported(data.items.length),
    });
  };

  const items: ConsentAcceptanceItemDto[] = acceptances.data?.items ?? [];

  return (
    <main>
      <AdminNav />
      <h1>{t('consent.acceptances.title')}</h1>
      {detail.data !== undefined && (
        <p data-testid="consent-acceptances-policy">{detail.data.name}</p>
      )}
      <p>{t('consent.acceptances.intro')}</p>

      <button
        type="button"
        onClick={onExport}
        disabled={exportRows.isPending}
        data-testid="consent-acceptances-export"
      >
        {exportRows.isPending
          ? t('consent.acceptances.exporting')
          : t('consent.acceptances.export')}
      </button>
      {exported !== null && (
        <span role="status" data-testid="consent-acceptances-exported">
          {exported}
        </span>
      )}

      {acceptances.isError ? (
        <ApiErrorAlert error={acceptances.error} />
      ) : acceptances.isLoading ? (
        <p>{t('consent.acceptances.loading')}</p>
      ) : items.length === 0 ? (
        <p>{t('consent.acceptances.empty')}</p>
      ) : (
        <table data-testid="consent-acceptances-table">
          <thead>
            <tr>
              <th>{t('consent.acceptances.columns.subject')}</th>
              <th>{t('consent.acceptances.columns.version')}</th>
              <th>{t('consent.acceptances.columns.decision')}</th>
              <th>{t('consent.acceptances.columns.actor')}</th>
              <th>{t('consent.acceptances.columns.timestamp')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((row) => {
              const actorDiffers =
                row.actor.accountId !== row.subject.accountId ||
                row.actor.guestId !== row.subject.guestId;
              return (
                <tr key={row.recordId} data-testid={`consent-acceptance-${row.recordId}`}>
                  <td>{partyLabel(row.subject, t)}</td>
                  <td data-testid={`consent-acceptance-version-${row.recordId}`}>
                    {row.version}
                  </td>
                  <td data-testid={`consent-acceptance-decision-${row.recordId}`}>
                    {t(`consent.acceptances.decision.${row.decision}`)}
                  </td>
                  <td>
                    {partyLabel(row.actor, t)}
                    {actorDiffers && row.onBehalfBasis !== null
                      ? ` (${t('consent.acceptances.onBehalf')})`
                      : ''}
                  </td>
                  <td>{row.createdAt}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </main>
  );
}
