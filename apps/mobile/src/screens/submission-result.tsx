import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { useMySubmissions } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';
import { Card, Icon, PrimaryButton, Screen, SecondaryButton, useColors } from '../ui';

type Props = NativeStackScreenProps<RootStackParamList, 'SubmissionResult'>;

const PASS_MARK = 70;

/**
 * Submission result (design import — Assess #12). The learner's latest attempt — a score ring, pass/fail
 * banner and feedback, wired to `useMySubmissions`. (Per-section breakdown has no API field yet — a
 * documented backend gap; the overall score is the source of truth.)
 */
export const SubmissionResultScreen = ({ route, navigation }: Props): ReactNode => {
  const c = useColors('light');
  const { assessmentId } = route.params;
  const submissions = useMySubmissions(assessmentId);
  const latest = [...(submissions.data ?? [])].sort((a, b) => b.attemptNumber - a.attemptNumber)[0];

  const graded = latest?.status === 'graded' && latest.score !== null;
  const pct =
    graded && latest && latest.maxScore !== null && latest.maxScore > 0
      ? Math.round((latest.score! / latest.maxScore) * 100)
      : null;
  const passed = pct !== null && pct >= PASS_MARK;

  return (
    <Screen edges={['top', 'bottom']}>
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: 20,
          paddingTop: 20,
          paddingBottom: 20,
          flexGrow: 1,
        }}
      >
        {submissions.isLoading ? <ActivityIndicator style={{ marginVertical: 16 }} /> : null}

        {latest === undefined && !submissions.isLoading ? (
          <Text style={{ color: c.faint, fontSize: 13 }}>No submission yet.</Text>
        ) : null}

        {latest !== undefined ? (
          <View style={{ alignItems: 'center', flex: 1 }}>
            <ScoreRing
              pct={pct ?? 0}
              color={passed ? c.success : c.warn}
              track={c.inset}
              caption={
                graded && latest.maxScore !== null
                  ? `${latest.score} / ${latest.maxScore}`
                  : `Attempt ${latest.attemptNumber}`
              }
              big={pct !== null ? `${pct}%` : latest.status === 'graded' ? 'Done' : 'Sent'}
            />

            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 7,
                backgroundColor: passed ? c.successWeak : graded ? c.warnWeak : c.primaryWeak,
                borderRadius: 999,
                paddingVertical: 8,
                paddingHorizontal: 16,
                marginTop: 18,
              }}
            >
              <Icon
                name={passed ? 'check' : graded ? 'x' : 'clock'}
                size={16}
                color={passed ? c.success : graded ? c.warn : c.primary}
                strokeWidth={2.6}
              />
              <Text
                style={{
                  fontSize: 14,
                  fontWeight: '800',
                  color: passed ? c.success : graded ? c.warn : c.primary,
                }}
              >
                {passed ? 'Passed — well done!' : graded ? 'Not passed yet' : 'Awaiting grading'}
              </Text>
            </View>

            <Text style={{ fontSize: 13, color: c.muted, marginTop: 8, textAlign: 'center' }}>
              {graded
                ? `Passing score is ${PASS_MARK}%. Your result is recorded.`
                : 'Your submission was recorded and is awaiting grading.'}
            </Text>

            {latest.feedback ? (
              <Card style={{ width: '100%', marginTop: 20 }}>
                <Text style={{ fontSize: 13, fontWeight: '800', color: c.text, marginBottom: 8 }}>
                  Feedback
                </Text>
                <Text style={{ fontSize: 14, color: c.text, lineHeight: 20 }}>
                  {latest.feedback}
                </Text>
              </Card>
            ) : null}
          </View>
        ) : null}

        <View style={{ flexDirection: 'row', gap: 12, marginTop: 14 }}>
          <SecondaryButton
            label="Review answers"
            onPress={() => navigation.goBack()}
            style={{ flex: 1 }}
          />
          <PrimaryButton label="Continue" onPress={() => navigation.goBack()} style={{ flex: 1 }} />
        </View>
      </ScrollView>
    </Screen>
  );
};

function ScoreRing({
  pct,
  color,
  track,
  big,
  caption,
}: {
  pct: number;
  color: string;
  track: string;
  big: string;
  caption: string;
}): ReactNode {
  const c = useColors('light');
  const size = 168;
  const r = 72;
  const circumference = 2 * Math.PI * r;
  const offset = circumference * (1 - Math.max(0, Math.min(100, pct)) / 100);
  return (
    <View style={{ width: size, height: size, marginTop: 8 }}>
      <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <Circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={15} />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={15}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      <View
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ fontSize: 42, fontWeight: '700', letterSpacing: -1, color: c.text }}>
          {big}
        </Text>
        <Text style={{ fontSize: 12, color: c.muted, fontWeight: '600', marginTop: -2 }}>
          {caption}
        </Text>
      </View>
    </View>
  );
}
