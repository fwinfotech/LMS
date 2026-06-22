import type { Dashboard, ExportArtifact, Widget, WidgetKind } from '@repo/novaflow-api-client';
import { useCallback, useState } from 'react';

import { useCreateDashboard,useDashboard, useDashboardMutations, useDashboards } from '../hooks/use-dashboard';
import { useDashboardSelection } from '../hooks/use-dashboard-selection';
import { theme } from '../theme';
import { AddWidgetDialog } from './add-widget-dialog';
import { ErrorBoundary } from './error-boundary';
import { ErrorBanner, Loading } from './status';
import { WidgetCpm } from './widget-cpm';
import { WidgetCycleTime } from './widget-cycle-time';
import { WidgetForecast } from './widget-forecast';
import { WidgetFrame } from './widget-frame';
import { WidgetSavedView } from './widget-saved-view';

const btn = {
  padding: '4px 10px',
  borderRadius: 6,
  border: `1px solid ${theme.border}`,
  background: theme.panelAlt,
  color: theme.text,
  cursor: 'pointer',
  fontSize: 12,
} as const;

/** Trigger a browser download of an export artifact (text content). No-op outside the browser. */
function download(artifact: ExportArtifact): void {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') return;
  const blob = new Blob([artifact.content], { type: artifact.format === 'csv' ? 'text/csv' : 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = artifact.filename;
  a.click();
  URL.revokeObjectURL(url);
}

const KIND_TITLE: Record<WidgetKind, string> = {
  'saved-view': 'Saved view',
  board: 'Board',
  forecast: 'Forecast',
  'cycle-time': 'Cycle time',
  cpm: 'Critical path',
};

/** One widget on the grid, dispatched on kind. Selection-aware; wrapped in an error boundary. */
function WidgetTile({
  widget,
  selection,
  applies,
  onSelectNode,
  isSelected,
  onNodes,
  actions,
}: {
  widget: Widget;
  selection: string[];
  applies: boolean;
  onSelectNode: (id: string) => void;
  isSelected: (id: string) => boolean;
  onNodes: (ids: string[]) => void;
  actions: React.ReactNode;
}) {
  const title = KIND_TITLE[widget.kind] ?? widget.kind;
  switch (widget.kind) {
    case 'forecast':
      return <WidgetForecast title={title} selection={selection} applies={applies} actions={actions} />;
    case 'cycle-time':
      return <WidgetCycleTime title={title} selection={selection} applies={applies} actions={actions} />;
    case 'cpm':
      return <WidgetCpm title={title} selection={selection} applies={applies} actions={actions} />;
    case 'saved-view':
    case 'board':
      return (
        <WidgetSavedView
          title={title}
          selection={selection}
          applies={applies}
          onSelectNode={onSelectNode}
          isSelected={isSelected}
          onNodes={onNodes}
          actions={actions}
        />
      );
    default:
      return (
        <WidgetFrame title={title} unavailable actions={actions}>
          {null}
        </WidgetFrame>
      );
  }
}

/** The composable dashboard canvas for one dashboard id. */
function DashboardView({ id, readOnly = false }: { id: string; readOnly?: boolean }) {
  const { data: dashboard, isLoading, error } = useDashboard(id);
  const mut = useDashboardMutations(id);
  const [adding, setAdding] = useState(false);
  // The node universe the widgets have surfaced — used to prune the selection so it never references a
  // deleted node (FR-011). Accumulated as widgets report their rows.
  const [knownNodeIds, setKnownNodeIds] = useState<string[]>([]);
  const reportNodes = useCallback(
    (ids: string[]) => setKnownNodeIds((prev) => (ids.every((id) => prev.includes(id)) ? prev : [...new Set([...prev, ...ids])])),
    [],
  );

  const { selection, toggle, clear, has } = useDashboardSelection(knownNodeIds);
  const selectionIds = selection.ids();

  if (isLoading) return <Loading label="Loading dashboard…" />;
  if (error) return <ErrorBanner error={error} />;
  if (!dashboard) return <Loading label="Loading dashboard…" />;

  const exportWhole = (format: 'csv' | 'pdf') =>
    mut.exportDashboard.mutate({ format, ...(selectionIds.length ? { selection: selectionIds } : {}) }, { onSuccess: download });

  return (
    <div style={{ padding: 16, color: theme.text }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>{dashboard.title}</h2>
        {!readOnly ? (
          <>
            <button style={btn} onClick={() => setAdding(true)}>
              + Add widget
            </button>
            <button
              style={btn}
              onClick={() => {
                const next = prompt('Rename dashboard', dashboard.title);
                if (next) mut.rename.mutate({ title: next });
              }}
            >
              Rename
            </button>
            <button style={btn} onClick={() => mut.clone.mutate(undefined)}>
              Clone
            </button>
            <button
              style={btn}
              onClick={() => {
                const recipient = prompt('Share read-only with (account id)');
                if (recipient) mut.share.mutate(recipient);
              }}
            >
              Share read-only
            </button>
          </>
        ) : (
          <button style={btn} onClick={() => mut.clone.mutate(undefined)}>
            Clone
          </button>
        )}
        <button style={btn} onClick={() => exportWhole('csv')}>
          Export CSV
        </button>
        <button style={btn} onClick={() => exportWhole('pdf')}>
          Export PDF
        </button>
        {selectionIds.length > 0 ? (
          <button style={btn} onClick={clear} data-testid="clear-selection">
            Clear selection ({selectionIds.length})
          </button>
        ) : null}
      </div>

      {dashboard.widgets.length === 0 ? (
        <div
          data-testid="empty-state"
          style={{
            border: `1px dashed ${theme.border}`,
            borderRadius: 10,
            padding: 40,
            textAlign: 'center',
            color: theme.muted,
          }}
        >
          <p>This dashboard is empty.</p>
          {!readOnly ? (
            <button style={btn} onClick={() => setAdding(true)}>
              Add your first widget
            </button>
          ) : null}
        </div>
      ) : (
        <div
          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 12 }}
          data-testid="widget-grid"
        >
          {dashboard.widgets.map((widget) => (
            <ErrorBoundary key={widget.id}>
              <WidgetTile
                widget={widget}
                selection={selectionIds}
                applies
                onSelectNode={toggle}
                isSelected={has}
                onNodes={reportNodes}
                actions={
                  <>
                    <button
                      style={btn}
                      title="Export this widget as CSV"
                      onClick={() =>
                        mut.exportWidget.mutate(
                          { widgetId: widget.id, input: { format: 'csv', ...(selectionIds.length ? { selection: selectionIds } : {}) } },
                          { onSuccess: download },
                        )
                      }
                    >
                      CSV
                    </button>
                    <button
                      style={btn}
                      title="Export this widget as PDF"
                      onClick={() =>
                        mut.exportWidget.mutate(
                          { widgetId: widget.id, input: { format: 'pdf', ...(selectionIds.length ? { selection: selectionIds } : {}) } },
                          { onSuccess: download },
                        )
                      }
                    >
                      PDF
                    </button>
                    {!readOnly ? (
                      <button style={btn} title="Remove widget" onClick={() => mut.removeWidget.mutate(widget.id)}>
                        ✕
                      </button>
                    ) : null}
                  </>
                }
              />
            </ErrorBoundary>
          ))}
        </div>
      )}

      {adding ? (
        <AddWidgetDialog
          onAdd={(input) => {
            mut.addWidget.mutate(input);
            setAdding(false);
          }}
          onClose={() => setAdding(false)}
        />
      ) : null}
    </div>
  );
}

/**
 * 049 dashboard canvas (T019/T023/T029/T052). Replaces the fixed Insights grid. Lists the workspace's
 * dashboards, lets the user pick/create one, and renders the composable widget canvas: add/remove/move
 * widgets, rename, clone, share read-only, cross-widget selection, and CSV/PDF export — all through
 * `@repo/novaflow-api-client`. Each widget is wrapped in an ErrorBoundary so one failure never blank-screens
 * (FR-024/FR-026, SC-007/SC-009).
 */
export function DashboardCanvas() {
  const { data: dashboards, isLoading, error } = useDashboards();
  const create = useCreateDashboard();
  const [activeId, setActiveId] = useState<string | null>(null);

  if (isLoading) return <Loading label="Loading dashboards…" />;
  if (error) return <ErrorBanner error={error} />;

  const list: Dashboard[] = dashboards ?? [];
  const active = activeId ?? list[0]?.id ?? null;

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 16px', borderBottom: `1px solid ${theme.border}` }}>
        <span style={{ color: theme.muted, fontSize: 12 }}>Dashboards:</span>
        {list.map((d) => (
          <button
            key={d.id}
            style={{ ...btn, ...(d.id === active ? { background: theme.accent, color: theme.accentText } : {}) }}
            onClick={() => setActiveId(d.id)}
          >
            {d.title}
          </button>
        ))}
        <button
          style={btn}
          onClick={() => {
            const title = prompt('New dashboard name', 'Untitled');
            if (title) create.mutate(title, { onSuccess: (d) => setActiveId(d.id) });
          }}
        >
          + New dashboard
        </button>
      </div>
      {active ? (
        <DashboardView id={active} />
      ) : (
        <div data-testid="no-dashboards" style={{ padding: 40, textAlign: 'center', color: theme.muted }}>
          <p>No dashboards yet.</p>
          <button
            style={btn}
            onClick={() => {
              const title = prompt('New dashboard name', 'Untitled');
              if (title) create.mutate(title, { onSuccess: (d) => setActiveId(d.id) });
            }}
          >
            Create your first dashboard
          </button>
        </div>
      )}
    </div>
  );
}
