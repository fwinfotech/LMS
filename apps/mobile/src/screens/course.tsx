import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { nativeStyles, nativeTheme } from '@repo/ui-native';
import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';

import { DownloadControl } from '../components/DownloadControl';
import { useCourseLearn, useCourseProgress } from '../lib/data/hooks';
import { flattenLessons, mergeProgress } from '../lib/data/mappers';
import type { CourseProgressView } from '../lib/data/types';
import type { RootStackParamList } from '../navigation';
import { useOfflineProgress } from '../offline/use-offline-progress';

type Props = NativeStackScreenProps<RootStackParamList, 'Course'>;

const EMPTY_PROGRESS: CourseProgressView = {
  completed: 0,
  total: 0,
  percentage: 0,
  completedLessonIds: [],
};

/**
 * Mobile course player (slice 206) — now LIVE: the lesson list comes from `/courses/:id/learn` and the
 * progress bar from server progress UNIONed with completions still queued offline (mergeProgress), so a
 * lesson the learner just finished shows complete immediately. Completions are captured offline (032)
 * and replay idempotently; per-lesson media downloads (050) via DownloadControl.
 */
export const CourseScreen = ({ route, navigation }: Props): ReactNode => {
  const { courseId, title } = route.params;
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  const { pending, markComplete } = useOfflineProgress();
  const learnQuery = useCourseLearn(courseId);
  const progressQuery = useCourseProgress(courseId);

  useEffect(() => {
    navigation.setOptions({ title });
  }, [navigation, title]);

  const lessons = learnQuery.data ? flattenLessons(learnQuery.data) : [];
  const queuedLessonIds = pending.filter((p) => p.courseId === courseId).map((p) => p.lessonId);
  const merged = mergeProgress(
    progressQuery.data ?? EMPTY_PROGRESS,
    queuedLessonIds,
    lessons.length,
  );
  const total = lessons.length;

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 14 }}>
      {/* Video poster + progress */}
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
            {merged.percentage}%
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
                width: `${merged.percentage}%`,
                backgroundColor: '#fff',
                borderRadius: 99,
              }}
            />
          </View>
        </View>
      </View>

      <Pressable
        style={s.rowCard}
        onPress={() => navigation.navigate('AssessmentList', { courseId })}
      >
        <View style={s.iconTile(c.accent)}>
          <Text style={s.iconTileLabel}>?</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.rowTitle}>Assessments</Text>
          <Text style={s.rowSub}>Quizzes &amp; assignments</Text>
        </View>
        <Text style={s.chevron}>›</Text>
      </Pressable>

      <Pressable
        style={s.rowCard}
        onPress={() => navigation.navigate('CourseDiscussion', { courseId })}
      >
        <View style={s.iconTile(c.primary)}>
          <Text style={s.iconTileLabel}>💬</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.rowTitle}>Discussion</Text>
          <Text style={s.rowSub}>Ask &amp; answer questions</Text>
        </View>
        <Text style={s.chevron}>›</Text>
      </Pressable>

      <Pressable
        style={s.rowCard}
        onPress={() => navigation.navigate('LiveSessions', { courseId })}
      >
        <View style={s.iconTile(c.success)}>
          <Text style={s.iconTileLabel}>🎥</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.rowTitle}>Live sessions</Text>
          <Text style={s.rowSub}>Scheduled classes</Text>
        </View>
        <Text style={s.chevron}>›</Text>
      </Pressable>

      <Text style={s.sectionTitle}>Lessons</Text>
      {learnQuery.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}
      {learnQuery.isError ? (
        <Text style={{ color: c.danger, fontSize: 13 }}>Couldn’t load this course.</Text>
      ) : null}
      {!learnQuery.isLoading && !learnQuery.isError && total === 0 ? (
        <Text style={s.rowSub}>No lessons published yet.</Text>
      ) : null}

      {lessons.map((lesson) => {
        const done = merged.doneIds.has(lesson.id);
        const locked = !lesson.available;
        return (
          <View key={lesson.id} style={[s.card, { gap: 10 }]}>
            <Text style={s.rowTitle}>{lesson.title}</Text>
            {locked ? (
              <Text style={s.rowSub}>
                {lesson.reason === 'not_released'
                  ? 'Not released yet'
                  : 'Complete the prerequisite to unlock'}
              </Text>
            ) : null}
            <Pressable
              style={[s.buttonPrimary, done ? { backgroundColor: c.success } : null]}
              disabled={done || locked}
              onPress={() => markComplete(courseId, lesson.id)}
            >
              <Text style={s.buttonPrimaryLabel}>{done ? '✓  Completed' : 'Mark complete'}</Text>
            </Pressable>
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
