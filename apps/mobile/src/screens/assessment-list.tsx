import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';

import { useAssessments, useCourse } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';
import { Badge, Card, Icon, IconTile, Screen, ScreenHeader, useColors } from '../ui';

type Props = NativeStackScreenProps<RootStackParamList, 'AssessmentList'>;

/**
 * Assessments for a course (design import — Assess #10). Published assessments only; tap to take. Wired
 * to `useAssessments` + the course lookup for the subtitle.
 */
export const AssessmentListScreen = ({ route, navigation }: Props): ReactNode => {
  const c = useColors('light');
  const { courseId } = route.params;
  const assessments = useAssessments(courseId);
  const course = useCourse(courseId);
  const items = (assessments.data ?? []).filter((a) => a.published);

  return (
    <Screen>
      <ScreenHeader
        title="Assessments"
        subtitle={course.data?.title ?? 'Course assessments'}
        onBack={() => navigation.goBack()}
      />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 28, gap: 12 }}>
        {assessments.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}
        {!assessments.isLoading && items.length === 0 ? (
          <Text style={{ color: c.faint, fontSize: 13 }}>No assessments for this course yet.</Text>
        ) : null}

        {items.map((a) => {
          const due = a.dueAt !== null && a.dueAt.length >= 10 ? a.dueAt.slice(0, 10) : null;
          return (
            <Pressable
              key={a.id}
              onPress={() =>
                navigation.navigate('AssessmentTake', { assessmentId: a.id, title: a.title })
              }
            >
              <Card>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11, flex: 1 }}>
                    <IconTile
                      name="clipboard-check"
                      bg={c.primaryWeak}
                      color={c.primary}
                      iconSize={19}
                    />
                    <View style={{ flex: 1 }}>
                      <Text
                        style={{ fontSize: 14.5, fontWeight: '700', color: c.text }}
                        numberOfLines={1}
                      >
                        {a.title}
                      </Text>
                      <Text style={{ fontSize: 11.5, color: c.faint, marginTop: 1 }}>
                        Quiz · {a.questionCount} question{a.questionCount === 1 ? '' : 's'}
                      </Text>
                    </View>
                  </View>
                  <Badge label="Open" tone="success" />
                </View>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    marginTop: 12,
                    paddingTop: 12,
                    borderTopWidth: 1,
                    borderTopColor: c.border,
                  }}
                >
                  <Text style={{ fontSize: 12, color: c.muted }}>
                    {due ? `Due ${due}` : 'No due date'}
                  </Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <Text style={{ fontSize: 12, color: c.primary, fontWeight: '700' }}>Start</Text>
                    <Icon name="chevron-right" size={14} color={c.primary} strokeWidth={2.2} />
                  </View>
                </View>
              </Card>
            </Pressable>
          );
        })}
      </ScrollView>
    </Screen>
  );
};
