import { isApiError, type QueryResult } from '@repo/novaflow-api-client';
import { useState } from 'react';
import { useIntl } from 'react-intl';

import { useClient } from '../lib/runtime-context';
import { button, input, theme } from '../theme';
import { EmptyState } from '../ui';

const mono = { fontFamily: 'ui-monospace, monospace', fontSize: 13 } as const;

/**
 * NovaQL console. A malformed query returns a PARSE_ERROR with line/column — this renders it inline
 * (never a crash, never a blank screen): the UI realization of the server's NEVER-500 guarantee.
 */
export function QueryConsole() {
  const client = useClient();
  const [text, setText] = useState('tasks(filter: {status: "open"})');
  const [result, setResult] = useState<QueryResult | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [running, setRunning] = useState(false);

  const run = async () => {
    setRunning(true);
    setError(null);
    try {
      setResult(await client.query(text));
    } catch (e) {
      setResult(null);
      setError(e);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div style={{ padding: 16, color: theme.text }}>
      <textarea
        aria-label="NovaQL query"
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={3}
        style={{ ...input, ...mono, width: '100%', resize: 'vertical' }}
      />
      <div style={{ marginTop: 8 }}>
        <button type="button" style={button} disabled={running} onClick={run}>
          {running ? 'Running…' : 'Run query'}
        </button>
      </div>

      {error != null && <QueryError error={error} />}
      {result && <QueryResultView result={result} />}
    </div>
  );
}

function QueryError({ error }: { error: unknown }) {
  const pos = isApiError(error) ? error.position : null;
  const code = isApiError(error) ? error.code : 'ERROR';
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div
      role="alert"
      style={{ marginTop: 12, border: `1px solid ${theme.danger}`, borderRadius: 8, padding: 12, background: 'rgba(255,107,107,0.08)' }}
    >
      <strong style={{ color: theme.danger, ...mono }}>{code}</strong>
      {pos && (
        <span style={{ color: theme.muted, marginLeft: 8, ...mono }}>
          line {pos.line}, column {pos.column}
        </span>
      )}
      <div style={{ marginTop: 6, ...mono }}>{message}</div>
    </div>
  );
}

/** A query that ran but matched nothing → "no matches", distinct from "no data yet" (FR-028). */
function NoMatches() {
  const intl = useIntl();
  return (
    <div style={{ marginTop: 12 }}>
      <EmptyState
        kind="no-matches"
        title={intl.formatMessage({ id: 'empty.query.title' })}
        body={intl.formatMessage({ id: 'empty.query.body' })}
      />
    </div>
  );
}

function QueryResultView({ result }: { result: QueryResult }) {
  if (result.kind === 'aggregate') {
    return (
      <table style={{ marginTop: 12, ...mono }}>
        <tbody>
          {result.rows.map((r) => (
            <tr key={r.group}>
              <td style={{ padding: '2px 12px 2px 0', color: theme.muted }}>{r.group}</td>
              <td>{r.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  if (result.nodes.length === 0) return <NoMatches />;
  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ color: theme.muted, fontSize: 12, marginBottom: 6 }}>{result.nodes.length} result(s)</div>
      {result.nodes.map((n) => (
        <div key={n.id} style={{ ...mono, padding: '4px 0', borderBottom: `1px solid ${theme.border}` }}>
          <span style={{ color: theme.accent }}>{n.type}</span>{' '}
          {typeof n.properties['title'] === 'string' ? n.properties['title'] : n.id}
        </div>
      ))}
    </div>
  );
}
