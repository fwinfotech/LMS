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
import { Workspace } from './features/workspace/Workspace';

// React Router v7 data router (Art. XIX). Authenticated learner/teacher surfaces live under the shell.
export const router = createBrowserRouter([
  {
    path: '/',
    element: <AppShell />,
    children: [
      { path: 'login', element: <Login /> },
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
          { path: 'meetings', element: <Meetings /> },
          { path: 'workspace', element: <Workspace /> },
        ],
      },
    ],
  },
]);
