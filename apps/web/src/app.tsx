import { Button, Card, useTheme } from '@repo/ui-web';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Outlet } from 'react-router-dom';

import { Nav } from './components/nav';
import { useAuth } from './lib/auth';

export const AppShell = (): ReactNode => {
  const { theme, toggle } = useTheme();
  const { t, i18n } = useTranslation();
  const { session, logout } = useAuth();
  const isHindi = i18n.language.startsWith('hi');
  return (
    <div style={{ minHeight: '100vh', padding: 24 }}>
      <header style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 24 }}>
        <strong
          style={{ fontFamily: 'var(--font-display)', fontSize: 19, letterSpacing: '-.02em' }}
        >
          {t('appName')}
        </strong>
        <Nav />
        <span style={{ flex: 1 }} />
        <Button
          variant="ghost"
          aria-label={t('language')}
          onClick={() => void i18n.changeLanguage(isHindi ? 'en' : 'hi')}
        >
          {isHindi ? 'EN' : 'हिन्दी'}
        </Button>
        <Button variant="secondary" onClick={toggle}>
          {theme === 'light' ? 'Dark' : 'Light'}
        </Button>
        {session !== null && (
          <Button variant="ghost" onClick={logout}>
            Sign out
          </Button>
        )}
      </header>
      <Outlet />
    </div>
  );
};

/** Staff-only placeholder surface — the full course-builder UX is its own slice. */
export const Teach = (): ReactNode => {
  const { t } = useTranslation();
  return (
    <Card>
      <h1 style={{ marginTop: 0, fontFamily: 'var(--font-display)' }}>{t('appName')} · Teach</h1>
      <p style={{ color: 'var(--muted)' }}>
        Course authoring and the grading queue surface here for instructors and admins.
      </p>
    </Card>
  );
};
