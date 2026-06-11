import { useTranslation } from 'react-i18next';
import { useHealth } from '../hooks/use-health';
import { AdminNav } from '../components/admin-shell';

export function DashboardPage() {
  const { t } = useTranslation();
  const health = useHealth();

  return (
    <main>
      <AdminNav />
      <h1>{t('app.title')}</h1>
      <p>{t('app.tagline')}</p>
      <section aria-label={t('health.label')}>
        {health.isPending ? <span>{t('health.checking')}</span> : null}
        {health.isError ? <span role="alert">{t('health.down')}</span> : null}
        {health.isSuccess ? (
          <span>{t('health.up', { time: health.data.time })}</span>
        ) : null}
      </section>
    </main>
  );
}
