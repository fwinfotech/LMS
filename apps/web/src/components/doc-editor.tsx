import { useEffect, useRef, useState } from 'react';

import { DocSession } from '../lib/doc-sync';
import { useClient } from '../lib/runtime-context';
import { button, input, theme } from '../theme';
import { ErrorBanner } from './status';

const mono = { fontFamily: 'ui-monospace, monospace', fontSize: 13 } as const;

/**
 * Collaborative text-document editor over the REST op endpoints (PRD §6.2). Local edits diff into Yjs
 * ops and commit; a poll pulls remote ops and merges (converges). Live WebSocket presence/awareness is
 * deferred (backend ws server not built) — this is poll-based near-realtime over HTTP.
 */
export function DocEditor() {
  const client = useClient();
  const [docId, setDocId] = useState('');
  const [openId, setOpenId] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState<unknown>(null);
  const sessionRef = useRef<DocSession | null>(null);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const [clientId] = useState(() => `web-${Math.random().toString(36).slice(2, 8)}`);

  const open = async (): Promise<void> => {
    setError(null);
    try {
      const session = new DocSession(client, docId, clientId);
      sessionRef.current = session;
      setText(await session.load());
      setOpenId(docId);
    } catch (e) {
      setError(e);
    }
  };

  // Poll for remote ops; don't clobber the textarea while the user is actively typing in it.
  useEffect(() => {
    if (!openId) return;
    const id = setInterval(() => {
      const s = sessionRef.current;
      if (!s) return;
      void s
        .pull()
        .then((merged) => {
          if (document.activeElement !== taRef.current) setText(merged);
        })
        .catch(() => {});
    }, 1500);
    return () => clearInterval(id);
  }, [openId]);

  const onChange = (next: string): void => {
    setText(next);
    const s = sessionRef.current;
    if (s) void s.setText(next).catch((e: unknown) => setError(e));
  };

  return (
    <div style={{ padding: 16, color: theme.text }}>
      <div style={{ display: 'flex', gap: 8 }}>
        <input
          aria-label="Document id"
          style={{ ...input, ...mono, flex: 1 }}
          placeholder="document id"
          value={docId}
          onChange={(e) => setDocId(e.target.value)}
        />
        <button type="button" style={button} disabled={!docId} onClick={open}>
          Open
        </button>
      </div>
      {error != null && <ErrorBanner error={error} />}
      {openId !== '' && (
        <div style={{ marginTop: 12 }}>
          <div style={{ color: theme.muted, fontSize: 12, marginBottom: 4 }}>editing {openId} as {clientId}</div>
          <textarea
            ref={taRef}
            aria-label="Document body"
            value={text}
            onChange={(e) => onChange(e.target.value)}
            rows={14}
            style={{ ...input, width: '100%', resize: 'vertical', lineHeight: 1.5 }}
          />
        </div>
      )}
    </div>
  );
}
