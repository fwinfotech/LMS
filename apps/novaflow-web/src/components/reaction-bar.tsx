import { useReactions, useReactionToggle } from '../hooks/use-reactions';
import { useSession } from '../lib/runtime-context';
import { input, theme } from '../theme';
import { ErrorBanner } from './status';

/** A small palette of quick reactions. Any single emoji is valid server-side (no allow-list, v1). */
const QUICK = ['👍', '❤️', '🎉', '😄', '👀'] as const;

/**
 * Grouped emoji reactions on a target (050 US4). Shows each emoji with its count; a chip the requester
 * is part of is highlighted and toggling it removes the reaction (add-wins observed-remove on the
 * server). A quick-pick row adds a new reaction. Failures render inline (Art. IX).
 */
export function ReactionBar({ nodeId }: { nodeId: string }) {
  const me = useSession((s) => s.auth?.accountId ?? null);
  const reactions = useReactions(nodeId);
  const toggle = useReactionToggle(nodeId);

  const groups = reactions.data ?? [];

  return (
    <div data-testid="reaction-bar" style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
      {groups.map((g) => {
        const mine = me != null && g.reactors.includes(me);
        return (
          <button
            key={g.emoji}
            type="button"
            aria-label={`${g.emoji} ${g.count}${mine ? ' (yours)' : ''}`}
            aria-pressed={mine}
            style={{
              ...input,
              cursor: 'pointer',
              borderColor: mine ? theme.text : theme.border,
              fontWeight: mine ? 700 : 400,
            }}
            disabled={toggle.isPending}
            onClick={() => toggle.mutate({ emoji: g.emoji, add: !mine })}
          >
            {g.emoji} {g.count}
          </button>
        );
      })}
      <span style={{ color: theme.muted, fontSize: 12 }}>·</span>
      {QUICK.map((emoji) => (
        <button
          key={`add-${emoji}`}
          type="button"
          aria-label={`React ${emoji}`}
          style={{ ...input, cursor: 'pointer' }}
          disabled={toggle.isPending}
          onClick={() => toggle.mutate({ emoji, add: true })}
        >
          {emoji}
        </button>
      ))}
      {toggle.error != null && <ErrorBanner error={toggle.error} />}
    </div>
  );
}
