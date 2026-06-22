import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';

import { useClient, useSession } from '../lib/runtime-context';
import { theme } from '../theme';
import { WidgetFrame } from './widget-frame';

const muted = { color: theme.muted, fontSize: 11 } as const;
const cell = { padding: '2px 6px', borderBottom: `1px solid ${theme.border}`, fontSize: 12 } as const;

/**
 * 049 saved-view / board widget (T021/T030). Renders the board/table result of its source, narrowed to
 * the active selection when it applies, else full scope with a "selection not applicable" hint (FR-009).
 * Uses the shared board analytic rather than re-implementing rendering math (FR-006/FR-007).
 */
export function WidgetSavedView({
  title,
  selection,
  applies,
  onSelectNode,
  isSelected,
  onNodes,
  actions,
}: {
  title: string;
  selection: string[];
  applies: boolean;
  onSelectNode?: (id: string) => void;
  isSelected?: (id: string) => boolean;
  /** Report the node ids this widget surfaces so the canvas can prune the selection (FR-011). */
  onNodes?: (ids: string[]) => void;
  actions?: React.ReactNode;
}) {
  const client = useClient();
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? null);
  const scoped = applies && selection.length > 0;
  // Always fetch the FULL (unscoped) set for the node universe so pruning never drops a real node; the
  // narrowed display below filters client-side when a selection applies.
  const { data, error } = useQuery({
    queryKey: ['widget-saved-view', workspaceId],
    enabled: workspaceId !== null,
    queryFn: () => client.getBoard({}),
  });

  const allRows = data?.rows ?? [];
  useEffect(() => {
    if (allRows.length > 0) onNodes?.(allRows.map((r) => r.id));
  }, [allRows, onNodes]);
  const rows = scoped ? allRows.filter((r) => selection.includes(r.id)) : allRows;
  return (
    <WidgetFrame title={title} notApplicable={selection.length > 0 && !applies} unavailable={!!error} actions={actions}>
      {rows.length === 0 ? (
        <div style={muted}>No data.</div>
      ) : (
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <tbody>
            {rows.slice(0, 50).map((r) => (
              <tr
                key={r.id}
                onClick={() => onSelectNode?.(r.id)}
                style={{
                  cursor: onSelectNode ? 'pointer' : 'default',
                  background: isSelected?.(r.id) ? theme.panelAlt : 'transparent',
                }}
              >
                <td style={cell}>{r.title || r.id}</td>
                <td style={{ ...cell, color: theme.muted }}>{r.status}</td>
                <td style={{ ...cell, color: theme.muted }}>{r.assignee}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </WidgetFrame>
  );
}
