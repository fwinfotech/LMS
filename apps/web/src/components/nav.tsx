import { SidebarNavItem, VisuallyHidden } from '@repo/ui-web';
import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';

import { useUnreadCount } from '../lib/api-hooks';
import { useAuth } from '../lib/auth';
import {
  AwardIcon,
  BellIcon,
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

/** A single sidebar nav row (a NavLink wrapping a SidebarNavItem). */
const NavRow = ({ to, label, icon, end }: NavEntry): ReactNode => (
  <NavLink to={to} end={end ?? false} style={reset}>
    {({ isActive }) => <SidebarNavItem icon={icon} label={label} active={isActive} />}
  </NavLink>
);

/**
 * Notifications nav row with the live unread count (021). The numeric badge is mirrored by a
 * visually-hidden "N unread notifications" label so the count is not conveyed by colour/number alone
 * (WCAG). Capped at 99+ for display.
 */
const NotificationsNavItem = (): ReactNode => {
  const { data } = useUnreadCount();
  const count = data?.count ?? 0;
  const badge = count > 0 ? (count > 99 ? '99+' : count) : undefined;
  return (
    <NavLink to="/notifications" style={reset}>
      {({ isActive }) => (
        <SidebarNavItem
          icon={<BellIcon />}
          label="Notifications"
          active={isActive}
          {...(badge !== undefined ? { badge } : {})}
        />
      )}
    </NavLink>
  );
};

/** Role-aware sidebar navigation (034). Learners get learning surfaces; staff also get Teach. */
export const Nav = (): ReactNode => {
  const { session } = useAuth();
  const { data } = useUnreadCount();
  if (session === null) return null;
  const isStaff = STAFF_ROLES.has(session.role);
  const unread = data?.count ?? 0;

  const learn: NavEntry[] = [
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
      {learn.map((e) => (
        <NavRow key={e.to + e.label} {...e} />
      ))}
      <NotificationsNavItem />
      <VisuallyHidden>
        {unread > 0 ? `${unread} unread notifications` : 'No unread notifications'}
      </VisuallyHidden>
    </nav>
  );
};
