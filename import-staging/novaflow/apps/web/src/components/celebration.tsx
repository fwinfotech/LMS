import { type Celebration } from '@novaflow/view-blocks';

import { theme } from '../theme';

/**
 * 054 US3: thin, dismissible celebration over the pure `CelebrationTracker` output. Shows at most one
 * coalesced celebration per completion batch (FR-018/FR-019); the parent supplies the already-coalesced
 * celebration and the dismiss handler (which marks the key seen so it never reappears on refresh).
 * Renders nothing when there is no active celebration.
 */
export function CelebrationBanner({ celebration, onDismiss }: { celebration: Celebration | null; onDismiss: () => void }) {
  if (!celebration) return null;
  const label = celebration.count === 1 ? 'Task complete!' : `${celebration.count} tasks complete!`;
  return (
    <div
      role="status"
      aria-label="celebration"
      style={{
        background: 'rgba(0, 200, 120, 0.14)',
        border: `1px solid ${theme.success}`,
        color: theme.text,
        borderRadius: 8,
        padding: '8px 12px',
        marginBottom: 12,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        fontSize: 13,
      }}
    >
      <span>🎉 {label} Nice work.</span>
      <button
        type="button"
        aria-label="dismiss celebration"
        onClick={onDismiss}
        style={{ background: 'transparent', color: theme.muted, border: 'none', cursor: 'pointer', fontSize: 16, lineHeight: 1 }}
      >
        ×
      </button>
    </div>
  );
}
