import type { LocaleId } from '@repo/novaflow-i18n';
import { SUPPORTED_LOCALES } from '@repo/novaflow-i18n';
import { useState } from 'react';
import { useIntl } from 'react-intl';
import { Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom';

import { useOnlineDetection } from '../hooks/use-sync';
import { useLocale } from '../i18n/use-locale';
import { useRuntime, useSession } from '../lib/runtime-context';
import { OnboardingHost } from '../onboarding/onboarding-flow';
import { performLogout } from '../store/session';
import { theme } from '../theme';
import { type ThemeMode, useTheme } from '../theme/use-theme';
import { IconButton, SkipLink, t } from '../ui';
import { ActivityFeed } from './activity-feed';
import { ApiKeysView } from './api-keys-view';
import { AuditViewer } from './audit-viewer';
import { BillingPage } from './billing-page';
import { BoardView } from './board-view';
import { CalendarView } from './calendar-view';
import { CommandPalette } from './command-palette';
import { ConflictInbox } from './conflict-card';
import { ConnectorsPage } from './connectors-page';
import { DashboardCanvas } from './dashboard-canvas';
import { DocEditor } from './doc-editor';
import { EntitlementsUsagePage } from './entitlements-usage-page';
import { ErrorBoundary } from './error-boundary';
import { InboxView } from './inbox-view';
import { MarketplacePage } from './marketplace-page';
import { MembersView } from './members-view';
import { MentionsInbox } from './mentions-inbox';
import { MyDayPage } from './my-day-page';
import { NodeInspector } from './node-inspector';
import { NotificationPreferences } from './notification-preferences';
import { QueryConsole } from './query-console';
import { ScheduleView } from './schedule-view';
import { SearchBox } from './search-box';
import { SyncIndicator } from './sync-indicator';
import { TableView } from './table-view';
import { TimeTravel } from './time-travel';
import { TimelineView } from './timeline-view';
import { TrustPage } from './trust-page';
import { type Renderer, ViewShell } from './view-shell';
import { WebhooksPage } from './webhooks-page';
import { WorkspaceSwitcher } from './workspace-switcher';

/**
 * One filterable view page (045). ViewShell owns collection + filter + active-renderer state and the
 * saved-views panel; the layout rendered is the one named by the active RenderClause (a saved view can
 * override the route's default renderer; an unknown renderer falls back to table — FR-017).
 */
function ViewPage({ initialRenderer }: { initialRenderer: Renderer }) {
  return (
    <ViewShell initialRenderer={initialRenderer}>
      {({ collection, filters, rawQuery, renderer }) => {
        const common = { collection, filters, rawQuery };
        switch (renderer) {
          case 'kanban':
            return <BoardView {...common} />;
          case 'timeline':
            return <TimelineView {...common} />;
          case 'calendar':
            return <CalendarView {...common} />;
          case 'table':
          default:
            return <TableView {...common} />;
        }
      }}
    </ViewShell>
  );
}

const NAV: Array<[path: string, msgId: string]> = [
  ['/myday', 'nav.myDay'],
  ['/board', 'nav.board'],
  ['/table', 'nav.table'],
  ['/timeline', 'nav.timeline'],
  ['/calendar', 'nav.calendar'],
  ['/insights', 'nav.insights'],
  ['/schedule', 'nav.schedule'],
  ['/inspect', 'nav.query'],
  ['/query', 'nav.query'],
  ['/docs', 'nav.query'],
  ['/history', 'nav.query'],
  ['/activity', 'nav.query'],
  ['/mentions', 'nav.query'],
  ['/inbox', 'nav.query'],
  ['/notification-preferences', 'nav.query'],
  ['/conflicts', 'nav.conflicts'],
  ['/members', 'nav.members'],
  ['/api-keys', 'nav.members'],
];

// 042: Audit + Trust are shown ONLY to roles with audit-read authority (org_admin+). This is a
// browser-safe mirror of the server's `audit:read` gate (Constitution X — no pg in the bundle); the
// server is the sole authority, this only drives the nav affordance (FR-022). Activity is for all
// members so it lives in the base NAV above.
const ADMIN_NAV: Array<[path: string, msgId: string]> = [
  ['/audit', 'nav.query'],
  ['/trust', 'nav.query'],
  // 060 monetization & ecosystem (admin/owner affordances; the server is the sole authority).
  ['/billing', 'nav.query'],
  ['/plan', 'nav.query'],
  ['/webhooks', 'nav.query'],
  ['/connectors', 'nav.query'],
  ['/marketplace', 'nav.query'],
];
const AUDIT_ROLES = new Set(['org_admin', 'org_owner', 'super_admin']);

// Static labels for low-traffic routes without a dedicated catalog key.
const RAW_LABEL: Record<string, string> = {
  '/inspect': 'Inspect',
  '/docs': 'Docs',
  '/history': 'History',
  '/activity': 'Activity',
  '/mentions': 'Mentions',
  '/inbox': 'Inbox',
  '/notification-preferences': 'Notifications',
  '/audit': 'Audit',
  '/trust': 'Trust',
  '/api-keys': 'API Keys',
  '/schedule': 'Schedule',
  '/billing': 'Billing',
  '/plan': 'Plan & Usage',
  '/webhooks': 'Webhooks',
  '/connectors': 'Connectors',
  '/marketplace': 'Marketplace',
};

const selectStyle: React.CSSProperties = {
  background: t.surface,
  color: t.text,
  border: `1px solid ${t.border}`,
  borderRadius: t.radiusSm,
  padding: `${t.space1} ${t.space2}`,
  fontSize: t.fontXs,
};

const srOnly: React.CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
};

