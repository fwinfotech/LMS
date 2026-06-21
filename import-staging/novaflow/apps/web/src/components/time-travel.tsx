import type { DocModel } from '@novaflow/rich-text';
import { diffDocs, emptyDoc } from '@novaflow/rich-text';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { RichDocSession } from '../lib/doc-sync';
import { useClient, useSession } from '../lib/runtime-context';
import { button, input, theme } from '../theme';
import { RichView } from './rich-view';
import { Empty, ErrorBanner, Loading } from './status';

const mono = { fontFamily: 'ui-monospace, monospace', fontSize: 12 } as const;

// Browser-safe mirror of the server's write gate (Constitution X — no pg in the bundle): restore needs
// `node:update`, which `guest` lacks. The server is the sole authority (FR-022); this only drives the
// UI affordance (hide/disable Restore for read-only roles, FR-019).
const READ_ONLY_ROLES = new Set(['guest']);
const canRestore = (role: string | null): boolean => role != null && !READ_ONLY_ROLES.has(role);

/**
 * Document time-travel with PREVIEW-then-restore (053, US2/US4). Lists a doc's version history and,
 * on selecting a version, renders its content read-only via the same renderer as the live editor
 * (FR-014/FR-016). Restore appends a NEW op (non-destructive, FR-018) and is hidden for read-only
 * roles. A diff against the current document shows what changed (FR-017). Invalid versions surface a
 * typed error banner, never a blank screen and never a silent current-version fallback (FR-020).
 */
