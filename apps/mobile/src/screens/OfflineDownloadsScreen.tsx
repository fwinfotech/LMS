import { nativeStyles, nativeTheme } from '@repo/ui-native';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { formatBytes } from '../lib/offline/format';
import { useDownloads } from '../providers/DownloadProvider';

/**
 * Offline / Downloads screen (050, T062). Shows per-download size + total used + remaining budget, a
 * learner-driven remove (never automatic — INV-5), the storage-full prompt, and a stale → revalidate
 * action (INV-6). Wired to `DownloadProvider.storage()/remove()/revalidate()`. Light/dark, accessible.
 */
export const OfflineDownloadsScreen = ({ theme = 'light' }: { theme?: 'light' | 'dark' }) => {
  const c = nativeTheme(theme);
  const s = nativeStyles(theme);
  const { downloads, storage, remove, revalidate, canPlay } = useDownloads();
  const usage = storage();
  const full = usage.remaining <= 0;

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 14 }}>
      <Text style={s.sectionTitle}>Storage</Text>
      <View style={[s.card, { gap: 6 }]}>
        <Text style={s.rowTitle} accessibilityLabel={`Total used ${formatBytes(usage.total)}`}>
          {formatBytes(usage.total)} used · {formatBytes(usage.budget)} budget
        </Text>
        <Text style={{ color: c.muted, fontSize: 13 }}>
          {formatBytes(Math.max(0, usage.remaining))} remaining
        </Text>
        {full ? (
          <Text
            accessibilityRole="alert"
            style={{ color: c.danger, fontSize: 13, fontWeight: '700' }}
          >
            Storage full — remove a download below to free space before downloading more.
          </Text>
        ) : null}
      </View>

      <Text style={s.sectionTitle}>Downloads</Text>
      {downloads.length === 0 ? (
        <Text style={{ color: c.muted, fontSize: 13 }}>No offline downloads yet.</Text>
      ) : (
        downloads.map((l) => {
          const stale = l.state === 'stale' || (l.state === 'available' && !canPlay(l.lessonId));
          return (
            <View key={l.lessonId} style={[s.card, { gap: 10 }]}>
              <Text style={s.rowTitle}>Lesson {l.lessonId}</Text>
              <Text style={{ color: c.muted, fontSize: 13 }}>
                {formatBytes(l.bytes)} ·{' '}
                {stale
                  ? 'Needs revalidation'
                  : l.state === 'available'
                    ? 'Available offline'
                    : l.state}
              </Text>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                {stale ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Revalidate download"
                    style={[s.buttonPrimary, { flex: 1, backgroundColor: c.warn }]}
                    onPress={() => void revalidate(l.courseId, l.lessonId)}
                  >
                    <Text style={s.buttonPrimaryLabel}>Revalidate</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Remove download"
                  style={[s.buttonPrimary, { flex: 1, backgroundColor: c.danger }]}
                  onPress={() => void remove(l.lessonId)}
                >
                  <Text style={s.buttonPrimaryLabel}>Remove</Text>
                </Pressable>
              </View>
            </View>
          );
        })
      )}
    </ScrollView>
  );
};
