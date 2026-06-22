import type { WidgetKind } from '@repo/novaflow-api-client';
import { useState } from 'react';

import { theme } from '../theme';

const overlay = {
  position: 'fixed' as const,
  inset: 0,
  background: 'rgba(0,0,0,0.4)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  zIndex: 50,
};
const dialog = { background: theme.panel, border: `1px solid ${theme.border}`, borderRadius: 10, padding: 20, minWidth: 320 };
const btn = { padding: '6px 12px', borderRadius: 6, border: `1px solid ${theme.border}`, background: theme.panelAlt, color: theme.text, cursor: 'pointer' } as const;

const ANALYTIC_KINDS: { kind: WidgetKind; label: string }[] = [
  { kind: 'board', label: 'Board' },
  { kind: 'forecast', label: 'Forecast' },
  { kind: 'cycle-time', label: 'Cycle time' },
  { kind: 'cpm', label: 'Critical path (CPM)' },
];

/**
 * 049 add-widget dialog (T020). Pick a named analytic (board/forecast/cycle-time/cpm) or a Saved View
 * by id. Calls back with the chosen kind + sourceRef so the canvas adds the widget through the client.
 */
export function AddWidgetDialog({
  onAdd,
  onClose,
}: {
  onAdd: (input: { kind: WidgetKind; sourceRef: string }) => void;
  onClose: () => void;
}) {
  const [viewId, setViewId] = useState('');
  return (
    <div style={overlay} onClick={onClose} role="dialog" aria-label="Add widget">
      <div style={dialog} onClick={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>Add a widget</h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {ANALYTIC_KINDS.map(({ kind, label }) => (
            <button key={kind} style={btn} onClick={() => onAdd({ kind, sourceRef: kind })}>
              {label}
            </button>
          ))}
          <div style={{ marginTop: 8, display: 'flex', gap: 6 }}>
            <input
              aria-label="Saved View id"
              placeholder="Saved View id"
              value={viewId}
              onChange={(e) => setViewId(e.target.value)}
              style={{ flex: 1, padding: 6, borderRadius: 6, border: `1px solid ${theme.border}`, background: theme.bg, color: theme.text }}
            />
            <button style={btn} disabled={!viewId} onClick={() => onAdd({ kind: 'saved-view', sourceRef: viewId })}>
              Add Saved View
            </button>
          </div>
        </div>
        <div style={{ marginTop: 16, textAlign: 'right' }}>
          <button style={btn} onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
