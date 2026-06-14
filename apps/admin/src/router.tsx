import { createBrowserRouter } from 'react-router-dom';

import { AppShell, Home } from './app';
import { Organizations } from './organizations';

// React Router v7 data router (Art. XIX). Feature routes are added under the shell by 007+.
export const router = createBrowserRouter([
  {
    path: '/',
    element: <AppShell />,
    children: [
      { index: true, element: <Home /> },
      { path: 'organizations', element: <Organizations /> },
    ],
  },
]);
