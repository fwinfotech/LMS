import { Button, Card, useTheme } from '@repo/ui-web';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Outlet } from 'react-router-dom';

export const AppShell = (): ReactNode => {
  const { theme, toggle } = useTheme();
  const { t } = useTranslation();
  return (
    <div style={{ minHeight: '100vh', padding: 24 }}>
      <header style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 24 }}>
        <strong
          style={{ fontFamily: 'var(--font-display)', fontSize: 19, letterSpacing: '-.02em' }}
        >
          {t('appName')}
        </strong>
        <span style={{ flex: 1 }} />
        <Button variant="secondary" onClick={toggle}>
          {theme === 'light' ? 'Dark' : 'Light'}
        </Button>
      </header>
      <Outlet />
    </div>
  );
};

export const Home = (): ReactNode => {
  const { t } = useTranslation();
  return (
    <Card>
      <h1 style={{ marginTop: 0, fontFamily: 'var(--font-display)' }}>{t('welcome')}</h1>
      <p style={{ color: 'var(--muted)' }}>
        Frontend foundation ready — design system, routing, server-state, auth transport, and i18n
        are wired. Feature screens (007+) mount here.
      </p>
    </Card>
  );
};
