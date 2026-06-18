import type { CreateNodeInput } from '@novaflow/api-client';
import { useState } from 'react';

import { useCreateNode, useDeleteNode, useImpact, useNode, useUpdateNode } from '../hooks/use-node';
import { button, input, theme } from '../theme';
import { ErrorBanner, Loading } from './status';

const TYPES = ['Task', 'Epic', 'Doc', 'Goal', 'Person', 'Team'];
const mono = { fontFamily: 'ui-monospace, monospace', fontSize: 12 } as const;

/** Create a node, then inspect/edit/delete it and view its impact — the node CRUD surface. */
export function NodeInspector() {
  const [id, setId] = useState('');
  const [type, setType] = useState('Task');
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
        {id !== '' && <NodePanel id={id} onDeleted={() => setId('')} />}
      </section>
    </div>
  );
}

function NodePanel({ id, onDeleted }: { id: string; onDeleted: () => void }) {
  const node = useNode(id);
  const impact = useImpact(id);
  const update = useUpdateNode();
  const del = useDeleteNode();
  const [draft, setDraft] = useState<string | null>(null);
  const [jsonError, setJsonError] = useState<string | null>(null);

  if (node.isLoading) return <Loading />;
  if (node.error) return <ErrorBanner error={node.error} />;
  if (!node.data) return null;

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
      {impact.data && (
        <div style={{ ...mono, color: theme.muted, marginTop: 10 }}>
          impact — upstream {impact.data.upstream.length}, downstream {impact.data.downstream.length}
          {impact.data.cycles.length > 0 ? `, cycles ${impact.data.cycles.length}` : ''}
        </div>
      )}
    </div>
  );
}
