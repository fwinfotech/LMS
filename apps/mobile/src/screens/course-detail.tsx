import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { nativeStyles, nativeTheme } from '@repo/ui-native';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';

import { useCourse, useEnroll, useRating, useReviews, useSubmitReview } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';

type Props = NativeStackScreenProps<RootStackParamList, 'CourseDetail'>;

/**
 * Pre-enroll course detail (slice 207). Shows the course summary and a self-enroll CTA; on success it
 * opens the player. Paid courses without a configured provider will be denied by the entitlement gate —
 * surfaced as an error here (mobile paid checkout is a documented follow-up).
 */
export const CourseDetailScreen = ({ route, navigation }: Props): ReactNode => {
  const { courseId } = route.params;
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  const courseQuery = useCourse(courseId);
  const enroll = useEnroll();
  const course = courseQuery.data;

  const onEnroll = (): void => {
    enroll.mutate(courseId, {
      onSuccess: () =>
        navigation.navigate('Course', { courseId, title: course?.title ?? 'Course' }),
    });
  };

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 14 }}>
      {courseQuery.isLoading ? <ActivityIndicator style={{ marginVertical: 24 }} /> : null}
      {courseQuery.isError ? (
        <Text style={{ color: c.danger, fontSize: 13 }}>Couldn’t load this course.</Text>
      ) : null}

      {course !== undefined ? (
        <>
          <View style={s.heroCard}>
            <Text style={s.heroEyebrow}>
              {course.accessRequirement === 'paid' ? 'PAID COURSE' : 'FREE COURSE'}
            </Text>
            <Text style={s.heroTitle}>{course.title}</Text>
          </View>

          {course.description.length > 0 ? (
            <Text style={{ color: c.text, fontSize: 14, lineHeight: 20 }}>
              {course.description}
            </Text>
          ) : null}

          <Pressable style={s.buttonPrimary} disabled={enroll.isPending} onPress={onEnroll}>
            <Text style={s.buttonPrimaryLabel}>
              {enroll.isPending
                ? 'Enrolling…'
                : course.accessRequirement === 'paid'
                  ? 'Enroll'
                  : 'Enroll for free'}
            </Text>
          </Pressable>

          {enroll.isError ? (
            <Text style={{ color: c.danger, fontSize: 13 }}>
              Couldn’t enroll
              {course.accessRequirement === 'paid'
                ? ' — this course may require payment on the web.'
                : '. Please try again.'}
            </Text>
          ) : null}

          <Reviews courseId={courseId} />
        </>
      ) : null}
    </ScrollView>
  );
};

/** Rating summary + recent reviews + a 1–5 star self-review (slice 212). */
function Reviews({ courseId }: { courseId: string }): ReactNode {
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  const rating = useRating(courseId);
  const reviews = useReviews(courseId);
  const submit = useSubmitReview();

  return (
    <View style={{ gap: 10, marginTop: 8 }}>
      <Text style={s.sectionTitle}>
        Ratings
        {rating.data && rating.data.average !== null
          ? ` · ★ ${rating.data.average.toFixed(1)} (${rating.data.count})`
          : ''}
      </Text>

      <View style={{ flexDirection: 'row', gap: 8 }}>
        {[1, 2, 3, 4, 5].map((stars) => (
          <Pressable
            key={stars}
            onPress={() => submit.mutate({ courseId, stars })}
            disabled={submit.isPending}
            accessibilityLabel={`Rate ${stars} stars`}
          >
            <Text style={{ fontSize: 24, color: c.warn }}>★{stars}</Text>
          </Pressable>
        ))}
      </View>

      {(reviews.data ?? []).slice(0, 5).map((r) => (
        <View key={r.id} style={s.card}>
          <Text style={s.rowTitle}>{'★'.repeat(Math.max(0, Math.min(5, r.stars)))}</Text>
          {r.comment ? (
            <Text style={{ color: c.text, fontSize: 13, marginTop: 4 }}>{r.comment}</Text>
          ) : null}
        </View>
      ))}
    </View>
  );
}
