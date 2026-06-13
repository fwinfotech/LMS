import { useTranslation } from 'react-i18next';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';

/**
 * T058 — the billing seam stub (feature 014, FR-027/SC-010). Structurally present so the
 * console is complete and not misleading; the billing logic is populated when feature 015
 * lands. No billing logic here. WCAG 2.2 AA.
 */
export function BillingPage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  if (org === null) return <SignInGate />;
  return (
    <main>
      <AdminNav />
      <h1>{t('billing.title')}</h1>
      <p data-testid="billing-placeholder">{t('billing.placeholder')}</p>
    </main>
  );
}