export function TimeTravel() {
  const client = useClient();
  const ws = useSession((s) => s.auth?.workspaceId ?? null);
  const role = useSession((s) => s.auth?.role ?? null);
  const [docId, setDocId] = useState('');
  const [loaded, setLoaded] = useState('');
  const [clientId] = useState(() => `web-tt-${Math.random().toString(36).slice(2, 8)}`);
  const [session, setSession] = useState<RichDocSession | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [preview, setPreview] = useState<DocModel | null>(null);
  const [current, setCurrent] = useState<DocModel | null>(null);
  const [previewError, setPreviewError] = useState<unknown>(null);
  const [showDiff, setShowDiff] = useState(false);
  const [deepLinkVersion, setDeepLinkVersion] = useState<number | null>(null);
  const qc = useQueryClient();

  // 042 US3 (FR-015): land on a doc/version deep-linked from the activity feed (/history?doc=&version=).
  // Read straight from the URL search string (no Router dependency) on mount. A missing/invalid version
  // degrades to the doc's history view (the load still happens; we just do not auto-preview), so the
  // page never throws on an unresolvable version (edge case).
  useEffect(() => {
    const params = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '');
    const doc = params.get('doc');
    if (doc === null || doc === '') return;
    setDocId(doc);
    setLoaded(doc);
    const v = Number(params.get('version'));
    setDeepLinkVersion(Number.isInteger(v) && v >= 0 ? v : null);
    // The version (if valid) is applied once the session for the loaded doc is ready (effect below).
  }, []);

  const history = useQuery({
    queryKey: ['history', ws, loaded],
    enabled: loaded !== '',
    queryFn: () => client.history(loaded),
  });

  // Build a read-only session for the loaded doc so we can fetch previews + the current state.
  useEffect(() => {
    if (loaded === '') {
      setSession(null);
      setCurrent(null);
      return;
    }
    const s = new RichDocSession(client, loaded, clientId);
    setSession(s);
    setSelected(null);
    setPreview(null);
    setPreviewError(null);
    setShowDiff(false);
    void s.load().then((m) => setCurrent(m)).catch(() => setCurrent(emptyDoc()));
  }, [loaded, client, clientId]);

  const selectVersion = (version: number): void => {
    if (!session) return;
    setSelected(version);
    setPreviewError(null);
    void session
      .previewAt(version)
      .then((m) => setPreview(m))
      .catch((e: unknown) => {
        setPreview(null);
        setPreviewError(e); // typed error -> banner, never a current-version fallback (FR-020)
      });
  };

  // Apply a deep-linked version once the session for the loaded doc is ready (FR-015). If the version
  // is unresolvable it stays null and we simply show the history list (degrade, not throw).
  useEffect(() => {
    if (session === null || deepLinkVersion === null) return;
    selectVersion(deepLinkVersion);
    setDeepLinkVersion(null);
  }, [session, deepLinkVersion]);

  const restore = useMutation({
    mutationFn: (version: number) => client.restore(loaded, version, clientId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['history', ws, loaded] });
      // Refresh the current-state snapshot used by the diff.
      const s = new RichDocSession(client, loaded, clientId);
      setSession(s);
      void s.load().then((m) => setCurrent(m)).catch(() => setCurrent(emptyDoc()));
    },
  });

  const writable = canRestore(role);
  const diff = preview && current ? diffDocs(preview, current) : null;

  return (
    <div style={{ padding: 16, color: theme.text, maxWidth: 1080 }}>
      <div style={{ display: 'flex', gap: 8 }}>
        <input
          aria-label="Document id"
          style={{ ...input, ...mono, flex: 1 }}
          placeholder="document id"
          value={docId}
          onChange={(e) => setDocId(e.target.value)}
        />
        <button type="button" style={button} disabled={!docId} onClick={() => setLoaded(docId)}>
          Load history
        </button>
      </div>

      {loaded !== '' && history.isLoading && <Loading label="Loading history…" />}
      {history.error != null && <ErrorBanner error={history.error} />}
      {history.data && history.data.length === 0 && <Empty label="No history for this document." />}

      {history.data && history.data.length > 0 && (
        <div style={{ display: 'flex', gap: 16, marginTop: 12, alignItems: 'flex-start' }}>
          <table style={{ width: 420, ...mono }}>
            <thead>
              <tr style={{ color: theme.muted, textAlign: 'left' }}>
                <th>version</th>
                <th>lamport</th>
                <th>client</th>
                <th>created</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {history.data.map((h) => (
                <tr
                  key={h.serverSeq}
                  style={{
                    borderTop: `1px solid ${theme.border}`,
                    background: selected === h.serverSeq ? theme.panelAlt : undefined,
                  }}
                >
                  <td>
                    <button
                      type="button"
                      aria-label={`Preview version ${h.serverSeq}`}
                      style={{ ...input, cursor: 'pointer', padding: '2px 8px' }}
                      onClick={() => selectVersion(h.serverSeq)}
                    >
                      {h.serverSeq}
                    </button>
                  </td>
                  <td>{h.lamport}</td>
                  <td>{h.clientId}</td>
                  <td>{h.created}</td>
                  <td>
                    {writable && (
                      <button
                        type="button"
                        aria-label={`Restore version ${h.serverSeq}`}
                        style={{ ...input, cursor: 'pointer', padding: '2px 8px' }}
                        disabled={restore.isPending}
                        onClick={() => restore.mutate(h.serverSeq)}
                      >
                        Restore
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div style={{ flex: 1, minWidth: 320 }}>
            {selected == null && <Empty label="Select a version to preview its content." />}
            {previewError != null && <ErrorBanner error={previewError} />}
            {selected != null && previewError == null && preview && (
              <div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ color: theme.muted, fontSize: 12 }}>
                    {showDiff ? 'changes vs current' : `preview of version ${selected} (read-only)`}
                  </span>
                  <button
                    type="button"
                    style={{ ...input, cursor: 'pointer', padding: '2px 8px' }}
                    onClick={() => setShowDiff((v) => !v)}
                  >
                    {showDiff ? 'Show preview' : 'Compare to current'}
                  </button>
                  {writable && (
                    <button
                      type="button"
                      style={{ ...button, padding: '4px 10px' }}
                      disabled={restore.isPending}
                      onClick={() => restore.mutate(selected)}
                    >
                      Restore this version
                    </button>
                  )}
                </div>
                <div
                  style={{
                    border: `1px solid ${theme.border}`,
                    borderRadius: 8,
                    padding: 12,
                    background: theme.panel,
                  }}
                >
                  {showDiff && diff ? (
                    diff.changed ? (
                      <div style={{ ...mono, fontSize: 13, whiteSpace: 'pre-wrap' }}>
                        {diff.ops.map((op, i) => (
                          <div
                            key={i}
                            style={{
                              color:
                                op.kind === 'added'
                                  ? theme.success
                                  : op.kind === 'removed'
                                    ? theme.danger
                                    : theme.text,
                            }}
                          >
                            {op.kind === 'added' ? '+ ' : op.kind === 'removed' ? '- ' : '  '}
                            {op.text}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <Empty label="No differences between this version and the current document." />
                    )
                  ) : (
                    <RichView model={preview} />
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      {restore.error != null && <ErrorBanner error={restore.error} />}
    </div>
  );
}
