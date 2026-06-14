import type { CSSProperties, ReactNode } from 'react';
import { NavLink } from 'react-router-dom';

import { useAuth } from '../lib/auth';

const links = [
  { to: '/', label: 'Overview', end: true },
  { to: '/organizations', label: 'Organizations', end: false },
  { to: '/reports', label: 'Reports', end: false },
  { to: '/audit', label: 'Audit', end: false },
  { to: '/integrations', label: 'Integrations', end: false },
  { to: '/retention', label: 'Retention', end: false },
];

const linkStyle = ({ isActive }: { isActive: boolean }): CSSProperties => ({
  padding: '6px 10px',
  borderRadius: 8,
  textDecoration: 'none',
  color: isActive ? 'var(--fg)' : 'var(--muted)',
  background: isActive ? 'var(--surface-2, rgba(127,127,127,.12))' : 'transparent',
  fontWeight: isActive ? 600 : 500,
});

/** Admin console navigation (031). */
export const Nav = (): ReactNode => {
  const { session } = useAuth();
  if (session === null) return null;
  return (
    <nav aria-label="Primary" style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
      {links.map((l) => (
        <NavLink key={l.to} to={l.to} end={l.end} style={linkStyle}>
          {l.label}
        </NavLink>
      ))}
    </nav>
  );
};
