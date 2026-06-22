import type { SavedView } from '@repo/novaflow-api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { useClient, useSession } from '../lib/runtime-context';
import { t } from '../ui';
import { ErrorBanner } from './status';

/**
 * Saved-views panel (045 US2). Save the current view, list views, open (restores collection/filters/
 * sort + the renderer driven by the stored RenderClause), rename, and delete. The client attaches an
 * Idempotency-Key on create so a retried save produces exactly one View node (FR-018). Ownership-gated
 * edit/delete are enforced server-side; this only renders affordances.
 */
export interface SavedViewsPanelProps {
  /** Build the SavedView payload for the current on-screen view (collection + NovaQL + render). */
  currentView: () => { name: string; collection: string; query: string; render: { renderer: string; options: Record<string, string> } };
  /** Open a saved view (the app shell routes to the renderer named in its RenderClause). */
  onOpen: (view: SavedView) => void;
}

export function SavedViewsPanel({ currentView, onOpen }: SavedViewsPanelProps) {
  const client = useClient();
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? null);
  const qc = useQueryClient();
  const [name, setName] = useState('');

  const list = useQuery({
    queryKey: ['views', workspaceId],
    enabled: workspaceId !== null,
    queryFn: () => client.listViews(),
  });

  const invalidate = () => void qc.invalidateQueries({ queryKey: ['views', workspaceId] });

  const save = useMutation({
    mutationFn: () => {
      const v = currentView();
      return client.createView({ ...v, name: name.trim() || v.name });
    },
    onSuccess: () => {
      setName('');
      invalidate();
    },
  });

  const rename = useMutation({
    mutationFn: ({ id, newName }: { id: string; newName: string }) => client.updateView(id, { name: newName }),
    onSuccess: invalidate,
  });

  const remove = useMutation({
    mutationFn: (id: string) => client.deleteView(id),
    onSuccess: invalidate,
  });

  return (
    <aside aria-label="Saved views" style={{ padding: t.space3, borderTop: `1px solid ${t.border}` }}>
      <div style={{ display: 'flex', gap: t.space1, marginBottom: t.space2 }}>
        <input
          aria-label="View name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Name this view…"
          style={{ background: t.surface, color: t.text, border: `1px solid ${t.border}`, borderRadius: t.radiusSm, padding: `${t.space1} ${t.space2}`, fontSize: t.fontSm }}
        />
        <button
          type="button"
          onClick={() => save.mutate()}
          disabled={save.isPending}
          style={{ background: t.accent, color: t.accentText, border: 'none', borderRadius: t.radiusSm, padding: `${t.space1} ${t.space2}`, cursor: 'pointer', fontSize: t.fontSm }}
        >
          Save view
        </button>
      </div>

      {(save.error || list.error) && <ErrorBanner error={save.error ?? list.error} />}

      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: t.space1 }}>
        {(list.data ?? []).map((v) => (
          <li key={v.id} style={{ display: 'flex', alignItems: 'center', gap: t.space1 }}>
            <button
              type="button"
              onClick={() => onOpen(v)}
              style={{ flex: 1, textAlign: 'left', background: 'transparent', color: t.text, border: `1px solid ${t.border}`, borderRadius: t.radiusSm, padding: `${t.space1} ${t.space2}`, cursor: 'pointer', fontSize: t.fontSm }}
            >
              {v.name} <span style={{ color: t.textMuted, fontSize: t.fontXs }}>({v.collection} · {v.render.renderer})</span>
            </button>
            <button
              type="button"
              aria-label={`Rename ${v.name}`}
              onClick={() => {
                const next = window.prompt('Rename view', v.name);
                if (next && next !== v.name) rename.mutate({ id: v.id, newName: next });
              }}
              style={{ background: 'transparent', border: 'none', color: t.textMuted, cursor: 'pointer' }}
            >
              ✎
            </button>
            <button
              type="button"
              aria-label={`Delete ${v.name}`}
              onClick={() => remove.mutate(v.id)}
              style={{ background: 'transparent', border: 'none', color: t.textMuted, cursor: 'pointer' }}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}
