import { type WipWarning } from '@novaflow/view-blocks';

import { theme } from '../theme';

/**
 * 054 US2: thin presentation over the pure `evaluateWip` derivation. Renders one banner per over-limit
 * status, naming the status and showing current count vs configured limit (FR-015). Renders nothing when
 * there are no warnings (opt-in / silent by default). All logic lives in view-blocks; this is affordance.
 */
export function WipWarnings({ warnings }: { warnings: readonly WipWarning[] }) {
  if (warnings.length === 0) return null;
  return (
    <div role="alert" aria-label="WIP limit warning" style={{ display: 'grid', gap: 6, marginBottom: 12 }}>
      {warnings.map((w) => (
        <div
          key={w.status}
          style={{
            background: 'rgba(255, 170, 0, 0.12)',
            border: `1px solid ${theme.danger}`,
            color: theme.text,
            borderRadius: 8,
            padding: '8px 12px',
            fontSize: 13,
          }}
        >
          Over WIP limit for <strong>{w.status}</strong>: {w.count} in progress (limit {w.limit}).
        </div>
      ))}
    </div>
  );
}