export function AppShell() {
  const runtime = useRuntime();
  const role = useSession((s) => s.auth?.role ?? '');
  const navigate = useNavigate();
  const intl = useIntl();
  const { mode, setMode } = useTheme();
  const { locale, setLocale } = useLocale();
  const [navOpen, setNavOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  const signOut = () => void performLogout(runtime.client, runtime.sessionStore);
  const openNode = (id: string) => {
    navigate(`/inspect?id=${encodeURIComponent(id)}`);
    window.dispatchEvent(new Event('novaflow:navigate'));
  };
  useOnlineDetection();

  const navItem = ([to, msgId]: [string, string]) => (
    <NavLink
      key={to}
      to={to}
      onClick={() => setNavOpen(false)}
      style={({ isActive }) => ({
        padding: `${t.space1} ${t.space2}`,
        borderRadius: t.radiusSm,
        fontSize: t.fontSm,
        textDecoration: 'none',
        color: isActive ? t.accentText : t.textMuted,
        background: isActive ? t.accent : 'transparent',
        whiteSpace: 'nowrap',
      })}
    >
      {RAW_LABEL[to] ?? intl.formatMessage({ id: msgId })}
    </NavLink>
  );

  return (
    <div style={{ minHeight: '100vh', background: t.bg, color: t.text, fontFamily: 'system-ui, sans-serif' }}>
      <SkipLink label={intl.formatMessage({ id: 'nav.skipToContent' })} />
      <CommandPalette onSelect={openNode} />
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: t.space4,
          flexWrap: 'wrap',
          padding: `${t.space2} ${t.space4}`,
          borderBottom: `1px solid ${theme.border}`,
          background: t.surface,
          position: 'relative',
          zIndex: t.zNav,
        }}
      >
        <strong style={{ fontSize: t.fontLg }}>{intl.formatMessage({ id: 'app.name' })}</strong>

        <IconButton
          label={intl.formatMessage({ id: 'nav.openMenu' })}
          aria-expanded={navOpen}
          onClick={() => setNavOpen((o) => !o)}
          className="nf-nav-toggle"
        >
          ☰
        </IconButton>

        <nav
          aria-label="Primary"
          className={navOpen ? 'nf-nav nf-nav--open' : 'nf-nav'}
          style={{ display: 'flex', flexWrap: 'wrap', gap: t.space1, minWidth: 0 }}
        >
          {NAV.map(navItem)}
          {AUDIT_ROLES.has(role) && ADMIN_NAV.map(navItem)}
        </nav>

        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: t.space3, flexWrap: 'wrap' }}>
          <SearchBox onSelect={openNode} />
          <SyncIndicator />
          <WorkspaceSwitcher />

          <select
            aria-label={intl.formatMessage({ id: 'theme.label' })}
            value={mode}
            onChange={(e) => setMode(e.target.value as ThemeMode)}
            style={selectStyle}
          >
            <option value="light">{intl.formatMessage({ id: 'theme.light' })}</option>
            <option value="dark">{intl.formatMessage({ id: 'theme.dark' })}</option>
            <option value="system">{intl.formatMessage({ id: 'theme.system' })}</option>
          </select>

          <select
            aria-label={intl.formatMessage({ id: 'locale.label' })}
            value={locale}
            onChange={(e) => setLocale(e.target.value as LocaleId)}
            style={selectStyle}
          >
            {SUPPORTED_LOCALES.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>

          <IconButton label={intl.formatMessage({ id: 'action.help' })} onClick={() => setHelpOpen(true)}>
            ?
          </IconButton>

          <span style={{ color: t.textMuted, fontSize: t.fontXs }}>{role}</span>
          <button
            type="button"
            onClick={signOut}
            style={{
              background: 'transparent',
              color: t.textMuted,
              border: `1px solid ${theme.border}`,
              borderRadius: t.radiusSm,
              padding: `${t.space1} ${t.space2}`,
              cursor: 'pointer',
              fontSize: t.fontXs,
            }}
          >
            <span style={srOnly}>{role} </span>Sign out
          </button>
        </div>
      </header>

      <OnboardingHost open={helpOpen} onOpenChange={setHelpOpen} />

      <main id="main">
        <ErrorBoundary>
          <Routes>
            <Route path="/" element={<Navigate to="/myday" replace />} />
            <Route path="/myday" element={<MyDayPage />} />
            <Route path="/board" element={<ViewPage initialRenderer="kanban" />} />
            <Route path="/table" element={<ViewPage initialRenderer="table" />} />
            <Route path="/timeline" element={<ViewPage initialRenderer="timeline" />} />
            <Route path="/calendar" element={<ViewPage initialRenderer="calendar" />} />
            <Route path="/insights" element={<DashboardCanvas />} />
            <Route path="/schedule" element={<ScheduleView />} />
            <Route path="/inspect" element={<NodeInspector />} />
            <Route path="/query" element={<QueryConsole />} />
            <Route path="/docs" element={<DocEditor />} />
            <Route path="/history" element={<TimeTravel />} />
            <Route path="/activity" element={<ActivityFeed />} />
            <Route path="/mentions" element={<MentionsInbox onOpen={openNode} />} />
            <Route path="/inbox" element={<InboxView onOpen={openNode} />} />
            <Route path="/notification-preferences" element={<NotificationPreferences />} />
            {AUDIT_ROLES.has(role) && <Route path="/audit" element={<AuditViewer />} />}
            {AUDIT_ROLES.has(role) && <Route path="/trust" element={<TrustPage />} />}
            <Route path="/conflicts" element={<ConflictInbox />} />
            <Route path="/members" element={<MembersView />} />
            <Route path="/api-keys" element={<ApiKeysView />} />
            {/* 060 monetization & ecosystem surfaces. */}
            <Route path="/billing" element={<BillingPage />} />
            <Route path="/plan" element={<EntitlementsUsagePage />} />
            <Route path="/webhooks" element={<WebhooksPage />} />
            <Route path="/connectors" element={<ConnectorsPage />} />
            <Route path="/marketplace" element={<MarketplacePage />} />
            <Route path="*" element={<Navigate to="/board" replace />} />
          </Routes>
        </ErrorBoundary>
      </main>
    </div>
  );
}
