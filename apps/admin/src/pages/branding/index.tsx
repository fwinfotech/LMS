import { useTranslation } from 'react-i18next';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';

/**
 * T058 — the branding seam stub (feature 014, FR-027/SC-010). Structurally present so the
 * console is complete and not misleading; the branding logic is populated when feature 017
 * lands. No branding logic here. WCAG 2.2 AA.
 */
export function BrandingPage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  if (org === null) return <SignInGate />;
  return (
    <main>
      <AdminNav />
      <h1>{t('branding.title')}</h1>
      <p data-testid="branding-placeholder">{t('branding.placeholder')}</p>
    </main>
  );
}
