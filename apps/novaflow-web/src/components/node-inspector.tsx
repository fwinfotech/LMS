import type { CreateNodeInput, ImpactResult, PermissionLevel } from '@repo/novaflow-api-client';
import { useEffect, useState } from 'react';

import { useFollowToggle, useIsFollowing } from '../hooks/use-followers';
import {
  useCreateNode,
  useDeleteNode,
  useEffectivePermission,
  useGrantAccess,
  useImpact,
  useNode,
  useUpdateNode,
} from '../hooks/use-node';
import { useNodeNotificationMute, useNotificationPreferences } from '../hooks/use-notifications';
import { button, input, theme } from '../theme';
import { AttachmentList } from './attachment-list';
import { AttachmentUploader } from './attachment-uploader';
import { CommentThread } from './comment-thread';
import { LinkEdge } from './link-edge';
import { ReactionBar } from './reaction-bar';
import { Empty, ErrorBanner, Loading } from './status';

const TYPES = ['Task', 'Epic', 'Doc', 'Goal', 'Person', 'Team'];
const mono = { fontFamily: 'ui-monospace, monospace', fontSize: 12 } as const;

/** Read the `?id=` node id from the current URL (no router dependency). Empty when absent. */
function readIdFromLocation(): string {
  if (typeof window === 'undefined') return '';
  try {
    return new URLSearchParams(window.location.search).get('id') ?? '';
  } catch {
    return '';
  }
}

