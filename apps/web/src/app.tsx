import { AppLayout, Brand, Card, IconButton, Sidebar, UserChip, useTheme } from '@repo/ui-web';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Outlet } from 'react-router-dom';

import { LogOutIcon, MoonIcon, SunIcon } from './components/icons';
import { Nav } from './components/nav';
import { useAuth } from './lib/auth';

const ROLE_LABELS: Record<string, string> = {
  learner: 'Learner',
  instructor: 'Instructor',
  org_admin: 'Org admin',
  org_owner: 'Org owner',
  super_admin: 'Super admin',
};

const initialsOf = (email: string, fallback: string): string => {
  const handle = email.split('@')[0] ?? '';
  const parts = handle.split(/[.\-_]/).filter(Boolean);
  const src = parts.length >= 2 ? parts[0]![0]! + parts[1]![0]! : handle.slice(0, 2);
  return (src || fallback).toUpperCase();
};

/** Authenticated shell: sidebar (brand · nav · user) + scrollable content (034). */
export const AppShell = (): ReactNode => {
  const { theme, toggle } = useTheme();
  const { t, i18n } = useTranslation();
  const { session, logout } = useAuth();
  const isHindi = i18n.language.startsWith('hi');

  // The login screen renders without the shell chrome.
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
        initials={initialsOf(session.email, role.slice(0, 2))}
        name={session.email.length > 0 ? session.email : role}
        sub={role}
      />
      <div style={{ display: 'flex', gap: 6 }}>
        <IconButton
          aria-label={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
          onClick={toggle}
          style={{ flex: 1 }}
        >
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
        <Sidebar brand={<Brand />} header="Learn" footer={footer}>
          <Nav />
        </Sidebar>
      }
    >
      <Outlet />
    </AppLayout>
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
