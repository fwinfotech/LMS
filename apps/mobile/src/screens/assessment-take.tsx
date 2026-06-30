import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';

import { type AnswerMap, buildSubmissionAnswers, canSubmit } from '../lib/data/assessments';
import { useAssessmentTake, useSubmitAssessment } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';
import { Icon, IconButton, PrimaryButton, Screen, TextField, useColors } from '../ui';

type Props = NativeStackScreenProps<RootStackParamList, 'AssessmentTake'>;

/**
 * Take an assessment (design import — Assess #11). One question at a time with a progress tracker; MCQ
 * choices render as single-select radios, otherwise a text field. Submits via the answer model
 * (canSubmit guards closed/empty; only known questions sent). Rich types are simplified to text.
 */
export const AssessmentTakeScreen = ({ route, navigation }: Props): ReactNode => {
  const c = useColors('light');
  const { assessmentId, title } = route.params;
  const takeQuery = useAssessmentTake(assessmentId);
  const submit = useSubmitAssessment();
  const [answers, setAnswers] = useState<AnswerMap>({});
  const [index, setIndex] = useState(0);

  const take = takeQuery.data;
  const questions = take?.questions ?? [];
  const q = questions[index];
  const isLast = index === questions.length - 1;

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
    <Screen>
      {/* Header */}
      <View style={{ paddingHorizontal: 20, paddingTop: 6 }}>
        <View
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <Pressable
            onPress={() => navigation.goBack()}
            style={{
              width: 34,
              height: 34,
              borderRadius: 999,
              backgroundColor: c.inset,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon name="x" size={17} color={c.muted} strokeWidth={2.2} />
          </Pressable>
          <Text style={{ fontSize: 13, fontWeight: '700', color: c.muted }}>
            Question {Math.min(index + 1, Math.max(questions.length, 1))} of{' '}
            {questions.length || '—'}
          </Text>
          {take?.timeLimitMinutes ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 5,
                backgroundColor: c.warnWeak,
                borderRadius: 999,
                paddingVertical: 6,
                paddingHorizontal: 11,
              }}
            >
              <Icon name="clock" size={13} color={c.warn} strokeWidth={2.2} />
              <Text style={{ fontSize: 12.5, fontWeight: '700', color: c.warn }}>
                {take.timeLimitMinutes}:00
              </Text>
            </View>
          ) : (
            <View style={{ width: 34 }} />
          )}
        </View>

        {/* Progress segments */}
        <View style={{ flexDirection: 'row', gap: 5, marginTop: 14 }}>
          {questions.map((qq, i) => {
            const answered = (answers[qq.id] ?? []).length > 0;
            const color = i === index ? c.primary : answered ? c.success : c.inset;
            return (
              <View
                key={qq.id}
                style={{ flex: 1, height: 5, borderRadius: 999, backgroundColor: color }}
              />
            );
          })}
        </View>
      </View>

      <ScrollView
        contentContainerStyle={{ padding: 20, flexGrow: 1 }}
        keyboardShouldPersistTaps="handled"
      >
        {takeQuery.isLoading ? <ActivityIndicator style={{ marginVertical: 16 }} /> : null}
        {take?.closed ? (
          <Text style={{ color: c.danger, fontSize: 13 }}>This assessment is closed.</Text>
        ) : null}

        {q ? (
          <>
            <Text
              style={{
                fontSize: 19,
                fontWeight: '700',
                lineHeight: 26,
                letterSpacing: -0.2,
                color: c.text,
              }}
            >
              {q.prompt}
            </Text>
            {q.choices.length > 0 ? (
              <View style={{ gap: 11, marginTop: 22 }}>
                {q.choices.map((choice) => {
                  const selected = (answers[q.id] ?? [])[0] === choice;
                  return (
                    <Pressable
                      key={choice}
                      onPress={() => setAnswer(q.id, [choice])}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 13,
                        backgroundColor: selected ? c.primaryWeak : c.surface,
                        borderColor: selected ? c.primary : c.border,
                        borderWidth: selected ? 1.5 : 1,
                        borderRadius: 13,
                        paddingVertical: 15,
                        paddingHorizontal: 16,
                      }}
                    >
                      <View
                        style={{
                          width: 22,
                          height: 22,
                          borderRadius: 999,
                          borderWidth: 2,
                          borderColor: selected ? c.primary : c.border,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        {selected ? (
                          <View
                            style={{
                              width: 11,
                              height: 11,
                              borderRadius: 999,
                              backgroundColor: c.primary,
                            }}
                          />
                        ) : null}
                      </View>
                      <Text
                        style={{
                          fontSize: 14.5,
                          fontWeight: selected ? '700' : '600',
                          color: selected ? c.primary : c.text,
                        }}
                      >
                        {choice}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : (
              <View style={{ marginTop: 18 }}>
                <Text style={{ fontSize: 12, fontWeight: '700', color: c.muted, marginBottom: 8 }}>
                  Your answer
                </Text>
                <TextField
                  placeholder="Type your answer…"
                  multiline
                  value={String((answers[q.id] ?? [])[0] ?? '')}
                  onChangeText={(t) => setAnswer(q.id, t.length > 0 ? [t] : [])}
                  style={{ minHeight: 62, alignItems: 'flex-start' }}
                />
              </View>
            )}
          </>
        ) : null}

        <View style={{ flex: 1 }} />

        {submit.isError ? (
          <Text style={{ color: c.danger, fontSize: 13, marginBottom: 12 }}>
            Could not submit. Please try again.
          </Text>
        ) : null}

        {take !== undefined && q ? (
          <View style={{ flexDirection: 'row', gap: 12, marginTop: 18 }}>
            <IconButton
              name="chevron-left"
              size={54}
              iconSize={20}
              color={index === 0 ? c.faint : c.muted}
              onPress={() => setIndex((i) => Math.max(0, i - 1))}
            />
            {isLast ? (
              <PrimaryButton
                label={submit.isPending ? 'Submitting…' : 'Submit'}
                onPress={onSubmit}
                disabled={!canSubmit(take, answers) || submit.isPending}
                style={{ flex: 1 }}
              />
            ) : (
              <PrimaryButton
                label="Next question"
                onPress={() => setIndex((i) => Math.min(questions.length - 1, i + 1))}
                style={{ flex: 1 }}
              />
            )}
          </View>
        ) : null}
      </ScrollView>
    </Screen>
  );
};
