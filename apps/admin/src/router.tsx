import { createBrowserRouter } from 'react-router-dom';

import { AppShell } from './app';
import { RequireAuth } from './components/guard';
import { AuditCompliance } from './features/audit';
import { Integrations } from './features/integrations';
import { Login } from './features/login';
import { Overview } from './features/overview';
import { Reports } from './features/reports';
import { Retention } from './features/retention';
import { Organizations } from './organizations';

// React Router v7 data router (Art. XIX). Role-gated admin console under the shell.
export const router = createBrowserRouter([
  {
    path: '/',
    element: <AppShell />,
    children: [
      { path: 'login', element: <Login /> },
      {
        element: <RequireAuth />,
        children: [
          { index: true, element: <Overview /> },
          { path: 'organizations', element: <Organizations /> },
          { path: 'reports', element: <Reports /> },
          { path: 'audit', element: <AuditCompliance /> },
          { path: 'integrations', element: <Integrations /> },
          { path: 'retention', element: <Retention /> },
        ],
      },
    ],
  },
]);
