import { Button, Card, PageHeader } from '@repo/ui-web';
import type { ReactNode } from 'react';
import { useEffect, useMemo, useState } from 'react';

import {
  NOTIFICATION_CHANNELS,
  type NotificationCategory,
  type NotificationChannel,
  type PreferenceMatrixRow,
  type PreferenceUpdate,
  useNotificationPreferences,
  useUpdateNotificationPreferences,
} from '../../lib/api-hooks';

/** Member-friendly category labels + a one-line description (033 categories). */
const CATEGORY_META: Record<NotificationCategory, { label: string; hint: string }> = {
  security_account: { label: 'Security & account', hint: 'Sign-in, password and account changes' },
  certificates_grades: {
    label: 'Certificates & grades',
    hint: 'Graded work and issued certificates',
  },
  enrollment_deadlines: {
    label: 'Enrollment & deadlines',
    hint: 'Enrollments and due-date reminders',
  },
  announcements: { label: 'Announcements', hint: 'Org and course announcements' },
  badges: { label: 'Badges', hint: 'Badges you earn' },
  social: { label: 'Social', hint: 'Replies, mentions and activity' },
  promotional: { label: 'Promotional', hint: 'Tips, offers and product news' },
};

const CHANNEL_LABELS: Record<NotificationChannel, string> = {
  email: 'Email',
  push: 'Push',
};

/** A `category:channel` cell key for the local enabled-state map. */
const cellKey = (category: string, channel: string): string => `${category}:${channel}`;

/**
 * Per-channel toggle. REQUIRED categories render as an always-on, DISABLED switch — they cannot be muted
 * (the server returns 409, so the UI never offers the action). Optional categories are interactive.
 */
const ChannelToggle = ({
  category,
  channel,
  enabled,
  required,
  onChange,
}: {
  category: NotificationCategory;
  channel: NotificationChannel;
  enabled: boolean;
  required: boolean;
  onChange: (next: boolean) => void;
}): ReactNode => {
  const label = `${CHANNEL_LABELS[channel]} — ${CATEGORY_META[category].label}`;
  return (
    <label
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        opacity: required ? 0.65 : 1,
        cursor: required ? 'not-allowed' : 'pointer',
      }}
    >
      <input
        type="checkbox"
        role="switch"
        checked={enabled}
        disabled={required}
        aria-label={label}
        aria-checked={enabled}
        onChange={(e) => onChange(e.target.checked)}
        style={{ width: 18, height: 18, accentColor: 'var(--primary)' }}
      />
      <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>
        {CHANNEL_LABELS[channel]}
        {required ? ' (always on)' : ''}
      </span>
    </label>
  );
};

const CategoryCard = ({
  category,
  required,
  rows,
  stateOf,
  onToggle,
}: {
  category: NotificationCategory;
  required: boolean;
  rows: PreferenceMatrixRow[];
  stateOf: (channel: NotificationChannel) => boolean;
  onToggle: (channel: NotificationChannel, next: boolean) => void;
}): ReactNode => {
  const meta = CATEGORY_META[category];
  // Order channels by the canonical list so the matrix columns line up across categories.
  const byChannel = new Map(rows.map((r) => [r.channel, r]));
  return (
    <Card>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 14, fontWeight: 800 }}>{meta.label}</div>
          <div style={{ fontSize: 12, color: 'var(--faint)', marginTop: 2 }}>
            {required ? `${meta.hint} · required` : meta.hint}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 18, alignItems: 'center' }}>
          {NOTIFICATION_CHANNELS.filter((c) => byChannel.has(c)).map((channel) => (
            <ChannelToggle
              key={channel}
              category={category}
              channel={channel}
              required={required}
              enabled={stateOf(channel)}
              onChange={(next) => onToggle(channel, next)}
            />
          ))}
        </div>
      </div>
    </Card>
  );
};

/**
 * Notification preferences (033). A per-category × per-contact-channel (email/push) toggle matrix.
 * REQUIRED categories (security_account, certificates_grades, enrollment_deadlines, announcements) are
 * always-on + disabled — they can never be muted, so the UI never lets the user try (the server would
 * 409). In-app delivery is always on and not shown here. Save PUTs ONLY the optional, changed pairs.
 */
export const NotificationPreferences = (): ReactNode => {
  const { data, isLoading, isError } = useNotificationPreferences();
  const save = useUpdateNotificationPreferences();

  const rows = useMemo(() => data?.items ?? [], [data]);

  // Local enabled-state for the editable (optional) cells; server is the source of truth on (re)load.
  const [draft, setDraft] = useState<Record<string, boolean>>({});
  useEffect(() => {
    const next: Record<string, boolean> = {};
    for (const r of rows) {
      if (!r.required) next[cellKey(r.category, r.channel)] = r.enabled;
    }
    setDraft(next);
  }, [rows]);

  // Group rows by category, preserving the server's required-first ordering.
  const grouped = useMemo(() => {
    const order: NotificationCategory[] = [];
    const byCategory = new Map<NotificationCategory, PreferenceMatrixRow[]>();
    for (const r of rows) {
      if (!byCategory.has(r.category)) {
        byCategory.set(r.category, []);
        order.push(r.category);
      }
      byCategory.get(r.category)!.push(r);
    }
    return order.map((category) => ({
      category,
      required: byCategory.get(category)!.every((r) => r.required),
      rows: byCategory.get(category)!,
    }));
  }, [rows]);

  // Only OPTIONAL pairs that changed from the server snapshot are sent (required pairs would 409).
  const changedPairs = useMemo<PreferenceUpdate[]>(() => {
    const out: PreferenceUpdate[] = [];
    for (const r of rows) {
      if (r.required) continue;
      const local = draft[cellKey(r.category, r.channel)];
      if (local !== undefined && local !== r.enabled) {
        out.push({ category: r.category, channel: r.channel, enabled: local });
      }
    }
    return out;
  }, [rows, draft]);

  const dirty = changedPairs.length > 0;

  return (
    <div>
      <PageHeader
        eyebrow="Settings"
        title="Notification preferences"
        actions={
          <Button
            disabled={!dirty}
            loading={save.isPending}
            onClick={() => save.mutate(changedPairs)}
          >
            Save changes
          </Button>
        }
      />

      <p style={{ color: 'var(--muted)', fontSize: 13, marginTop: 0, marginBottom: 16 }}>
        Choose which emails and push notifications you receive. Required service messages and your
        in-app notifications are always on.
      </p>

      {isLoading ? <p style={{ color: 'var(--muted)' }}>Loading…</p> : null}
      {isError ? <p role="alert">Couldn’t load your preferences.</p> : null}
      {save.isError ? (
        <p role="alert" style={{ color: 'var(--danger)', fontSize: 13 }}>
          Couldn’t save your changes. Please try again.
        </p>
      ) : null}

      {!isLoading && !isError ? (
        <div style={{ display: 'grid', gap: 8 }}>
          {grouped.map((g) => (
            <CategoryCard
              key={g.category}
              category={g.category}
              required={g.required}
              rows={g.rows}
              stateOf={(channel) =>
                g.required ? true : (draft[cellKey(g.category, channel)] ?? true)
              }
              onToggle={(channel, next) =>
                setDraft((prev) => ({ ...prev, [cellKey(g.category, channel)]: next }))
              }
            />
          ))}
        </div>
      ) : null}
    </div>
  );
};
