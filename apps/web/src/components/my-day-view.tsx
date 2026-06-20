import {
  type Celebration,
  CelebrationTracker,
  evaluateWip,
  myDay,
  type MyDaySections,
  type ViewNode,
} from '@novaflow/view-blocks';
import { useEffect, useRef, useState } from 'react';
import { useIntl } from 'react-intl';

import { useNodes } from '../hooks/use-nodes';
import { useWipLimits } from '../hooks/use-time-tracking';
import { useSession } from '../lib/runtime-context';
import { card, theme } from '../theme';
import { EmptyState } from '../ui';
import { CelebrationBanner } from './celebration';
import { ErrorBanner, Loading } from './status';
import { WipWarnings } from './wip-warning';

const title = (n: ViewNode): string => (typeof n.properties['title'] === 'string' ? n.properties['title'] : '(untitled)');

const SECTIONS: Array<{ key: keyof MyDaySections; label: string; color: string }> = [
  { key: 'overdue', label: 'Overdue', color: theme.danger },
  { key: 'today', label: 'Today', color: theme.accent },
  { key: 'upcoming', label: 'Upcoming', color: theme.muted },
  { key: 'noDate', label: 'No date', color: theme.muted },
];

/**
 * "My Day": tasks bucketed by due date (PRD §16), now also productivity-aware (054). The WIP warning
 * (US2) and completion celebration (US3) are PURE derivations from view-blocks over the already-fetched
 * task set — no extra round-trip — so they react to status changes without a page reload (FR-017).
 */
export function MyDayView() {
  const { data, isLoading, error } = useNodes('tasks');
  const { data: wipConfig } = useWipLimits();
  const ownerId = useSession((s) => s.auth?.accountId ?? null);
  const intl = useIntl();

  // One celebration tracker across renders; diffs each task set for genuine open→done transitions and
  // coalesces a batch into one celebration (FR-018/FR-019). Survives re-render; suppresses re-fires.
  const trackerRef = useRef<CelebrationTracker | null>(null);
  if (!trackerRef.current) trackerRef.current = new CelebrationTracker();
  const [celebration, setCelebration] = useState<Celebration | null>(null);

  useEffect(() => {
    if (!data) return;
    const fresh = trackerRef.current!.observe(data);
    if (fresh) setCelebration(fresh);
  }, [data]);

  if (isLoading) return <Loading label={intl.formatMessage({ id: 'state.loading' })} />;
  if (error) return <ErrorBanner error={error} />;

  const tasks = data ?? [];
  const sections = myDay(tasks, Date.now());
  const warnings =
    ownerId && wipConfig ? evaluateWip(tasks, ownerId, { limits: wipConfig.wipLimits }) : [];

  const dismiss = (): void => {
    if (celebration) trackerRef.current!.dismiss(celebration.key);
    setCelebration(null);
  };

  const isEmpty = tasks.length === 0;
  if (isEmpty)
    return (
      <div style={{ padding: 16 }}>
        <EmptyState
          kind="no-data"
          title={intl.formatMessage({ id: 'empty.myDay.title' })}
          body={intl.formatMessage({ id: 'empty.myDay.body' })}
        />
      </div>
    );

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <CelebrationBanner celebration={celebration} onDismiss={dismiss} />
      <WipWarnings warnings={warnings} />
      {SECTIONS.map(({ key, label, color }) => (
        <section key={key}>
          <h4 style={{ color, fontSize: 13, margin: '0 0 6px' }}>
            {label} <span style={{ color: theme.muted }}>{sections[key].length}</span>
          </h4>
          {sections[key].length === 0 ? (
            <div style={{ color: theme.muted, fontSize: 12 }}>—</div>
          ) : (
            sections[key].map((n) => (
              <article key={n.id} style={card}>
                {title(n)}
              </article>
            ))
          )}
        </section>
      ))}
    </div>
  );
}
