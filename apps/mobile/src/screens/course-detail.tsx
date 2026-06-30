import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { nativeStyles, nativeTheme } from '@repo/ui-native';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';

import { useCourse, useEnroll } from '../lib/data/hooks';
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
        </>
      ) : null}
    </ScrollView>
  );
};
