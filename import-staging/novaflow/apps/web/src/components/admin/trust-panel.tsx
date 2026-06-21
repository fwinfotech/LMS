import { buildAuditVerifyView } from '@novaflow/view-blocks';

import { useVerifyAudit } from '../../hooks/use-admin';
import { button, theme } from '../../theme';
import { ErrorBanner } from '../status';

/**
 * Trust panel (057 US7, FR-037). Triggers audit-chain verification (reuses 042) and shows ok / brokenAt.
 * Errors render a banner (Art. IX).
 */
export function TrustPanel() {
  const verify = useVerifyAudit();
  const view = verify.data ? buildAuditVerifyView(verify.data) : null;
  return (
    <div style={{ padding: 16 }}>
      <h3 style={{ fontSize: 16, marginBottom: 12 }}>Audit chain verification</h3>
      <button type="button" style={button} disabled={verify.isPending} onClick={() => verify.mutate()}>
        {verify.isPending ? 'Verifying…' : 'Verify chain'}
      </button>
      {verify.error != null && <ErrorBanner error={verify.error} />}
      {view && (
        <p role="status" style={{ marginTop: 12, color: view.ok ? theme.text : theme.muted }}>
          {view.label}
        </p>
      )}
    </div>
  );
}
