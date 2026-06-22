import type { EffectivePermission } from '@repo/novaflow-api-client';
import { useState } from 'react';

import { useClient } from '../../lib/runtime-context';
import { button, input, theme } from '../../theme';
import { ErrorBanner } from '../status';

/**
 * Effective-permission preview panel (057 US7, FR-040). Given a node + subject it shows the computed
 * effective level + the explanation, reusing 056's API; the preview matches enforcement. Errors → banner.
 */
export function PermissionPreviewPanel() {
  const client = useClient();
  const [nodeId, setNodeId] = useState('');
  const [subject, setSubject] = useState('');
  const [result, setResult] = useState<EffectivePermission | null>(null);
  const [error, setError] = useState<unknown>(null);

  const run = async (): Promise<void> => {
    setError(null);
    try {
      setResult(await client.effectivePermission(nodeId, subject || undefined));
    } catch (err) {
      setResult(null);
      setError(err);
    }
  };

  return (
    <div style={{ padding: 16 }}>
      <h3 style={{ fontSize: 16, marginBottom: 12 }}>Effective-permission preview</h3>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <input aria-label="Node id" style={input} placeholder="node id" value={nodeId} onChange={(e) => setNodeId(e.target.value)} />
        <input aria-label="Subject (account id)" style={input} placeholder="subject (optional)" value={subject} onChange={(e) => setSubject(e.target.value)} />
        <button type="button" style={button} disabled={nodeId === ''} onClick={() => void run()}>
          Preview
        </button>
      </div>
      {error != null && <ErrorBanner error={error} />}
      {result && (
        <div role="status" style={{ color: theme.text, fontSize: 13 }}>
          <p>
            Level: <strong>{result.level}</strong>
          </p>
          <pre style={{ color: theme.muted, whiteSpace: 'pre-wrap' }}>{JSON.stringify(result.explanation, null, 2)}</pre>
        </div>
      )}
    </div>
  );
}
