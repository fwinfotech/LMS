import { nativeStyles, nativeTheme } from '@repo/ui-native';
import { Pressable, Text, View } from 'react-native';

import { formatBytes } from '../lib/offline/format';
import { useDownloads } from '../providers/DownloadProvider';

/**
 * Per-lesson download control (050, T060). Renders the explicit states — not-started → progress →
 * "Available offline" → failed/retry → stale/revalidate — and NEVER shows a partial/failed lesson as
 * available (INV-1). Light/dark via @repo/ui-native; accessible labels (Art. XVI/XIX).
 */
export const DownloadControl = ({
  courseId,
  lessonId,
  theme = 'light',
}: {
  courseId: string;
  lessonId: string;
  theme?: 'light' | 'dark';
}) => {
  const c = nativeTheme(theme);
  const s = nativeStyles(theme);
  const { find, canPlay, download, retry, revalidate } = useDownloads();
  const lesson = find(lessonId);

  // Not started.
  if (lesson === undefined) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Download for offline"
        style={s.buttonPrimary}
        onPress={() => void download(courseId, lessonId)}
      >
        <Text style={s.buttonPrimaryLabel}>Download for offline</Text>
      </Pressable>
    );
  }

  // Stale → revalidate (INV-6): a 30-day-lapsed or link-expired paid download must be revalidated.
  if (lesson.state === 'stale' || (lesson.state === 'available' && !canPlay(lessonId))) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Revalidate download"
        style={[s.buttonPrimary, { backgroundColor: c.warn }]}
        onPress={() => void revalidate(courseId, lessonId)}
      >
        <Text style={s.buttonPrimaryLabel}>Revalidate to play offline</Text>
      </Pressable>
    );
  }

  // Available offline (only when truly playable).
  if (lesson.state === 'available' && canPlay(lessonId)) {
    return (
      <View
        accessibilityRole="text"
        accessibilityLabel="Available offline"
        style={[s.buttonPrimary, { backgroundColor: c.success }]}
      >
        <Text style={s.buttonPrimaryLabel}>✓ Available offline · {formatBytes(lesson.bytes)}</Text>
      </View>
    );
  }

  // Failed → retry (never shown as available).
  if (lesson.state === 'failed') {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Retry download"
        style={[s.buttonPrimary, { backgroundColor: c.danger }]}
        onPress={() => void retry(lessonId)}
      >
        <Text style={s.buttonPrimaryLabel}>Download failed · Retry</Text>
      </Pressable>
    );
  }

  // Downloading — show item progress.
  const done = lesson.items.filter((i) => i.state === 'available').length;
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={`Downloading ${done} of ${lesson.items.length}`}
      style={[
        s.buttonPrimary,
        { backgroundColor: c.surface2, borderColor: c.border, borderWidth: 1 },
      ]}
    >
      <Text style={{ color: c.muted, fontWeight: '700' }}>
        Downloading… {done}/{lesson.items.length}
      </Text>
    </View>
  );
};
