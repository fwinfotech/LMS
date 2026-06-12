import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { roleHasPermission } from '@repo/shared';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import {
  useConsentPolicies,
  useRetireConsentPolicy,
  type ConsentPolicySummaryDto,
} from '../../hooks/use-consent-policies';

/**
 * T039 — the admin consent-policy catalog (US2). Lists the org's policies with
 * their latest + currently-effective version columns over the generated
 * `@repo/api-client`. Author/retire actions show only to a `consent:manage` holder
 * (Owner/Admin); an Auditor (`consent:read`, non-mutating) sees a READ-ONLY catalog
 * with a "view acceptances" link but no author/version/retire controls. Status uses
 * a NON-COLOR text label (WCAG 2.2 AA) and the list is keyboard-navigable. Tenant
 * isolation + the permission are server-enforced (a foreign org → 404; a member
 * lacking the permission → 403). All strings via i18n keys (en + hi).
 */
export function ConsentPoliciesPage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const catalog = useConsentPolicies(org?.orgId ?? null);
  const retire = useRetireConsentPolicy(org?.orgId ?? null);

  if (org === null) return <SignInGate />;

  const canManage = roleHasPermission(org.role, 'consent:manage');

  if (catalog.isError) {
    return (
      <main>
        <AdminNav />
        <h1>{t('consent.title')}</h1>
        <ApiErrorAlert error={catalog.error} />
      </main>
    );
  }

  const items: ConsentPolicySummaryDto[] = catalog.data ?? [];

  return (
    <main>
      <AdminNav />
      <h1>{t('consent.title')}</h1>
      <p>{t('consent.intro')}</p>

      {canManage ? (
        <p>
          <Link to="/consent/new" data-testid="consent-new">
            {t('consent.new')}
          </Link>
        </p>
      ) : (
        <p role="note">{t('consent.readOnlyNote')}</p>
      )}

      {catalog.isLoading ? (
        <p>{t('consent.loading')}</p>
      ) : items.length === 0 ? (
        <p>{t('consent.empty')}</p>
      ) : (
        <table data-testid="consent-policies-table">
          <thead>
            <tr>
              <th>{t('consent.columns.name')}</th>
              <th>{t('consent.columns.vertical')}</th>
              <th>{t('consent.columns.audience')}</th>
              <th>{t('consent.columns.status')}</th>
              <th>{t('consent.columns.latestVersion')}</th>
              <th>{t('consent.columns.effectiveVersion')}</th>
              <th>{t('consent.columns.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((policy) => (
              <tr key={policy.id} data-testid={`consent-row-${policy.id}`}>
                <td>{policy.name}</td>
                <td>{t(`consent.vertical.${policy.vertical}`)}</td>
                <td>
                  {policy.audienceRole === null
                    ? t('consent.audience.all')
                    : t(`consent.audience.${policy.audienceRole}`)}
                </td>
                <td data-testid={`consent-status-${policy.id}`}>
                  {t(`consent.status.${policy.status}`)}
                </td>
                <td>{policy.latestVersion ?? t('consent.none')}</td>
                <td data-testid={`consent-effective-${policy.id}`}>
                  {policy.currentlyEffectiveVersion ?? t('consent.none')}
                </td>
                <td>
                  <Link
                    to={`/consent/${policy.id}/acceptances`}
                    data-testid={`consent-acceptances-${policy.id}`}
                  >
                    {t('consent.actions.acceptances')}
                  </Link>
                  {canManage && (
                    <span data-testid={`consent-actions-${policy.id}`}>
                      {' '}
                      <Link
                        to={`/consent/${policy.id}`}
                        data-testid={`consent-edit-${policy.id}`}
                      >
                        {t('consent.actions.edit')}
                      </Link>
                      {policy.status === 'ACTIVE' && (
                        <>
                          {' '}
                          <button
                            type="button"
                            onClick={() => retire.mutate(policy.id)}
                            disabled={retire.isPending}
                            data-testid={`consent-retire-${policy.id}`}
                          >
                            {t('consent.actions.retire')}
                          </button>
                        </>
                      )}
                    </span>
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
