import { createBrowserRouter } from 'react-router-dom';

import { AppShell } from './app';
import { RequireAuth } from './components/guard';
import { Assessment } from './features/assessment';
import { Catalog } from './features/catalog';
import { Certificates } from './features/certificates';
import { CourseView } from './features/course';
import { Dashboard } from './features/dashboard';
import { Login } from './features/login';
import { Meetings } from './features/meetings/Meetings';
import { NotificationCenter } from './features/notifications/NotificationCenter';
import { NotificationPreferences } from './features/notifications/NotificationPreferences';
import { ProgramDetail } from './features/programs/ProgramDetail';
import { Programs } from './features/programs/Programs';
import { ArticleDetail } from './features/support/ArticleDetail';
import { HelpCenter } from './features/support/HelpCenter';
import { SupportTickets } from './features/support/SupportTickets';
import { TicketThread } from './features/support/TicketThread';
import { Teach } from './features/teach';
import { ConferencingBridge } from './foldin/conferencing-bridge';
import { MeetingsAccount } from './foldin/meetings-account';
import { MeetingsPublic } from './foldin/meetings-public';
import { MeetingsScheduler } from './foldin/meetings-scheduler';
import { MeetingsSession } from './foldin/meetings-session';
import { WorkspaceApp } from './foldin/workspace-app';
import { WorkspaceBridge } from './foldin/workspace-bridge';

// React Router v7 data router (Art. XIX). Authenticated learner/teacher surfaces live under the shell.
export const router = createBrowserRouter([
  {
    path: '/',
    element: <AppShell />,
    children: [
      { path: 'login', element: <Login /> },
      // Public (guest) meetings entry points — folded OUTSIDE RequireAuth so guests can reach them (D4).
      { path: 'meetings/join/*', element: <MeetingsPublic /> },
      { path: 'meetings/invite/*', element: <MeetingsPublic /> },
      {
        element: <RequireAuth />,
        children: [
          { index: true, element: <Dashboard /> },
          { path: 'catalog', element: <Catalog /> },
          { path: 'programs', element: <Programs /> },
          { path: 'programs/:programId', element: <ProgramDetail /> },
          { path: 'certificates', element: <Certificates /> },
          { path: 'help', element: <HelpCenter /> },
          { path: 'help/articles/:idOrSlug', element: <ArticleDetail /> },
          { path: 'support', element: <SupportTickets /> },
          { path: 'support/:ticketId', element: <TicketThread /> },
          { path: 'notifications', element: <NotificationCenter /> },
          { path: 'settings/notifications', element: <NotificationPreferences /> },
          { path: 'courses/:courseId', element: <CourseView /> },
          { path: 'assessments/:assessmentId', element: <Assessment /> },
          { path: 'teach', element: <Teach /> },
          {
            // Meetings pillar (VideoMeet) folded under the conferencing bridge (D1): the bridge keeps
            // the conferencing session in sync with the LMS principal + provides conferencing i18n.
            element: <ConferencingBridge />,
            children: [
              { path: 'meetings', element: <Meetings /> },
              { path: 'meetings/account/*', element: <MeetingsAccount /> },
              { path: 'meetings/meetings/*', element: <MeetingsScheduler /> },
              // D6 pre-room lobby (more-specific than the scheduler splat for the host console).
              { path: 'meetings/meetings/:meetingId/lobby', element: <MeetingsSession /> },
              { path: 'meetings/session/*', element: <MeetingsSession /> },
              { path: 'meetings/lobby/*', element: <MeetingsSession /> },
            ],
          },
          {
            // Workspace pillar (NovaFlow) folded under the workspace bridge (D1/D8): the bridge seeds
            // the NovaFlow runtime from the LMS principal; the whole NovaFlow AppShell mounts below.
            element: <WorkspaceBridge />,
            children: [{ path: 'workspace/*', element: <WorkspaceApp /> }],
          },
        ],
      },
    ],
  },
]);
