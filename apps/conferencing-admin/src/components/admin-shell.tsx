import { type OrgRole, roleHasPermission } from '@repo/conferencing-domain';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { useAuth } from '../hooks/use-auth';

export interface OrgContext {
  orgId: string;
  role: OrgRole;
}

/**
 * Resolves the admin org context from the in-memory session. UI gating only
 * (hide/disable controls) — authorization always happens server-side.
 */
export function useOrgContext(): OrgContext | null {
  const { session } = useAuth();
  if (session === null || session.membership === null) return null;
  return {
    orgId: session.membership.organizationId,
    role: session.membership.role,
  };
}

/** Top navigation for the org-administration surface. */
export function AdminNav() {
  const { t } = useTranslation();
  const org = useOrgContext();
  // UI gate only — the revenue surface is server-authoritative on billing:read.
  const canSeeRevenue = org !== null && roleHasPermission(org.role, 'billing:read');
  return (
    <nav aria-label={t('nav.label')}>
      <ul>
        <li>
          <Link to="/">{t('nav.dashboard')}</Link>
        </li>
        <li>
          <Link to="/members">{t('nav.members')}</Link>
        </li>
        <li>
          <Link to="/invitations">{t('nav.invitations')}</Link>
        </li>
        <li>
          <Link to="/meetings">{t('nav.meetings_admin')}</Link>
        </li>
        <li>
          <Link to="/recordings">{t('nav.recordings')}</Link>
        </li>
        <li>
          <Link to="/files">{t('nav.files')}</Link>
        </li>
        <li>
          <Link to="/templates">{t('nav.templates')}</Link>
        </li>
        <li>
          <Link to="/consent">{t('nav.consent')}</Link>
        </li>
        <li>
          <Link to="/delegations">{t('nav.delegations')}</Link>
        </li>
        <li>
          <Link to="/settings">{t('nav.settings')}</Link>
        </li>
        <li>
          <Link to="/settings/auto-admit">{t('nav.autoAdmit')}</Link>
        </li>
        <li>
          <Link to="/settings/meeting-defaults">{t('nav.meetingDefaults')}</Link>
        </li>
        <li>
          <Link to="/settings/retention">{t('nav.retention')}</Link>
        </li>
        <li>
          <Link to="/settings/legal-holds">{t('nav.legalHolds')}</Link>
        </li>
        <li>
          <Link to="/compliance">{t('nav.compliance')}</Link>
        </li>
        <li>
          <Link to="/diagnostics">{t('nav.diagnostics')}</Link>
        </li>
        <li>
          <Link to="/audit">{t('nav.audit')}</Link>
        </li>
        <li>
          <Link to="/audit/timeline">{t('nav.auditTimeline')}</Link>
        </li>
        <li>
          <Link to="/audit/evidence-pack">{t('nav.auditPack')}</Link>
        </li>
        <li>
          <Link to="/billing">{t('nav.billing')}</Link>
        </li>
        <li>
          <Link to="/branding">{t('nav.branding')}</Link>
        </li>
        <li>
          <Link to="/notifications/templates">{t('nav.notificationTemplates')}</Link>
        </li>
        <li>
          <Link to="/notifications/lead-times">{t('nav.notificationLeadTimes')}</Link>
        </li>
        <li>
          <Link to="/notifications/log">{t('nav.notificationLog')}</Link>
        </li>
        <li>
          <Link to="/analytics/usage">{t('nav.analyticsUsage')}</Link>
        </li>
        <li>
          <Link to="/analytics/practitioner">{t('nav.analyticsPractitioner')}</Link>
        </li>
        {canSeeRevenue ? (
          <li>
            <Link to="/analytics/revenue">{t('nav.analyticsRevenue')}</Link>
          </li>
        ) : null}
        <li>
          <Link to="/analytics/vertical">{t('nav.analyticsVertical')}</Link>
        </li>
        <li>
          <Link to="/analytics/compliance-summary">{t('nav.analyticsCompliance')}</Link>
        </li>
      </ul>
      <h2>{t('nav.integrations')}</h2>
      <ul aria-label={t('nav.integrations')}>
        <li>
          <Link to="/integrations/credentials">{t('nav.credentials')}</Link>
        </li>
        <li>
          <Link to="/integrations/webhooks">{t('nav.webhooks')}</Link>
        </li>
        <li>
          <Link to="/integrations/calendar">{t('nav.calendar')}</Link>
        </li>
      </ul>
    </nav>
  );
}

/** Shown when a page is opened without a session or active membership. */
export function SignInGate() {
  const { t } = useTranslation();
  const { session } = useAuth();
  return (
    <main>
      <h1>{t('app.title')}</h1>
      {session === null ? (
        <>
          <p role="alert">{t('common.signinRequired')}</p>
          <Link to="/auth/signin">{t('nav.signin')}</Link>
        </>
      ) : (
        <p role="alert">{t('common.noMembership')}</p>
      )}
    </main>
  );
}
