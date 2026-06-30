import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DownloadControl } from '../components/DownloadControl';
import { useCourseLearn, useCourseProgress } from '../lib/data/hooks';
import { flattenLessons, mergeProgress } from '../lib/data/mappers';
import type { CourseProgressView } from '../lib/data/types';
import type { RootStackParamList } from '../navigation';
import { useOfflineProgress } from '../offline/use-offline-progress';
import { Card, GradientBox, Icon, ProgressBar, SectionTitle, SegmentTabs, useColors } from '../ui';

type Props = NativeStackScreenProps<RootStackParamList, 'Course'>;

const EMPTY_PROGRESS: CourseProgressView = {
  completed: 0,
  total: 0,
  percentage: 0,
  completedLessonIds: [],
};

/**
 * Mobile course player (design import — Learn #6). LIVE: the lesson list comes from `/courses/:id/learn`
 * and the progress bar from server progress UNIONed with completions still queued offline
 * (mergeProgress). Completions are captured offline (032) and replay idempotently; per-lesson media
 * downloads (050) via DownloadControl. The Discussion / Resources tabs route to the real surfaces.
 */
export const CourseScreen = ({ route, navigation }: Props): ReactNode => {
  const { courseId, title } = route.params;
  const c = useColors('light');
  const insets = useSafeAreaInsets();
  const { pending, markComplete } = useOfflineProgress();
  const learnQuery = useCourseLearn(courseId);
  const progressQuery = useCourseProgress(courseId);

  const lessons = learnQuery.data ? flattenLessons(learnQuery.data) : [];
  const queuedLessonIds = pending.filter((p) => p.courseId === courseId).map((p) => p.lessonId);
  const merged = mergeProgress(
    progressQuery.data ?? EMPTY_PROGRESS,
    queuedLessonIds,
    lessons.length,
  );
  const total = lessons.length;
  const completed = merged.doneIds.size;

  const onTab = (i: number): void => {
    if (i === 1) navigation.navigate('CourseDiscussion', { courseId });
    if (i === 2) navigation.navigate('AssessmentList', { courseId });
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 28 }}>
        {/* Video poster */}
        <GradientBox
          colors={['#1c2230', '#0c0f18']}
          variant="radial"
          style={{ paddingTop: insets.top }}
        >
          <View
            style={{
              height: 200,
              justifyContent: 'space-between',
              paddingHorizontal: 18,
              paddingTop: 8,
              paddingBottom: 14,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <GlassButton name="chevron-left" onPress={() => navigation.goBack()} />
              <GlassButton name="more-vertical" />
            </View>
            <View
              style={{
                alignSelf: 'center',
                width: 62,
                height: 62,
                borderRadius: 999,
                backgroundColor: 'rgba(255,255,255,0.95)',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="play" size={26} color={c.primary} />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Text style={{ color: 'rgba(255,255,255,0.9)', fontSize: 11 }}>
                {merged.percentage}%
              </Text>
              <View style={{ flex: 1 }}>
                <ProgressBar
                  value={merged.percentage}
                  fill="#fff"
                  track="rgba(255,255,255,0.25)"
                  height={4}
                />
              </View>
              <Icon name="maximize" size={17} color="#fff" strokeWidth={2} />
            </View>
          </View>
        </GradientBox>

        <View style={{ paddingHorizontal: 20, paddingTop: 16 }}>
          <Text
            style={{ fontSize: 17, fontWeight: '700', letterSpacing: -0.3, color: c.text }}
            numberOfLines={1}
          >
            {title}
          </Text>
          <Text style={{ fontSize: 12.5, color: c.muted, marginTop: 3 }}>
            {total > 0 ? `${completed} of ${total} lessons complete` : 'Course'}
          </Text>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 13 }}>
            <View style={{ flex: 1 }}>
              <ProgressBar value={merged.percentage} gradient={['#4f46e5', '#6366f1']} />
            </View>
            <Text style={{ fontSize: 12, fontWeight: '700', color: c.primary }}>
              {merged.percentage}%
            </Text>
          </View>

          <View style={{ marginTop: 16 }}>
            <SegmentTabs
              tabs={['Lessons', 'Discussion', 'Resources']}
              active={0}
              onChange={onTab}
            />
          </View>

          {learnQuery.isLoading ? <ActivityIndicator style={{ marginVertical: 16 }} /> : null}
          {learnQuery.isError ? (
            <Text style={{ color: c.danger, fontSize: 13, marginTop: 12 }}>
              Couldn’t load this course.
            </Text>
          ) : null}
          {!learnQuery.isLoading && !learnQuery.isError && total === 0 ? (
            <Text style={{ color: c.faint, fontSize: 13, marginTop: 12 }}>
              No lessons published yet.
            </Text>
          ) : null}

          <View style={{ gap: 10, marginTop: 12 }}>
            {lessons.map((lesson) => {
              const done = merged.doneIds.has(lesson.id);
              const locked = !lesson.available;
              return (
                <Card key={lesson.id} flat style={{ gap: 12 }}>
                  <Pressable
                    onPress={() => !done && !locked && markComplete(courseId, lesson.id)}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}
                  >
                    <StatusDot done={done} locked={locked} />
                    <View style={{ flex: 1 }}>
                      <Text
                        style={{
                          fontSize: 14,
                          fontWeight: done ? '600' : '700',
                          color: done ? c.muted : c.text,
                        }}
                        numberOfLines={1}
                      >
                        {lesson.title}
                      </Text>
                      <Text style={{ fontSize: 11.5, color: c.faint, marginTop: 1 }}>
                        {locked
                          ? lesson.reason === 'not_released'
                            ? 'Not released yet'
                            : 'Complete the prerequisite to unlock'
                          : lesson.durationMinutes
                            ? `${lesson.durationMinutes} min`
                            : done
                              ? 'Completed'
                              : 'Tap to mark complete'}
                      </Text>
                    </View>
                  </Pressable>
                  {!locked ? <DownloadControl courseId={courseId} lessonId={lesson.id} /> : null}
                </Card>
              );
            })}
          </View>

          <Card
            onPress={() => navigation.navigate('LiveSessions', { courseId })}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 14 }}
          >
            <View
              style={{
                width: 38,
                height: 38,
                borderRadius: 11,
                backgroundColor: c.success,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="video" size={20} color="#fff" />
            </View>
            <View style={{ flex: 1 }}>
              <SectionTitle>Live sessions</SectionTitle>
              <Text style={{ fontSize: 12, color: c.faint, marginTop: 2 }}>Scheduled classes</Text>
            </View>
            <Icon name="chevron-right" size={18} color={c.faint} strokeWidth={2} />
          </Card>

          <Text style={{ color: c.muted, fontSize: 12.5, marginTop: 14, lineHeight: 18 }}>
            Completions are saved on-device and sync automatically when you’re back online.
          </Text>
        </View>
      </ScrollView>
    </View>
  );
};

function StatusDot({ done, locked }: { done: boolean; locked: boolean }): ReactNode {
  const c = useColors('light');
  if (done) {
    return (
      <View
        style={{
          width: 24,
          height: 24,
          borderRadius: 999,
          backgroundColor: c.success,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name="check" size={13} color="#fff" strokeWidth={3.2} />
      </View>
    );
  }
  if (locked) {
    return (
      <View
        style={{
          width: 24,
          height: 24,
          borderRadius: 999,
          backgroundColor: c.inset,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name="lock" size={12} color={c.faint} strokeWidth={2.2} />
      </View>
    );
  }
  return (
    <View
      style={{
        width: 24,
        height: 24,
        borderRadius: 999,
        backgroundColor: c.primaryWeak,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name="play" size={11} color={c.primary} />
    </View>
  );
}

function GlassButton({
  name,
  onPress,
}: {
  name: 'chevron-left' | 'more-vertical';
  onPress?: () => void;
}): ReactNode {
  return (
    <Pressable
      onPress={onPress}
      style={{
        width: 36,
        height: 36,
        borderRadius: 999,
        backgroundColor: 'rgba(255,255,255,0.14)',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={name} size={19} color="#fff" strokeWidth={2.1} />
    </Pressable>
  );
}
