import { SidebarNavItem } from '@repo/ui-web';
import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';

import { useAuth } from '../lib/auth';
import {
  AwardIcon,
  BookIcon,
  ClipboardCheckIcon,
  CompassIcon,
  HelpCircleIcon,
  HomeIcon,
  LifeBuoyIcon,
} from './icons';

const STAFF_ROLES = new Set(['instructor', 'org_admin', 'org_owner', 'super_admin']);

interface NavEntry {
  to: string;
  end?: boolean;
  label: string;
  icon: ReactNode;
}

const reset = { textDecoration: 'none', color: 'inherit', display: 'block' } as const;

/** Role-aware sidebar navigation (034). Learners get learning surfaces; staff also get Teach. */
export const Nav = (): ReactNode => {
  const { session } = useAuth();
  if (session === null) return null;
  const isStaff = STAFF_ROLES.has(session.role);

  const entries: NavEntry[] = [
    { to: '/', end: true, label: 'Dashboard', icon: <HomeIcon /> },
    { to: '/catalog', label: 'Catalog', icon: <CompassIcon /> },
    { to: '/programs', label: 'Programs', icon: <BookIcon /> },
    { to: '/certificates', label: 'Certificates', icon: <AwardIcon /> },
    { to: '/help', label: 'Help', icon: <HelpCircleIcon /> },
    { to: '/support', label: 'Support', icon: <LifeBuoyIcon /> },
    ...(isStaff ? [{ to: '/teach', label: 'Teach', icon: <ClipboardCheckIcon /> }] : []),
  ];

  return (
    <nav aria-label="Primary" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {entries.map((e) => (
        <NavLink key={e.to + e.label} to={e.to} end={e.end ?? false} style={reset}>
          {({ isActive }) => <SidebarNavItem icon={e.icon} label={e.label} active={isActive} />}
        </NavLink>
      ))}
    </nav>
  );
};
