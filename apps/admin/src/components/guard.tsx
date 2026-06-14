import type { ReactNode } from 'react';
import { Navigate, Outlet } from 'react-router-dom';

import { useAuth } from '../lib/auth';

/** Admin route guard (031): unauthenticated visitors are redirected to login. */
export const RequireAuth = (): ReactNode => {
  const { session } = useAuth();
  if (session === null) return <Navigate to="/login" replace />;
  return <Outlet />;
};
