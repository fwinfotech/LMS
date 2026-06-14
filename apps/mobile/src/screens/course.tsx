import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { nativeStyles, nativeTheme } from '@repo/ui-native';
import { useEffect } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import type { RootStackParamList } from '../navigation';
import { completionKey } from '../offline/sync';
import { useOfflineProgress } from '../offline/use-offline-progress';

type Props = NativeStackScreenProps<RootStackParamList, 'Course'>;

const LESSONS = [
  { id: 'l1', title: 'Welcome & orientation' },
  { id: 'l2', title: 'Core concepts' },
  { id: 'l3', title: 'Hands-on practice' },
];

/**
 * Course player (032). Lessons can be marked complete OFFLINE — the tap captures locally and is queued
 * for idempotent replay; a synced state shows once it reaches the server.
 */
export const CourseScreen = ({ route, navigation }: Props) => {
  const { courseId, title } = route.params;
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  const { pending, markComplete } = useOfflineProgress();

  useEffect(() => {
    navigation.setOptions({ title });
  }, [navigation, title]);

  const queuedKeys = new Set(pending.map(completionKey));

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 12 }}>
      <Text style={{ fontSize: 20, fontWeight: '800', color: c.text }}>{title}</Text>
      {LESSONS.map((lesson) => {
        const queued = queuedKeys.has(completionKey({ courseId, lessonId: lesson.id }));
        return (
          <View key={lesson.id} style={[s.card, { gap: 8 }]}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: c.text }}>{lesson.title}</Text>
            <Pressable
              style={[s.buttonPrimary, queued ? { backgroundColor: c.success } : null]}
              disabled={queued}
              onPress={() => markComplete(courseId, lesson.id)}
            >
              <Text style={s.buttonPrimaryLabel}>
                {queued ? 'Completed (queued)' : 'Mark complete'}
              </Text>
            </Pressable>
          </View>
        );
      })}
      <Text style={{ color: c.muted, fontSize: 13 }}>
        Completions are saved on-device and sync automatically when you’re back online.
      </Text>
    </ScrollView>
  );
};
