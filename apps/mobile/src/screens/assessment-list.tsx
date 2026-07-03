import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { nativeStyles, nativeTheme } from '@repo/ui-native';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';

import { useAssessments } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';

type Props = NativeStackScreenProps<RootStackParamList, 'AssessmentList'>;

/** Assessments for a course (slice 211). Published assessments only; tap to take. */
export const AssessmentListScreen = ({ route, navigation }: Props): ReactNode => {
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  const { courseId } = route.params;
  const assessments = useAssessments(courseId);
  const items = (assessments.data ?? []).filter((a) => a.published);

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 14 }}>
      {assessments.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}
      {!assessments.isLoading && items.length === 0 ? (
        <Text style={s.rowSub}>No assessments for this course yet.</Text>
      ) : null}

      {items.map((a) => (
        <Pressable
          key={a.id}
          style={s.rowCard}
          onPress={() =>
            navigation.navigate('AssessmentTake', { assessmentId: a.id, title: a.title })
          }
        >
          <View style={s.iconTile(c.accent)}>
            <Text style={s.iconTileLabel}>?</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.rowTitle}>{a.title}</Text>
            <Text style={s.rowSub}>
              {a.questionCount} question{a.questionCount === 1 ? '' : 's'}
              {a.dueAt !== null && a.dueAt.length >= 10 ? ` · due ${a.dueAt.slice(0, 10)}` : ''}
            </Text>
          </View>
          <Text style={s.chevron}>›</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
};
