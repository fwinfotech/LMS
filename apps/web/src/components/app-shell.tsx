import { Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom';

import { useOnlineDetection } from '../hooks/use-sync';
import { useRuntime, useSession } from '../lib/runtime-context';
import { performLogout } from '../store/session';
import { theme } from '../theme';
import { ApiKeysView } from './api-keys-view';
import { BoardView } from './board-view';
import { CalendarView } from './calendar-view';
import { CommandPalette } from './command-palette';
import { ConflictInbox } from './conflict-card';
import { DocEditor } from './doc-editor';
import { ErrorBoundary } from './error-boundary';
import { InsightsView } from './insights-view';
import { MembersView } from './members-view';
import { MyDayPage } from './my-day-page';
import { NodeInspector } from './node-inspector';
import { QueryConsole } from './query-console';
import { SearchBox } from './search-box';
import { SyncIndicator } from './sync-indicator';
import { TableView } from './table-view';
import { TimeTravel } from './time-travel';
import { TimelineView } from './timeline-view';
import { WorkspaceSwitcher } from './workspace-switcher';

const NAV: Array<[string, string]> = [
  ['/myday', 'My Day'],
  ['/board', 'Board'],
  ['/table', 'Table'],
  ['/timeline', 'Timeline'],
  ['/calendar', 'Calendar'],
  ['/insights', 'Insights'],
  ['/inspect', 'Inspect'],
  ['/query', 'Query'],
  ['/docs', 'Docs'],
  ['/history', 'History'],
  ['/conflicts', 'Conflicts'],
  ['/members', 'Members'],
  ['/api-keys', 'API Keys'],
];

export function AppShell() {
  const runtime = useRuntime();
  const role = useSession((s) => s.auth?.role ?? '');
  const navigate = useNavigate();
  const signOut = () => void performLogout(runtime.client, runtime.sessionStore);
  // Selecting a search hit (box or palette) opens the inspector BY ID — no manual UUID (FR-018). The
  // custom event nudges an already-mounted inspector to retarget to the new id.
  const openNode = (id: string) => {
    navigate(`/inspect?id=${encodeURIComponent(id)}`);
    window.dispatchEvent(new Event('novaflow:navigate'));
  };
  useOnlineDetection();

  return (
    <div style={{ minHeight: '100vh', background: theme.bg, color: theme.text, fontFamily: 'system-ui, sans-serif' }}>
      {/* Keyboard-shortcut global navigation palette (US4), reusing the SAME search service. */}
      <CommandPalette onSelect={openNode} />
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 16,
          padding: '10px 16px',
          borderBottom: `1px solid ${theme.border}`,
          background: theme.panel,
        }}
      >
        <strong style={{ fontSize: 16 }}>NovaFlow</strong>
        <nav style={{ display: 'flex', gap: 4 }}>
          {NAV.map(([to, label]) => (
            <NavLink
              key={to}
              to={to}
              style={({ isActive }) => ({
                padding: '6px 10px',
                borderRadius: 6,
                fontSize: 13,
                textDecoration: 'none',
                color: isActive ? '#fff' : theme.muted,
                background: isActive ? theme.accent : 'transparent',
              })}
            >
              {label}
            </NavLink>
          ))}
        </nav>
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 12 }}>
          <SearchBox onSelect={openNode} />
          <SyncIndicator />
          <WorkspaceSwitcher />
          <span style={{ color: theme.muted, fontSize: 12 }}>{role}</span>
          <button type="button" onClick={signOut} style={{ background: 'transparent', color: theme.muted, border: `1px solid ${theme.border}`, borderRadius: 6, padding: '6px 10px', cursor: 'pointer', fontSize: 12 }}>
            Sign out
          </button>
        </div>
      </header>
      <ErrorBoundary>
        <Routes>
          <Route path="/" element={<Navigate to="/myday" replace />} />
          <Route path="/myday" element={<MyDayPage />} />
          <Route path="/board" element={<BoardView />} />
          <Route path="/table" element={<TableView />} />
          <Route path="/timeline" element={<TimelineView />} />
          <Route path="/calendar" element={<CalendarView />} />
          <Route path="/insights" element={<InsightsView />} />
          <Route path="/inspect" element={<NodeInspector />} />
          <Route path="/query" element={<QueryConsole />} />
          <Route path="/docs" element={<DocEditor />} />
          <Route path="/history" element={<TimeTravel />} />
          <Route path="/conflicts" element={<ConflictInbox />} />
          <Route path="/members" element={<MembersView />} />
          <Route path="/api-keys" element={<ApiKeysView />} />
          <Route path="*" element={<Navigate to="/board" replace />} />
        </Routes>
      </ErrorBoundary>
    </div>
  );
}
