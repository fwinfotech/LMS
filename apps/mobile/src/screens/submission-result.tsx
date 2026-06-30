import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { nativeStyles, nativeTheme } from '@repo/ui-native';
import type { ReactNode } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';

import { useMySubmissions } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';

type Props = NativeStackScreenProps<RootStackParamList, 'SubmissionResult'>;

/** Submission result (slice 211): the learner's latest attempt — status, score, feedback. */
export const SubmissionResultScreen = ({ route }: Props): ReactNode => {
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  const { assessmentId } = route.params;
  const submissions = useMySubmissions(assessmentId);
  const latest = [...(submissions.data ?? [])].sort((a, b) => b.attemptNumber - a.attemptNumber)[0];

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 14 }}>
      {submissions.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}

      {latest === undefined && !submissions.isLoading ? (
        <Text style={s.rowSub}>No submission yet.</Text>
      ) : null}

      {latest !== undefined ? (
        <View style={s.heroCard}>
          <Text style={s.heroEyebrow}>ATTEMPT {latest.attemptNumber}</Text>
          <Text style={s.heroTitle}>
            {latest.status === 'graded' && latest.score !== null
              ? `${latest.score}${latest.maxScore !== null ? ` / ${latest.maxScore}` : ''}`
              : 'Submitted'}
          </Text>
          <Text style={s.heroSub}>
            {latest.status === 'graded' ? 'Graded' : 'Awaiting grading'}
          </Text>
        </View>
      ) : null}

      {latest?.feedback ? (
        <View style={s.card}>
          <Text style={s.rowTitle}>Feedback</Text>
          <Text style={{ color: c.text, fontSize: 14, lineHeight: 20, marginTop: 6 }}>
            {latest.feedback}
          </Text>
        </View>
      ) : null}
    </ScrollView>
  );
};
