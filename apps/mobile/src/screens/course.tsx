import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { nativeStyles, nativeTheme } from '@repo/ui-native';
import { useEffect } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { DownloadControl } from '../components/DownloadControl';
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
 * Mobile course player (036) — handoff §5.4: video poster + lesson list. Lessons mark complete
 * OFFLINE (captured locally, queued for idempotent replay; turns green once queued).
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
  const doneCount = LESSONS.filter((l) =>
    queuedKeys.has(completionKey({ courseId, lessonId: l.id })),
  ).length;

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 14 }}>
      {/* Video poster */}
      <View
        style={{
          aspectRatio: 16 / 10,
          borderRadius: 16,
          backgroundColor: '#1e1b4b',
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
        }}
      >
        <View
          style={{
            width: 52,
            height: 52,
            borderRadius: 26,
            backgroundColor: 'rgba(255,255,255,0.94)',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ color: c.primary, fontSize: 20 }}>▶</Text>
        </View>
        <View
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            padding: 12,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <Text style={{ color: '#fff', fontSize: 11, fontWeight: '600' }}>
            {doneCount}/{LESSONS.length}
          </Text>
          <View
            style={{
              flex: 1,
              height: 4,
              borderRadius: 99,
              backgroundColor: 'rgba(255,255,255,0.3)',
              overflow: 'hidden',
            }}
          >
            <View
              style={{
                height: '100%',
                width: `${Math.round((doneCount / LESSONS.length) * 100)}%`,
                backgroundColor: '#fff',
                borderRadius: 99,
              }}
            />
          </View>
        </View>
      </View>

      <Text style={s.sectionTitle}>Lessons</Text>
      {LESSONS.map((lesson) => {
        const queued = queuedKeys.has(completionKey({ courseId, lessonId: lesson.id }));
        return (
          <View key={lesson.id} style={[s.card, { gap: 10 }]}>
            <Text style={s.rowTitle}>{lesson.title}</Text>
            <Pressable
              style={[s.buttonPrimary, queued ? { backgroundColor: c.success } : null]}
              disabled={queued}
              onPress={() => markComplete(courseId, lesson.id)}
            >
              <Text style={s.buttonPrimaryLabel}>
                {queued ? '✓  Completed (queued)' : 'Mark complete'}
              </Text>
            </Pressable>
            {/* Offline download (050): download the lesson's media for offline playback (INV-1/6). */}
            <DownloadControl courseId={courseId} lessonId={lesson.id} />
          </View>
        );
      })}

      <Text style={{ color: c.muted, fontSize: 13 }}>
        Completions are saved on-device and sync automatically when you’re back online.
      </Text>
    </ScrollView>
  );
};
