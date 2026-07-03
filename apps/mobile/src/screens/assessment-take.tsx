import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { nativeStyles, nativeTheme } from '@repo/ui-native';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';

import { type AnswerMap, buildSubmissionAnswers, canSubmit } from '../lib/data/assessments';
import { useAssessmentTake, useSubmitAssessment } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';

type Props = NativeStackScreenProps<RootStackParamList, 'AssessmentTake'>;

/**
 * Take an assessment (slice 211). Renders each question (MCQ choices as single-select, otherwise a text
 * field) and submits via the answer model (canSubmit guards closed/empty; only known questions sent).
 * Rich question types (matching/numeric tolerance/file upload) are simplified to text — a follow-up.
 */
export const AssessmentTakeScreen = ({ route, navigation }: Props): ReactNode => {
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  const { assessmentId, title } = route.params;
  const takeQuery = useAssessmentTake(assessmentId);
  const submit = useSubmitAssessment();
  const [answers, setAnswers] = useState<AnswerMap>({});

  const take = takeQuery.data;
  const setAnswer = (questionId: string, response: (number | string)[]): void =>
    setAnswers((prev) => ({ ...prev, [questionId]: response }));

  const onSubmit = (): void => {
    if (take === undefined) return;
    submit.mutate(
      { assessmentId, answers: buildSubmissionAnswers(take, answers) },
      { onSuccess: () => navigation.navigate('SubmissionResult', { assessmentId, title }) },
    );
  };

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 14 }}>
      {takeQuery.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}
      {take?.closed ? (
        <Text style={{ color: c.danger, fontSize: 13 }}>This assessment is closed.</Text>
      ) : null}

      {(take?.questions ?? []).map((q) => (
        <View key={q.id} style={[s.card, { gap: 10 }]}>
          <Text style={s.rowTitle}>
            {q.position + 1}. {q.prompt}
          </Text>
          {q.choices.length > 0 ? (
            q.choices.map((choice) => {
              const selected = (answers[q.id] ?? [])[0] === choice;
              return (
                <Pressable
                  key={choice}
                  style={[s.buttonPrimary, selected ? null : { backgroundColor: c.surface }]}
                  onPress={() => setAnswer(q.id, [choice])}
                >
                  <Text style={selected ? s.buttonPrimaryLabel : { color: c.text }}>{choice}</Text>
                </Pressable>
              );
            })
          ) : (
            <TextInput
              style={{
                borderWidth: 1,
                borderColor: c.border,
                borderRadius: 10,
                padding: 12,
                color: c.text,
              }}
              placeholder="Your answer"
              placeholderTextColor={c.muted}
              onChangeText={(t) => setAnswer(q.id, t.length > 0 ? [t] : [])}
            />
          )}
        </View>
      ))}

      {take !== undefined ? (
        <Pressable
          style={[s.buttonPrimary, canSubmit(take, answers) ? null : { opacity: 0.5 }]}
          disabled={!canSubmit(take, answers) || submit.isPending}
          onPress={onSubmit}
        >
          <Text style={s.buttonPrimaryLabel}>{submit.isPending ? 'Submitting…' : 'Submit'}</Text>
        </Pressable>
      ) : null}
      {submit.isError ? (
        <Text style={{ color: c.danger, fontSize: 13 }}>Could not submit. Please try again.</Text>
      ) : null}
    </ScrollView>
  );
};