/** Create a node, then inspect/edit/delete it and view its impact — the node CRUD surface. */
export function NodeInspector() {
  // Open-by-id path (044): a search hit / command-palette selection navigates to /inspect?id=<id>, so
  // the inspector targets that node with no manual UUID entry (FR-018). The id is read from the URL
  // query directly (no router hook dependency) and re-targeted whenever the location changes — so
  // selecting another hit while already on /inspect retargets the panel.
  const [id, setId] = useState(() => readIdFromLocation());
  const [type, setType] = useState('Task');

  useEffect(() => {
    const sync = () => {
      const next = readIdFromLocation();
      if (next) setId(next);
    };
    // popstate covers back/forward; the custom event lets the shell's navigate notify us in-app.
    window.addEventListener('popstate', sync);
    window.addEventListener('novaflow:navigate', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('novaflow:navigate', sync);
    };
  }, []);
  const [title, setTitle] = useState('');
  const create = useCreateNode();

  const onCreate = async () => {
    const node = await create.mutateAsync({ type, properties: title ? { title } : {} } as CreateNodeInput);
    setId(node.id);
    setTitle('');
  };

  return (
    <div style={{ padding: 16, color: theme.text, maxWidth: 720 }}>
      <section style={{ marginBottom: 20 }}>
        <h3 style={{ fontSize: 14, marginTop: 0 }}>Create node</h3>
        <div style={{ display: 'flex', gap: 8 }}>
          <select style={input} value={type} onChange={(e) => setType(e.target.value)}>
            {TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <input style={{ ...input, flex: 1 }} placeholder="title" value={title} onChange={(e) => setTitle(e.target.value)} />
          <button type="button" style={button} disabled={create.isPending} onClick={onCreate}>
            Create
          </button>
        </div>
        {create.error != null && <ErrorBanner error={create.error} />}
      </section>

      <section>
        <h3 style={{ fontSize: 14 }}>Inspect</h3>
        <input
          aria-label="Node id"
          style={{ ...input, ...mono, width: '100%' }}
          placeholder="node id"
          value={id}
          onChange={(e) => setId(e.target.value)}
        />
        {id !== '' && <NodePanel id={id} onRetarget={setId} onDeleted={() => setId('')} />}
      </section>
    </div>
  );
}

function NodePanel({
  id,
  onRetarget,
  onDeleted,
}: {
  id: string;
  onRetarget: (id: string) => void;
  onDeleted: () => void;
}) {
  const node = useNode(id);
  const impact = useImpact(id);
  const update = useUpdateNode();
  const del = useDeleteNode();
  const [draft, setDraft] = useState<string | null>(null);
  const [jsonError, setJsonError] = useState<string | null>(null);

  if (node.isLoading) return <Loading />;
  // A re-targeted node that no longer resolves (deleted / missing) shows a not-found state, never a
  // blank screen (FR-017). Re-targeting elsewhere clears it.
  if (node.error) return <ErrorBanner error={node.error} />;
  if (!node.data) return <Empty label="Node not found" />;

  const current = JSON.stringify(node.data.properties, null, 2);
  const value = draft ?? current;

  const save = () => {
    setJsonError(null);
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(value) as Record<string, unknown>;
    } catch {
      setJsonError('Invalid JSON — fix before saving');
      return;
    }
    update.mutate({ id, properties: parsed }, { onSuccess: () => setDraft(null) });
  };

  return (
    <div style={{ marginTop: 12, border: `1px solid ${theme.border}`, borderRadius: 8, padding: 12 }}>
      <div style={{ ...mono, color: theme.muted, marginBottom: 8 }}>
        <span style={{ color: theme.accent }}>{node.data.type}</span> · {node.data.id}
      </div>
      {/* 056 FR-002: show the recorded creator so ownership is visible. */}
      <div aria-label="Creator" style={{ ...mono, color: theme.muted, marginBottom: 8 }}>
        creator: {node.data.createdBy ?? '— (workspace-administered)'}
      </div>
      {/* 056 FR-021/FR-027: the effective-level affordance + Share/Grant control. Client level gates
          the UI ONLY; the server is the sole authority. */}
      <AccessPanel id={id} />
      <ShareControl id={id} />
      {/* 056 (debug-free): explanation cited under the affordance is rendered by AccessPanel. */}
      <textarea
        aria-label="Properties JSON"
        value={value}
        onChange={(e) => setDraft(e.target.value)}
        rows={6}
        style={{ ...input, ...mono, width: '100%', resize: 'vertical' }}
      />
      {jsonError && <div style={{ color: theme.danger, fontSize: 12, marginTop: 4 }}>{jsonError}</div>}
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <button type="button" style={button} disabled={update.isPending} onClick={save}>
          Save
        </button>
        <button
          type="button"
          style={{ ...input, cursor: 'pointer', color: theme.danger }}
          onClick={() => del.mutate(id, { onSuccess: onDeleted })}
        >
          Delete
        </button>
      </div>
      {update.error != null && <ErrorBanner error={update.error} />}

      <LinkEdge from={id} onLinked={() => void impact.refetch()} />

      {/* 058: attachments section — upload (drag/drop or picker) + the list with download/remove. The
          remove affordance is shown when the client believes the viewer can modify the node; the
          server is the sole authority. Failures render inline banners, never a blank screen. */}
      <section aria-label="Attachments" style={{ marginTop: 16 }}>
        <h4 style={{ fontSize: 13, margin: '0 0 8px' }}>Attachments</h4>
        <AttachmentUploader entityId={id} />
        <div style={{ marginTop: 10 }}>
          <AttachmentList entityId={id} canRemove />
        </div>
      </section>

      {/* 050 collaboration: follow toggle, reactions, and the threaded comment surface. */}
      <section aria-label="Collaboration" style={{ marginTop: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
          <h4 style={{ fontSize: 13, margin: 0 }}>Collaboration</h4>
          <FollowToggle id={id} />
          <NotificationMuteToggle id={id} />
        </div>
        <ReactionBar nodeId={id} />
        <div style={{ marginTop: 10 }}>
          <CommentThread nodeId={id} />
        </div>
      </section>

      {impact.data && <ImpactPanel impact={impact.data} onNavigate={onRetarget} />}
    </div>
  );
}

/** Follow / unfollow the inspected node (050 US3). The label reflects the current subscription state. */
function FollowToggle({ id }: { id: string }) {
  const following = useIsFollowing(id);
  const toggle = useFollowToggle();
  return (
    <button
      type="button"
      aria-label={following ? 'Unfollow' : 'Follow'}
      aria-pressed={following}
      style={{ ...input, cursor: 'pointer', fontWeight: following ? 700 : 400 }}
      disabled={toggle.isPending}
      onClick={() => toggle.mutate({ nodeId: id, follow: !following })}
    >
      {following ? 'Following' : 'Follow'}
    </button>
  );
}

/**
 * 051 US5 (T049): mute/enable NOTIFICATIONS for a node the user already follows. The follow control
 * itself is owned by Epic 050 (above) — this is only the per-node notification preference toggle, shown
 * once the user follows the node. State derives from the user's notification preferences.
 */
function NotificationMuteToggle({ id }: { id: string }) {
  const following = useIsFollowing(id);
  const prefs = useNotificationPreferences();
  const mute = useNodeNotificationMute(id);
  if (!following) return null;
  const muted = Array.isArray(prefs.data?.categoryChannels?.[`node:${id}`]) && prefs.data!.categoryChannels[`node:${id}`]!.length === 0;
  return (
    <button
      type="button"
      aria-label={muted ? 'Unmute notifications' : 'Mute notifications'}
      aria-pressed={muted}
      style={{ ...input, cursor: 'pointer' }}
      disabled={mute.isPending}
      onClick={() => mute.mutate(!muted)}
    >
      {muted ? 'Muted' : 'Mute'}
    </button>
  );
}

/**
 * 056 (FR-021/FR-027): the "you can: <level>" affordance, read from the server's effective-permission
 * preview. Authority is NEVER derived from the client role — only the API result drives it.
 */
function AccessPanel({ id }: { id: string }) {
  const ep = useEffectivePermission(id);
  if (ep.isLoading) return <div style={{ ...mono, color: theme.muted }}>checking access…</div>;
  if (ep.error || !ep.data) return null;
  return (
    <div aria-label="Your access" style={{ ...mono, color: theme.muted, marginBottom: 8 }}>
      you can: <span style={{ color: theme.accent }}>{ep.data.level}</span>
      {ep.data.explanation[0]?.reason || ep.data.explanation[0]?.kind ? (
        <span style={{ opacity: 0.7 }}>
          {' '}
          ({ep.data.explanation[0]?.reason ?? ep.data.explanation[0]?.kind})
        </span>
      ) : null}
    </div>
  );
}

/**
 * 056 (US2, FR-010): a minimal Share/Grant control. Issues a grant edge to a named subject at a chosen
 * level. The server enforces no-escalation + workspace isolation; this is purely the affordance.
 */
const LEVELS: PermissionLevel[] = ['read', 'comment', 'write', 'admin'];
function ShareControl({ id }: { id: string }) {
  const grant = useGrantAccess();
  const [subject, setSubject] = useState('');
  const [level, setLevel] = useState<PermissionLevel>('read');
  return (
    <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
      <input
        aria-label="Grant subject"
        style={{ ...input, ...mono, flex: 1 }}
        placeholder="subject id"
        value={subject}
        onChange={(e) => setSubject(e.target.value)}
      />
      <select aria-label="Grant level" style={input} value={level} onChange={(e) => setLevel(e.target.value as PermissionLevel)}>
        {LEVELS.map((l) => (
          <option key={l} value={l}>
            {l}
          </option>
        ))}
      </select>
      <button
        type="button"
        style={button}
        disabled={grant.isPending || subject === ''}
        onClick={() => grant.mutate({ nodeId: id, subject, level }, { onSuccess: () => setSubject('') })}
      >
        Share
      </button>
      {grant.error != null && <ErrorBanner error={grant.error} />}
    </div>
  );
}

/**
 * Navigable impact (US3): upstream + downstream node ids render as individually clickable items that
 * re-target the inspector hop by hop (FR-013, FR-014). Cycle members are flagged (FR-015); an explicit
 * empty state shows when there are no dependencies (FR-016). Re-targeting is single-hop, so cyclic
 * graphs never loop the UI — the user drives each hop.
 */
function ImpactPanel({ impact, onNavigate }: { impact: ImpactResult; onNavigate: (id: string) => void }) {
  const cycleMembers = new Set(impact.cycles.flat());
  const empty = impact.upstream.length === 0 && impact.downstream.length === 0;

  if (empty) {
    return (
      <div style={{ marginTop: 10 }}>
        <Empty label="No dependencies — this node has no upstream or downstream links" />
      </div>
    );
  }

  return (
    <div style={{ marginTop: 12, ...mono, color: theme.muted }}>
      <ImpactList
        title={`Upstream (${impact.upstream.length})`}
        ids={impact.upstream}
        cycleMembers={cycleMembers}
        onNavigate={onNavigate}
      />
      <ImpactList
        title={`Downstream (${impact.downstream.length})`}
        ids={impact.downstream}
        cycleMembers={cycleMembers}
        onNavigate={onNavigate}
      />
      {impact.cycles.length > 0 && (
        <div style={{ color: theme.danger, marginTop: 6 }}>
          ⚠ {impact.cycles.length} dependency cycle{impact.cycles.length > 1 ? 's' : ''} detected
        </div>
      )}
    </div>
  );
}

function ImpactList({
  title,
  ids,
  cycleMembers,
  onNavigate,
}: {
  title: string;
  ids: string[];
  cycleMembers: Set<string>;
  onNavigate: (id: string) => void;
}) {
  return (
    <div style={{ marginBottom: 8 }}>
      <div style={{ marginBottom: 4 }}>{title}</div>
      {ids.length === 0 ? (
        <div style={{ color: theme.muted, opacity: 0.6 }}>none</div>
      ) : (
        // Container scrolls so a large fan-out (hundreds of ids) stays navigable (SC-004).
        <div style={{ maxHeight: 180, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
          {ids.map((nid) => {
            const inCycle = cycleMembers.has(nid);
            return (
              <button
                key={nid}
                type="button"
                aria-label={`Go to ${nid}`}
                onClick={() => onNavigate(nid)}
                style={{
                  ...input,
                  ...mono,
                  textAlign: 'left',
                  cursor: 'pointer',
                  color: inCycle ? theme.danger : theme.accent,
                  borderColor: inCycle ? theme.danger : theme.border,
                }}
              >
                {nid}
                {inCycle ? ' ⟲ (cycle)' : ''}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
