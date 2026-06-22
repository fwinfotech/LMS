import { useState } from 'react';

import { useNotificationPreferences, useUpdateNotificationPreferences } from '../hooks/use-notifications';
import { theme } from '../theme';
import { ErrorBanner, Loading } from './status';

/**
 * 051 notification preferences screen (US4, T043). Quiet hours (start/end UTC hour), digest hour,
 * urgent-bypass toggle, and per-category channel toggles. Saving PATCHes the preferences; an invalid
 * input (the server rejects e.g. startHour 25) surfaces as an inline banner — never a blank screen
 * (Art. IX, FR-022/026). The server is the validation authority; this is thin presentation.
 */
const CATEGORIES = ['mention', 'assignment', 'follow'] as const;
const CHANNELS = ['in_app', 'email'] as const;

function hourOrNull(v: string): number | null {
  if (v.trim() === '') return null;
  return Number(v);
}

export function NotificationPreferences() {
  const prefs = useNotificationPreferences();
  const update = useUpdateNotificationPreferences();
  const [quietStart, setQuietStart] = useState('');
  const [quietEnd, setQuietEnd] = useState('');
  const [digest, setDigest] = useState('');
  const [bypass, setBypass] = useState(true);
  const [channels, setChannels] = useState<Record<string, string[]>>({});
  const [hydrated, setHydrated] = useState(false);

  if (prefs.isLoading) return <Loading label="Loading preferences…" />;
  if (prefs.error) return <ErrorBanner error={prefs.error} />;

  // Hydrate local form state once from the loaded prefs.
  if (prefs.data && !hydrated) {
    setQuietStart(prefs.data.quietStartHour != null ? String(prefs.data.quietStartHour) : '');
    setQuietEnd(prefs.data.quietEndHour != null ? String(prefs.data.quietEndHour) : '');
    setDigest(prefs.data.digestHour != null ? String(prefs.data.digestHour) : '');
    setBypass(prefs.data.urgentBypass);
    setChannels(prefs.data.categoryChannels ?? {});
    setHydrated(true);
  }

  const toggleChannel = (category: string, channel: string) => {
    setChannels((prev) => {
      const current = prev[category] ?? ['in_app'];
      const next = current.includes(channel) ? current.filter((c) => c !== channel) : [...current, channel];
      return { ...prev, [category]: next };
    });
  };

  const save = () => {
    update.mutate({
      quietStartHour: hourOrNull(quietStart),
      quietEndHour: hourOrNull(quietEnd),
      digestHour: hourOrNull(digest),
      urgentBypass: bypass,
      categoryChannels: channels as Record<string, ('in_app' | 'email' | 'push')[]>,
    });
  };

  return (
    <div data-testid="notification-preferences" style={{ color: theme.text, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <strong>Notification preferences</strong>
      {update.error && <ErrorBanner error={update.error} />}

      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        Quiet hours start (UTC)
        <input aria-label="quietStartHour" value={quietStart} onChange={(e) => setQuietStart(e.target.value)} style={{ width: 60 }} />
      </label>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        Quiet hours end (UTC)
        <input aria-label="quietEndHour" value={quietEnd} onChange={(e) => setQuietEnd(e.target.value)} style={{ width: 60 }} />
      </label>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        Daily digest hour (UTC)
        <input aria-label="digestHour" value={digest} onChange={(e) => setDigest(e.target.value)} style={{ width: 60 }} />
      </label>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input type="checkbox" aria-label="urgentBypass" checked={bypass} onChange={(e) => setBypass(e.target.checked)} />
        Urgent notifications bypass quiet hours
      </label>

      <div>
        <div style={{ fontSize: 12, color: theme.muted, marginBottom: 4 }}>Channels per category</div>
        {CATEGORIES.map((cat) => (
          <div key={cat} style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 4 }}>
            <span style={{ width: 90 }}>{cat}</span>
            {CHANNELS.map((ch) => (
              <label key={ch} style={{ display: 'flex', gap: 4, alignItems: 'center', fontSize: 12 }}>
                <input
                  type="checkbox"
                  aria-label={`${cat}-${ch}`}
                  checked={(channels[cat] ?? ['in_app']).includes(ch)}
                  onChange={() => toggleChannel(cat, ch)}
                />
                {ch}
              </label>
            ))}
          </div>
        ))}
      </div>

      <button type="button" onClick={save} disabled={update.isPending} style={{ alignSelf: 'flex-start', cursor: 'pointer' }}>
        {update.isPending ? 'Saving…' : 'Save preferences'}
      </button>
    </div>
  );
}
