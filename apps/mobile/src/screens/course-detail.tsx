import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useCourse, useEnroll, useRating, useReviews, useSubmitReview } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';
import { Card, GradientBox, GRADIENTS, Icon, PrimaryButton, SectionTitle, useColors } from '../ui';

type Props = NativeStackScreenProps<RootStackParamList, 'CourseDetail'>;

const HIGHLIGHTS = [
  'Hands-on lessons you can apply immediately',
  'Quizzes and assignments to check understanding',
  'A verifiable certificate on completion',
];

/**
 * Pre-enroll course detail (design import — Learn #5). Shows the course summary, ratings + a self-review,
 * and a self-enroll CTA; on success it opens the player. Paid courses without a configured provider are
 * denied by the entitlement gate — surfaced here (mobile paid checkout is a documented follow-up).
 */
export const CourseDetailScreen = ({ route, navigation }: Props): ReactNode => {
  const { courseId } = route.params;
  const c = useColors('light');
  const insets = useSafeAreaInsets();
  const courseQuery = useCourse(courseId);
  const enroll = useEnroll();
  const course = courseQuery.data;
  const paid = course?.accessRequirement === 'paid';

  const onEnroll = (): void => {
    enroll.mutate(courseId, {
      onSuccess: () =>
        navigation.navigate('Course', { courseId, title: course?.title ?? 'Course' }),
    });
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 110 }}>
        {/* Gradient header */}
        <GradientBox colors={GRADIENTS.course} style={{ paddingTop: insets.top + 14 }}>
          <View style={{ height: 150, paddingHorizontal: 20, justifyContent: 'space-between' }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <GlassButton name="chevron-left" onPress={() => navigation.goBack()} />
              <GlassButton name="bookmark" />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <View
                style={{
                  backgroundColor: 'rgba(255,255,255,0.95)',
                  borderRadius: 999,
                  paddingVertical: 4,
                  paddingHorizontal: 11,
                }}
              >
                <Text style={{ fontSize: 10.5, fontWeight: '800', color: c.primary }}>
                  {paid ? 'Paid course' : 'Free course'}
                </Text>
              </View>
              <Text style={{ color: 'rgba(255,255,255,0.92)', fontSize: 12, fontWeight: '600' }}>
                {course?.lifecycleState === 'published' ? 'Enrolling now' : 'Self-paced'}
              </Text>
            </View>
          </View>
        </GradientBox>

        {/* Rounded content sheet */}
        <View
          style={{
            backgroundColor: c.bg,
            marginTop: -20,
            borderTopLeftRadius: 20,
            borderTopRightRadius: 20,
            paddingHorizontal: 20,
            paddingTop: 20,
            gap: 4,
          }}
        >
          {courseQuery.isError ? (
            <Text style={{ color: c.danger, fontSize: 13 }}>Couldn’t load this course.</Text>
          ) : null}

          <Text
            style={{
              fontSize: 22,
              fontWeight: '700',
              letterSpacing: -0.3,
              color: c.text,
              lineHeight: 27,
            }}
          >
            {course?.title ?? 'Course'}
          </Text>

          {course && course.description.length > 0 ? (
            <Text style={{ color: c.muted, fontSize: 14, lineHeight: 21, marginTop: 12 }}>
              {course.description}
            </Text>
          ) : null}

          <SectionTitle style={{ marginTop: 20 }}>What you'll learn</SectionTitle>
          <View style={{ gap: 9, marginTop: 11 }}>
            {HIGHLIGHTS.map((h) => (
              <View key={h} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 9 }}>
                <Icon
                  name="check"
                  size={17}
                  color={c.success}
                  strokeWidth={2.4}
                  style={{ marginTop: 1 }}
                />
                <Text style={{ fontSize: 13.5, color: c.muted, lineHeight: 19, flex: 1 }}>{h}</Text>
              </View>
            ))}
          </View>

          <SectionTitle style={{ marginTop: 20, marginBottom: 10 }}>Course content</SectionTitle>
          <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Icon name="lock" size={18} color={c.muted} />
            <Text style={{ flex: 1, fontSize: 13, color: c.muted }}>
              The full curriculum unlocks the moment you enrol.
            </Text>
          </Card>

          <Reviews courseId={courseId} />
        </View>
      </ScrollView>

      {/* Bottom action bar */}
      <View
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 14,
          paddingHorizontal: 20,
          paddingTop: 14,
          paddingBottom: insets.bottom + 14,
          backgroundColor: c.surface,
          borderTopWidth: 1,
          borderTopColor: c.border,
        }}
      >
        <View>
          <Text style={{ fontSize: 11, color: c.faint, fontWeight: '600' }}>Price</Text>
          <Text style={{ fontSize: 19, fontWeight: '800', color: c.text }}>
            {paid ? 'Paid' : 'Free'}
          </Text>
        </View>
        <PrimaryButton
          label={enroll.isPending ? 'Enrolling…' : paid ? 'Enroll' : 'Enroll now'}
          onPress={onEnroll}
          disabled={enroll.isPending || course === undefined}
          style={{ flex: 1 }}
        />
      </View>
      {enroll.isError ? (
        <View style={{ position: 'absolute', bottom: insets.bottom + 78, left: 20, right: 20 }}>
          <Text style={{ color: c.danger, fontSize: 12.5, textAlign: 'center' }}>
            Couldn’t enrol
            {paid ? ' — this course may require payment on the web.' : '. Please try again.'}
          </Text>
        </View>
      ) : null}
    </View>
  );
};

function GlassButton({
  name,
  onPress,
}: {
  name: 'chevron-left' | 'bookmark';
  onPress?: () => void;
}): ReactNode {
  return (
    <Pressable
      onPress={onPress}
      style={{
        width: 38,
        height: 38,
        borderRadius: 999,
        backgroundColor: 'rgba(255,255,255,0.18)',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={name} size={20} color="#fff" strokeWidth={2.1} />
    </Pressable>
  );
}

/** Rating summary + recent reviews + a 1–5 star self-review (slice 212). */
function Reviews({ courseId }: { courseId: string }): ReactNode {
  const c = useColors('light');
  const rating = useRating(courseId);
  const reviews = useReviews(courseId);
  const submit = useSubmitReview();
  const avg = rating.data?.average ?? null;

  return (
    <View style={{ gap: 10, marginTop: 20 }}>
      <SectionTitle>
        Ratings{avg !== null ? ` · ★ ${avg.toFixed(1)} (${rating.data?.count ?? 0})` : ''}
      </SectionTitle>

      <View style={{ flexDirection: 'row', gap: 6 }}>
        {[1, 2, 3, 4, 5].map((stars) => (
          <Pressable
            key={stars}
            onPress={() => submit.mutate({ courseId, stars })}
            disabled={submit.isPending}
            accessibilityLabel={`Rate ${stars} stars`}
          >
            <Icon name="star" size={26} color={c.warn} />
          </Pressable>
        ))}
      </View>

      {(reviews.data ?? []).slice(0, 5).map((r) => (
        <Card key={r.id}>
          <View style={{ flexDirection: 'row', gap: 2 }}>
            {Array.from({ length: Math.max(0, Math.min(5, r.stars)) }).map((_, i) => (
              <Icon key={i} name="star" size={14} color={c.warn} />
            ))}
          </View>
          {r.comment ? (
            <Text style={{ color: c.text, fontSize: 13, marginTop: 6, lineHeight: 19 }}>
              {r.comment}
            </Text>
          ) : null}
        </Card>
      ))}
    </View>
  );
}
