import { useState } from 'react';

import {
  useCreateRetentionRule,
  useDsarExport,
  useErase,
  useLegalHolds,
  usePlaceLegalHold,
  useReleaseLegalHold,
  useRetentionRules,
} from '../../hooks/use-admin';
import { button, input, theme } from '../../theme';
import { Empty, ErrorBanner, Loading } from '../status';

const cell: React.CSSProperties = { padding: '4px 8px', borderTop: `1px solid ${theme.border}` };

/**
 * Compliance panel (057 US7, FR-037/FR-026). DSAR export, erasure (double-confirm via a checkbox),
 * retention rules (create + list), and legal holds (place/release). Every action drives the real,
 * server-enforced routes; errors render a banner (Art. IX). Erasure requires an explicit confirm.
 */
export function CompliancePanel() {
  const rules = useRetentionRules();
  const holds = useLegalHolds();
  const createRule = useCreateRetentionRule();
  const placeHold = usePlaceLegalHold();
  const releaseHold = useReleaseLegalHold();
  const erase = useErase();
  const dsar = useDsarExport();

  const [subjectId, setSubjectId] = useState('');
  const [confirmErase, setConfirmErase] = useState(false);
  const [ruleName, setRuleName] = useState('');
  const [ruleScope, setRuleScope] = useState('tasks(filter: {status: "done"})');
  const [ruleDays, setRuleDays] = useState('365');
  const [holdName, setHoldName] = useState('');
  const [holdSubject, setHoldSubject] = useState('');

  return (
    <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 24 }}>
      <section>
        <h3 style={{ fontSize: 16, marginBottom: 12 }}>Subject data (DSAR / erasure)</h3>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <input aria-label="Subject id" style={input} placeholder="subject id" value={subjectId} onChange={(e) => setSubjectId(e.target.value)} />
          <button type="button" style={button} disabled={subjectId === '' || dsar.isPending} onClick={() => dsar.mutate(subjectId)}>
            Export (DSAR)
          </button>
          <label style={{ color: theme.muted, fontSize: 13 }}>
            <input type="checkbox" checked={confirmErase} onChange={(e) => setConfirmErase(e.target.checked)} /> confirm erasure
          </label>
          <button type="button" style={button} disabled={subjectId === '' || !confirmErase || erase.isPending} onClick={() => erase.mutate(subjectId)}>
            Erase (irreversible)
          </button>
        </div>
        {dsar.error != null && <ErrorBanner error={dsar.error} />}
        {erase.error != null && <ErrorBanner error={erase.error} />}
      </section>

      <section>
        <h3 style={{ fontSize: 16, marginBottom: 12 }}>Retention rules</h3>
        <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
          <input aria-label="Rule name" style={input} placeholder="name" value={ruleName} onChange={(e) => setRuleName(e.target.value)} />
          <input aria-label="Scope query" style={{ ...input, minWidth: 260 }} value={ruleScope} onChange={(e) => setRuleScope(e.target.value)} />
          <input aria-label="Age in days" style={{ ...input, width: 80 }} value={ruleDays} onChange={(e) => setRuleDays(e.target.value)} />
          <button
            type="button"
            style={button}
            disabled={ruleName === '' || createRule.isPending}
            onClick={() => createRule.mutate({ name: ruleName, scopeQuery: ruleScope, ageSeconds: Number(ruleDays) * 86400 })}
          >
            Add rule
          </button>
        </div>
        {createRule.error != null && <ErrorBanner error={createRule.error} />}
        {rules.isLoading && <Loading label="Loading rules…" />}
        {rules.error != null && <ErrorBanner error={rules.error} />}
        {rules.data && rules.data.length === 0 && <Empty label="No retention rules." />}
        {rules.data && rules.data.length > 0 && (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ color: theme.muted, textAlign: 'left' }}>
                <th style={cell}>name</th>
                <th style={cell}>scope</th>
                <th style={cell}>status</th>
              </tr>
            </thead>
            <tbody>
              {rules.data.map((r) => (
                <tr key={r.id}>
                  <td style={cell}>{r.name}</td>
                  <td style={cell}>{r.scopeQuery}</td>
                  <td style={cell}>{r.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section>
        <h3 style={{ fontSize: 16, marginBottom: 12 }}>Legal holds</h3>
        <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
          <input aria-label="Hold name" style={input} placeholder="name" value={holdName} onChange={(e) => setHoldName(e.target.value)} />
          <input aria-label="Hold subject id" style={input} placeholder="subject id (optional)" value={holdSubject} onChange={(e) => setHoldSubject(e.target.value)} />
          <button
            type="button"
            style={button}
            disabled={holdName === '' || placeHold.isPending}
            onClick={() => placeHold.mutate({ name: holdName, ...(holdSubject ? { subjectId: holdSubject } : {}) })}
          >
            Place hold
          </button>
        </div>
        {placeHold.error != null && <ErrorBanner error={placeHold.error} />}
        {releaseHold.error != null && <ErrorBanner error={releaseHold.error} />}
        {holds.isLoading && <Loading label="Loading holds…" />}
        {holds.error != null && <ErrorBanner error={holds.error} />}
        {holds.data && holds.data.length === 0 && <Empty label="No legal holds." />}
        {holds.data && holds.data.length > 0 && (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ color: theme.muted, textAlign: 'left' }}>
                <th style={cell}>name</th>
                <th style={cell}>status</th>
                <th style={cell} />
              </tr>
            </thead>
            <tbody>
              {holds.data.map((hold) => (
                <tr key={hold.id}>
                  <td style={cell}>{hold.name}</td>
                  <td style={cell}>{hold.status}</td>
                  <td style={cell}>
                    {hold.status === 'active' && (
                      <button type="button" style={button} disabled={releaseHold.isPending} onClick={() => releaseHold.mutate(hold.id)}>
                        Release
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
