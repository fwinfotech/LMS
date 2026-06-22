import type { ReactNode } from 'react';

import { Stack } from './layout';
import { Button } from './primitives';
import { t } from './tokens';

/**
 * Contextual empty-state primitive (FR-027/FR-028). Renders an explanation + primary action instead of
 * a bare blank panel, distinguishing "no data yet" from "no matches for the current filter/search".
 * All copy is passed in already-localized (views supply FormattedMessage / intl strings).
 */
export interface EmptyStateProps {
  /** Distinguishes the two cases so the right primary action is offered. */
  kind: 'no-data' | 'no-matches';
  title: ReactNode;
  body: ReactNode;
  actionLabel?: ReactNode;
  onAction?: () => void;
}

export function EmptyState({ kind, title, body, actionLabel, onAction }: EmptyStateProps) {
  return (
    <Stack
      gap={3}
      data-empty-kind={kind}
      role="status"
      style={{
        alignItems: 'center',
        textAlign: 'center',
        padding: t.space6,
        color: t.textMuted,
        background: t.surface,
        border: `1px dashed ${t.border}`,
        borderRadius: t.radiusLg,
        maxWidth: '100%',
      }}
    >
      <span style={{ color: t.text, fontSize: t.fontLg, fontWeight: 600 }}>{title}</span>
      <span style={{ fontSize: t.fontSm }}>{body}</span>
      {actionLabel !== undefined && onAction && (
        <Button variant="primary" onClick={onAction}>
          {actionLabel}
        </Button>
      )}
    </Stack>
  );
}
