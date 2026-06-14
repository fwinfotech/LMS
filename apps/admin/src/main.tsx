import '@repo/design-tokens/theme.css';
import './lib/i18n';

import { ThemeProvider } from '@repo/ui-web';
import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router-dom';

import { AuthProvider } from './lib/auth';
import { queryClient } from './lib/query-client';
import { router } from './router';

const el = document.getElementById('root');
if (!el) throw new Error('#root element not found');

createRoot(el).render(
  <StrictMode>
    <ThemeProvider>
      <AuthProvider>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </AuthProvider>
    </ThemeProvider>
  </StrictMode>,
);
