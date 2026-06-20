import { useState } from 'react';

import { useCreateEdge } from '../hooks/use-edge';
import { useSession } from '../lib/runtime-context';
import { button, input, theme } from '../theme';
import { ErrorBanner } from './status';

/**
 * Selectable edge types. Mirrors `SYSTEM_EDGE_TYPES` in `@novaflow/graph-core`, kept inline here so
 * the browser bundle never pulls the server's `pg`-bound graph-core package (browser-safe boundary).
 */
const EDGE_TYPES = [
  'depends_on',
  'blocks',
  'informs',
  'created_by',
  'part_of',
  'mentions',
  'assigned_to',
  'child_of',
  'relates_to',
] as const;

/** Roles at or above `member` may create edges (mirrors `edge:create` MIN_ROLE; server still enforces). */
const EDGE_CREATE_ROLES = new Set(['member', 'org_admin', 'org_owner', 'super_admin']);

const mono = { fontFamily: 'ui-monospace, monospace', fontSize: 12 } as const;

export interface LinkEdgeProps {
  /** The viewed node the edge originates from. */
  from: string;
  /** Notified after a successful create so the inspector can refresh. */
  onLinked?: () => void;
}

/**
 * Link/relate affordance (FR-007–FR-012): from the viewed node, pick a target node id and an edge
 * type, then create the edge through the offline-queued, idempotent create path. Hidden when the
 * session role lacks edge-create permission (UI affordance only; the server is the sole authority).
 */
export function LinkEdge({ from, onLinked }: LinkEdgeProps) {
  const role = useSession((s) => s.auth?.role ?? 'guest');
  const create = useCreateEdge();
  const [to, setTo] = useState('');
  const [type, setType] = useState('');
  const [validation, setValidation] = useState<string | null>(null);

  // Affordance is client-side only: hide it when the role can't create edges (FR-011).
  if (!EDGE_CREATE_ROLES.has(role)) return null;

  const submit = () => {
    const target = to.trim();
    if (!target || !type) {
      setValidation('Select a target node and an edge type');
      return;
    }
    setValidation(null);
    create.mutate(
      { from, to: target, type },
      {
        onSuccess: () => {
          setTo('');
          setType('');
          onLinked?.();
        },
      },
    );
  };

  return (
    <div style={{ marginTop: 12, borderTop: `1px solid ${theme.border}`, paddingTop: 12 }}>
      <div style={{ fontSize: 13, marginBottom: 8, color: theme.muted }}>Link to another node</div>
      <div style={{ display: 'flex', gap: 8 }}>
        <input
          aria-label="Target node id"
          style={{ ...input, ...mono, flex: 1 }}
          placeholder="target node id"
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
        <select aria-label="Edge type" style={input} value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">type…</option>
          {EDGE_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <button type="button" style={button} disabled={create.isPending} onClick={submit}>
          Link
        </button>
      </div>
      {validation && (
        <div role="status" style={{ color: theme.danger, fontSize: 12, marginTop: 4 }}>
          {validation}
        </div>
      )}
      {create.error != null && <ErrorBanner error={create.error} />}
    </div>
  );
}
