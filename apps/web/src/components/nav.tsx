import { SidebarNavItem, VisuallyHidden } from '@repo/ui-web';
import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';

import { useProductAccess, useUnreadCount } from '../lib/api-hooks';
import { useAuth } from '../lib/auth';
import {
  AwardIcon,
  BellIcon,
  BoardIcon,
  BookIcon,
  ClipboardCheckIcon,
  CompassIcon,
  HelpCircleIcon,
  HomeIcon,
  LifeBuoyIcon,
  VideoIcon,
} from './icons';

const STAFF_ROLES = new Set(['instructor', 'org_admin', 'org_owner', 'super_admin']);

/**
 * Whether a product pillar is enabled in this build. Integration workstream D: Meetings (VideoMeet) and
 * Workspace (NovaFlow) are gated behind Vite feature flags until their UIs are fully folded into the shell.
 * Real PER-ORG entitlement gating replaces these flags once the unified token (075) carries product scopes.
 */
const featureOn = (v: unknown): boolean => v === 'true' || v === '1';

interface NavEntry {
  to: string;
  end?: boolean;
  label: string;
  icon: ReactNode;
}

const reset = { textDecoration: 'none', color: 'inherit', display: 'block' } as const;

/** A labelled product pillar in the sidebar (Meetings / Workspace). */
const Pillar = ({ label, children }: { label: string; children: ReactNode }): ReactNode => (
  <div role="group" aria-label={label} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
    <div
      style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.4, opacity: 0.6, padding: '12px 8px 2px' }}
    >
      {label}
    </div>
    {children}
  </div>
);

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

  // A pillar shows when the user is LINKED to that product (the real entitlement signal, 082) OR the build
  // flag forces it on (a dev/preview override). Real per-org entitlement folds into /identity/access at 075.
  const { data: access } = useProductAccess();
  const meetingsOn = access?.conferencing === true || featureOn(import.meta.env.VITE_FEATURE_MEETINGS);
  const workspaceOn = access?.workspace === true || featureOn(import.meta.env.VITE_FEATURE_WORKSPACE);

  return (
    <nav aria-label="Primary" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {learn.map((e) => (
        <NavRow key={e.to + e.label} {...e} />
      ))}
      <NotificationsNavItem />
      <VisuallyHidden>
        {unread > 0 ? `${unread} unread notifications` : 'No unread notifications'}
      </VisuallyHidden>

      {meetingsOn && (
        <Pillar label="Meetings">
          <NavRow to="/meetings" label="Meetings" icon={<VideoIcon />} />
        </Pillar>
      )}
      {workspaceOn && (
        <Pillar label="Workspace">
          <NavRow to="/workspace" label="Workspace" icon={<BoardIcon />} />
        </Pillar>
      )}
    </nav>
  );
};
