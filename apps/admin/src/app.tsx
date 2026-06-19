import { AppLayout, Brand, IconButton, Sidebar, UserChip, useTheme } from '@repo/ui-web';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Outlet } from 'react-router-dom';

import { LogOutIcon, MoonIcon, SunIcon } from './components/icons';
import { Nav } from './components/nav';
import { useAuth } from './lib/auth';

const ROLE_LABELS: Record<string, string> = {
  org_admin: 'Org admin',
  org_owner: 'Org owner',
  super_admin: 'Super admin',
  instructor: 'Instructor',
  learner: 'Learner',
};

/** Admin console shell (037): sidebar (brand · nav · user) + scrollable content. */
export const AppShell = (): ReactNode => {
  const { theme, toggle } = useTheme();
  const { t, i18n } = useTranslation();
  const { session, logout } = useAuth();
  const isHindi = i18n.language.startsWith('hi');

  if (session === null) {
    return (
      <div style={{ minHeight: '100vh', background: 'var(--bg)', color: 'var(--text)' }}>
        <Outlet />
      </div>
    );
  }

  const role = ROLE_LABELS[session.role] ?? session.role;
  const footer = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <UserChip
        initials={role.slice(0, 2).toUpperCase()}
        name={role}
        sub="Admin console"
        color="var(--accent)"
      />
      <div style={{ display: 'flex', gap: 6 }}>
        <IconButton aria-label="Toggle theme" onClick={toggle} style={{ flex: 1 }}>
          {theme === 'light' ? <MoonIcon /> : <SunIcon />}
        </IconButton>
        <IconButton
          aria-label={t('language')}
          onClick={() => void i18n.changeLanguage(isHindi ? 'en' : 'hi')}
          style={{ flex: 1, fontSize: 12, fontWeight: 700, color: 'var(--muted)' }}
        >
          {isHindi ? 'EN' : 'हि'}
        </IconButton>
        <IconButton aria-label="Sign out" onClick={logout} style={{ flex: 1 }}>
          <LogOutIcon />
        </IconButton>
      </div>
    </div>
  );

  return (
    <AppLayout
      sidebar={
        <Sidebar brand={<Brand />} header="Administer" footer={footer}>
          <Nav />
        </Sidebar>
      }
    >
      <Outlet />
    </AppLayout>
  );
};
