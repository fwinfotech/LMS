import type { ReactNode } from 'react';
import { Navigate, Outlet } from 'react-router-dom';

import { useAuth } from '../lib/auth';

/** Route guard (030): unauthenticated visitors are redirected to the login screen. */
export const RequireAuth = (): ReactNode => {
  const { session } = useAuth();
  if (session === null) return <Navigate to="/login" replace />;
  return <Outlet />;
};
