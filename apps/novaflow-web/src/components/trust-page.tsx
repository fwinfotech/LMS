import { useAuditHead, useVerifyAudit } from '../hooks/use-audit';
import { button, theme } from '../theme';
import { ErrorBanner, Loading } from './status';

const mono = { fontFamily: 'ui-monospace, monospace', fontSize: 12 } as const;

/**
 * Trust / status page (042 US4). Shows the audit-chain head-hash, entry count, and an on-demand
 * verification result. A clean chain shows "chain verified"; a forged row shows "verification failed
 * at entry N" (FR-019). An empty workspace shows "no entries yet". An authz error renders a banner,
 * never a blank screen (Art. IX). The head-hash is independently re-derivable from the exported entry
 * list (FR-020).
 */
export function TrustPage() {
  const head = useAuditHead();
  const verify = useVerifyAudit();

  return (
    <div style={{ padding: 16, color: theme.text, maxWidth: 720 }}>
      <h2 style={{ fontSize: 18, marginBottom: 12 }}>Trust &amp; integrity</h2>

      {head.isLoading && <Loading label="Loading chain head…" />}
      {head.error != null && <ErrorBanner error={head.error} />}

      {head.data && (
        <div style={{ border: `1px solid ${theme.border}`, borderRadius: 8, padding: 16, background: theme.panel }}>
          <div style={{ marginBottom: 8 }}>
            <span style={{ color: theme.muted }}>Entries: </span>
            <strong>{head.data.count}</strong>
          </div>
          {head.data.count === 0 ? (
            <div style={{ color: theme.muted }}>No entries yet — the chain is trivially verified.</div>
          ) : (
            <div style={{ marginBottom: 8 }}>
              <span style={{ color: theme.muted }}>Head hash: </span>
              <code style={{ ...mono, wordBreak: 'break-all' }}>{head.data.headHash}</code>
            </div>
          )}

          <button
            type="button"
            style={{ ...button, marginTop: 8 }}
            disabled={verify.isPending}
            onClick={() => verify.mutate()}
          >
            {verify.isPending ? 'Verifying…' : 'Verify chain'}
          </button>

          {verify.error != null && <ErrorBanner error={verify.error} />}

          {verify.data && (
            <div
              role="status"
              style={{
                marginTop: 12,
                padding: 12,
                borderRadius: 8,
                color: verify.data.ok ? theme.success : theme.danger,
                border: `1px solid ${verify.data.ok ? theme.success : theme.danger}`,
              }}
            >
              {verify.data.ok
                ? 'Chain verified — no tampering detected.'
                : `Verification failed at entry ${verify.data.brokenAt}.`}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
