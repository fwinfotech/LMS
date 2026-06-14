import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';

import { useAuth } from '../lib/auth';

const STAFF_ROLES = new Set(['instructor', 'org_admin', 'org_owner', 'super_admin']);

const linkStyle = ({ isActive }: { isActive: boolean }): React.CSSProperties => ({
  padding: '6px 10px',
  borderRadius: 8,
  textDecoration: 'none',
  color: isActive ? 'var(--fg)' : 'var(--muted)',
  background: isActive ? 'var(--surface-2, rgba(127,127,127,.12))' : 'transparent',
  fontWeight: isActive ? 600 : 500,
});

/** Role-aware primary navigation (030). Learners get learning surfaces; staff also get Teach. */
export const Nav = (): ReactNode => {
  const { session } = useAuth();
  if (session === null) return null;
  const isStaff = STAFF_ROLES.has(session.role);
  return (
    <nav aria-label="Primary" style={{ display: 'flex', gap: 4 }}>
      <NavLink to="/" end style={linkStyle}>
        Dashboard
      </NavLink>
      <NavLink to="/catalog" style={linkStyle}>
        Catalog
      </NavLink>
      {isStaff && (
        <NavLink to="/teach" style={linkStyle}>
          Teach
        </NavLink>
      )}
    </nav>
  );
};
