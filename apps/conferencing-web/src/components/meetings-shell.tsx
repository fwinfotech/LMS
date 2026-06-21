import type { OrgRole } from '@repo/conferencing-domain';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { useAuth } from '../hooks/use-auth';

export interface OrgContext {
  orgId: string;
  role: OrgRole;
}

/**
 * Resolves the practitioner's org context from the in-memory session. UI
 * gating only (hide/disable controls) — authorization is always server-side.
 */
export function useOrgContext(): OrgContext | null {
  const { session } = useAuth();
  if (session === null || session.membership === null) return null;
  return {
    orgId: session.membership.organizationId,
    role: session.membership.role,
  };
}

/** Navigation across the practitioner scheduler pages. */
export function MeetingsNav() {
  const { t } = useTranslation();
  return (
    <nav aria-label={t('meetings.navLabel')}>
      <ul>
        <li>
          <Link to="/meetings">{t('meetings.nav.list')}</Link>
        </li>
        <li>
          <Link to="/meetings/create">{t('meetings.nav.create')}</Link>
        </li>
      </ul>
    </nav>
  );
}

/** Shown when a scheduler page is opened without a session/active membership. */
export function MeetingsSignInGate() {
  const { t } = useTranslation();
  const { session } = useAuth();
  return (
    <main>
      <h1>{t('meetings.title')}</h1>
      {session === null ? (
        <>
          <p role="alert">{t('meetings.signinFirst')}</p>
          <Link to="/auth/signin">{t('auth.signin.title')}</Link>
        </>
      ) : (
        <p role="alert">{t('meetings.noMembership')}</p>
      )}
    </main>
  );
}
