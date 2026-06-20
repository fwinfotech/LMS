import type { ReactNode } from 'react';

import { theme } from '../theme';

const frame = {
  background: theme.panel,
  border: `1px solid ${theme.border}`,
  borderRadius: 10,
  padding: 12,
  display: 'flex',
  flexDirection: 'column' as const,
  gap: 8,
  minHeight: 120,
};

const titleBar = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } as const;
const muted = { color: theme.muted, fontSize: 12 } as const;

/**
 * 049 widget frame (T020/T041/T047). A title bar (with a per-widget action slot for Export CSV/PDF and
 * remove), a body, and a graceful "source unavailable" placeholder so a broken widget renders a clear
 * message instead of blank-screening (FR-024). Selection-not-applicable is shown as a small hint (FR-009).
 */
export function WidgetFrame({
  title,
  unavailable,
  notApplicable,
  actions,
  children,
}: {
  title: string;
  unavailable?: boolean;
  notApplicable?: boolean;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div style={frame} data-testid="widget-frame">
      <div style={titleBar}>
        <strong style={{ fontSize: 13 }}>{title}</strong>
        <div style={{ display: 'flex', gap: 6 }}>{actions}</div>
      </div>
      {notApplicable ? (
        <div style={{ ...muted, fontStyle: 'italic' }} data-testid="not-applicable">
          Selection not applicable to this widget
        </div>
      ) : null}
      {unavailable ? (
        <div style={{ ...muted, color: theme.warning }} data-testid="source-unavailable">
          Source unavailable — this widget&apos;s view or analytic is missing. You can remove it.
        </div>
      ) : (
        children
      )}
    </div>
  );
}
