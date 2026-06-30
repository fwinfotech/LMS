import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { nativeStyles, nativeTheme } from '@repo/ui-native';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';

import { useThreads } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';

type Props = NativeStackScreenProps<RootStackParamList, 'CourseDiscussion'>;

/** Course discussion threads (slice 212). Tap a thread to read + reply. (New-thread creation: follow-up.) */
export const CourseDiscussionScreen = ({ route, navigation }: Props): ReactNode => {
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  const { courseId } = route.params;
  const threads = useThreads(courseId);
  const items = threads.data ?? [];

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 14 }}>
      {threads.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}
      {!threads.isLoading && items.length === 0 ? (
        <Text style={s.rowSub}>No discussion threads yet.</Text>
      ) : null}

      {items.map((t) => (
        <Pressable
          key={t.id}
          style={s.rowCard}
          onPress={() =>
            navigation.navigate('Thread', { courseId, threadId: t.id, title: t.title })
          }
        >
          <View style={s.iconTile(c.primary)}>
            <Text style={s.iconTileLabel}>💬</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.rowTitle}>{t.title}</Text>
            <Text style={s.rowSub}>{t.kind || 'discussion'}</Text>
          </View>
          <Text style={s.chevron}>›</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
};
