import { isApiError } from '@repo/novaflow-api-client';

import { theme } from '../theme';

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return <div style={{ color: theme.muted, padding: 16 }}>{label}</div>;
}

/** Render any thrown error without ever blowing up the screen (NEVER-500-UI, fully realized in 024). */
export function ErrorBanner({ error }: { error: unknown }) {
  const message = isApiError(error)
    ? `${error.code}: ${error.message}`
    : error instanceof Error
      ? error.message
      : 'Unknown error';
  return (
    <div
      role="alert"
      style={{
        color: theme.danger,
        background: 'rgba(255,107,107,0.1)',
        border: `1px solid ${theme.danger}`,
        borderRadius: 8,
        padding: 12,
        margin: 16,
        fontSize: 13,
      }}
    >
      {message}
    </div>
  );
}

export function Empty({ label }: { label: string }) {
  return <div style={{ color: theme.muted, padding: 16, fontSize: 13 }}>{label}</div>;
}
