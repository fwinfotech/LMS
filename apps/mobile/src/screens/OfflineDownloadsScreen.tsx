import { useNavigation } from '@react-navigation/native';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { formatBytes } from '../lib/offline/format';
import { useDownloads } from '../providers/DownloadProvider';
import {
  Badge,
  Card,
  Icon,
  IconTile,
  ProgressBar,
  Screen,
  ScreenHeader,
  Spinner,
  type Theme,
  useColors,
} from '../ui';

/**
 * Offline / Downloads (design import — Learn #9). Per-download size + total used + remaining budget, a
 * learner-driven remove (never automatic — INV-5), the storage-full prompt, and a stale → revalidate
 * action (INV-6). Wired to `DownloadProvider.storage()/remove()/revalidate()`. Light/dark, accessible.
 */
export const OfflineDownloadsScreen = ({ theme = 'light' }: { theme?: Theme }): ReactNode => {
  const c = useColors(theme);
  const navigation = useNavigation();
  const { downloads, storage, remove, revalidate, canPlay } = useDownloads();
  const usage = storage();
  const full = usage.remaining <= 0;
  const usedPct = usage.budget > 0 ? (usage.total / usage.budget) * 100 : 0;

  return (
    <Screen theme={theme}>
      <ScreenHeader title="Downloads" theme={theme} onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 28, gap: 14 }}>
        {/* Storage */}
        <Card theme={theme}>
          <View
            style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
          >
            <Text style={{ fontSize: 13.5, fontWeight: '700', color: c.text }}>Storage used</Text>
            <Text style={{ fontSize: 12.5, color: c.muted }}>
              <Text style={{ color: c.text, fontWeight: '700' }}>{formatBytes(usage.total)}</Text>{' '}
              of {formatBytes(usage.budget)}
            </Text>
          </View>
          <View style={{ marginTop: 11 }}>
            <ProgressBar
              theme={theme}
              value={usedPct}
              height={9}
              fill={full ? c.danger : c.primary}
            />
          </View>
          <View style={{ flexDirection: 'row', gap: 14, marginTop: 11 }}>
            <Legend color={full ? c.danger : c.primary} label="Downloads" theme={theme} />
            <Legend color={c.inset} label="Free space" theme={theme} />
          </View>
          {full ? (
            <Text
              accessibilityRole="alert"
              style={{ color: c.danger, fontSize: 12.5, fontWeight: '700', marginTop: 10 }}
            >
              Storage full — remove a download below to free space before downloading more.
            </Text>
          ) : null}
        </Card>

        <View
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <Text style={{ fontSize: 14, fontWeight: '800', color: c.text }}>Downloaded lessons</Text>
        </View>

        {downloads.length === 0 ? (
          <Text style={{ color: c.muted, fontSize: 13 }}>No offline downloads yet.</Text>
        ) : (
          downloads.map((l) => {
            const stale = l.state === 'stale' || (l.state === 'available' && !canPlay(l.lessonId));
            const available = l.state === 'available' && !stale;
            const failed = l.state === 'failed';
            const downloading = !available && !stale && !failed;
            return (
              <Card
                key={l.lessonId}
                theme={theme}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}
              >
                {downloading ? (
                  <View
                    style={{
                      width: 38,
                      height: 38,
                      borderRadius: 11,
                      backgroundColor: c.primaryWeak,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Spinner size={19} color={c.primary} />
                  </View>
                ) : (
                  <IconTile
                    name={available ? 'check' : stale ? 'loader' : 'x-circle'}
                    bg={available ? c.successWeak : stale ? c.warnWeak : c.dangerWeak}
                    color={available ? c.success : stale ? c.warn : c.danger}
                    iconSize={19}
                  />
                )}
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text
                    style={{ fontSize: 14, fontWeight: '700', color: c.text }}
                    numberOfLines={1}
                  >
                    Lesson {l.lessonId}
                  </Text>
                  <Text style={{ fontSize: 11.5, color: c.faint, marginTop: 2 }}>
                    {available
                      ? `Ready · ${formatBytes(l.bytes)}`
                      : stale
                        ? `Needs revalidation · ${formatBytes(l.bytes)}`
                        : failed
                          ? 'Download failed'
                          : 'Downloading…'}
                  </Text>
                </View>
                {stale ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Revalidate download"
                    onPress={() => void revalidate(l.courseId, l.lessonId)}
                  >
                    <Badge label="Revalidate" tone="warn" theme={theme} />
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Remove download"
                  onPress={() => void remove(l.lessonId)}
                  hitSlop={6}
                >
                  <Icon name="trash" size={19} color={c.faint} strokeWidth={1.9} />
                </Pressable>
              </Card>
            );
          })
        )}
      </ScrollView>
    </Screen>
  );
};

function Legend({
  color,
  label,
  theme,
}: {
  color: string;
  label: string;
  theme: Theme;
}): ReactNode {
  const c = useColors(theme);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      <View style={{ width: 8, height: 8, borderRadius: 3, backgroundColor: color }} />
      <Text style={{ fontSize: 11, color: c.muted, fontWeight: '600' }}>{label}</Text>
    </View>
  );
}
