import { SidebarNavItem } from '@repo/ui-web';
import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';

import { useAuth } from '../lib/auth';
import { BuildingIcon, ChartIcon, ClockIcon, HomeIcon, PlugIcon, ShieldIcon } from './icons';

const links = [
  { to: '/', label: 'Overview', end: true, icon: <HomeIcon /> },
  { to: '/organizations', label: 'Organizations', end: false, icon: <BuildingIcon /> },
  { to: '/reports', label: 'Reports', end: false, icon: <ChartIcon /> },
  { to: '/audit', label: 'Audit', end: false, icon: <ShieldIcon /> },
  { to: '/integrations', label: 'Integrations', end: false, icon: <PlugIcon /> },
  { to: '/retention', label: 'Retention', end: false, icon: <ClockIcon /> },
];

const reset = { textDecoration: 'none', color: 'inherit', display: 'block' } as const;

/** Admin console sidebar navigation (037). */
export const Nav = (): ReactNode => {
  const { session } = useAuth();
  if (session === null) return null;
  return (
    <nav aria-label="Primary" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {links.map((l) => (
        <NavLink key={l.to} to={l.to} end={l.end} style={reset}>
          {({ isActive }) => <SidebarNavItem icon={l.icon} label={l.label} active={isActive} />}
        </NavLink>
      ))}
    </nav>
  );
};
