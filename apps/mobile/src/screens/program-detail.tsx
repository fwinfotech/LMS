import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useProgramProgress } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';
import {
  Card,
  GradientBox,
  GRADIENTS,
  Icon,
  PrimaryButton,
  ProgressBar,
  SectionTitle,
  useColors,
} from '../ui';

type Props = NativeStackScreenProps<RootStackParamList, 'ProgramDetail'>;

/**
 * Program detail (design import — Learn #7). The learner's progress toward a program credential — required
 * courses and earned competencies, wired to `useProgramProgress`. (No GET /programs/:id endpoint yet, so
 * course titles are generic — a documented backend gap; the path is synthesized from the real counts.)
 */
export const ProgramDetailScreen = ({ route, navigation }: Props): ReactNode => {
  const { programId } = route.params;
  const c = useColors('light');
  const insets = useSafeAreaInsets();
  const progress = useProgramProgress(programId);
  const p = progress.data;

  const total = p?.totalRequired ?? 0;
  const done = p?.completedRequired ?? 0;
  const steps = Array.from({ length: Math.max(total, done) }, (_, i) => i);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={{ paddingBottom: p?.nextCourseId ? 110 : 28 }}>
        <GradientBox colors={GRADIENTS.program} style={{ paddingTop: insets.top + 14 }}>
          <View style={{ paddingHorizontal: 20, paddingBottom: 22 }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <Pressable
                onPress={() => navigation.goBack()}
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 999,
                  backgroundColor: 'rgba(255,255,255,0.16)',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Icon name="chevron-left" size={20} color="#fff" strokeWidth={2.1} />
              </Pressable>
              <View
                style={{
                  backgroundColor: 'rgba(255,255,255,0.18)',
                  borderRadius: 999,
                  paddingVertical: 5,
                  paddingHorizontal: 11,
                }}
              >
                <Text
                  style={{ color: '#fff', fontSize: 10.5, fontWeight: '800', letterSpacing: 0.8 }}
                >
                  CAREER TRACK
                </Text>
              </View>
            </View>
            <Text
              style={{
                fontSize: 23,
                fontWeight: '700',
                color: '#fff',
                marginTop: 16,
                letterSpacing: -0.3,
              }}
            >
              Program progress
            </Text>
            <Text style={{ fontSize: 13, color: 'rgba(255,255,255,0.82)', marginTop: 5 }}>
              {total} courses · Certificate on completion
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 16 }}>
              <View style={{ flex: 1 }}>
                <ProgressBar
                  value={p?.percentage ?? 0}
                  fill="#34d399"
                  track="rgba(255,255,255,0.2)"
                />
              </View>
              <Text style={{ fontSize: 12, fontWeight: '700', color: '#fff' }}>
                {p?.percentage ?? 0}%
              </Text>
            </View>
            <Text style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.8)', marginTop: 7 }}>
              {done} of {total} courses complete · {p?.earnedCompetencyIds.length ?? 0} competenc
              {(p?.earnedCompetencyIds.length ?? 0) === 1 ? 'y' : 'ies'} earned
            </Text>
          </View>
        </GradientBox>

        <View style={{ paddingHorizontal: 20, paddingTop: 18 }}>
          <SectionTitle style={{ marginBottom: 12 }}>Your path</SectionTitle>
          {progress.isLoading ? <ActivityIndicator style={{ marginVertical: 16 }} /> : null}
          <View style={{ gap: 10 }}>
            {steps.map((i) => {
              const isDone = i < done;
              const isCurrent = i === done;
              return (
                <Card
                  key={i}
                  flat
                  inset={!isDone && !isCurrent}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    borderColor: isCurrent ? c.primary : c.border,
                  }}
                >
                  <PathDot index={i} done={isDone} current={isCurrent} />
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        fontSize: 14.5,
                        fontWeight: '700',
                        color: isDone || isCurrent ? c.text : c.muted,
                      }}
                    >
                      Required course {i + 1}
                    </Text>
                    {isDone ? (
                      <Text
                        style={{
                          fontSize: 11.5,
                          color: c.success,
                          fontWeight: '700',
                          marginTop: 2,
                        }}
                      >
                        Completed
                      </Text>
                    ) : isCurrent ? (
                      <Text
                        style={{
                          fontSize: 11.5,
                          color: c.primary,
                          fontWeight: '700',
                          marginTop: 3,
                        }}
                      >
                        In progress
                      </Text>
                    ) : (
                      <Text style={{ fontSize: 11.5, color: c.faint, marginTop: 2 }}>
                        Locked — finish the previous course first
                      </Text>
                    )}
                  </View>
                </Card>
              );
            })}
          </View>
        </View>
      </ScrollView>

      {p?.nextCourseId ? (
        <View
          style={{
            position: 'absolute',
            bottom: 0,
            left: 0,
            right: 0,
            paddingHorizontal: 20,
            paddingTop: 14,
            paddingBottom: insets.bottom + 14,
            backgroundColor: c.surface,
            borderTopWidth: 1,
            borderTopColor: c.border,
          }}
        >
          <PrimaryButton
            label="Continue program"
            icon="play"
            onPress={() => navigation.navigate('CourseDetail', { courseId: p.nextCourseId! })}
          />
        </View>
      ) : null}
    </View>
  );
};

function PathDot({
  index,
  done,
  current,
}: {
  index: number;
  done: boolean;
  current: boolean;
}): ReactNode {
  const c = useColors('light');
  if (done) {
    return (
      <View
        style={{
          width: 34,
          height: 34,
          borderRadius: 999,
          backgroundColor: c.success,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name="check" size={17} color="#fff" strokeWidth={3} />
      </View>
    );
  }
  if (current) {
    return (
      <View
        style={{
          width: 34,
          height: 34,
          borderRadius: 999,
          backgroundColor: c.primary,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ color: '#fff', fontWeight: '800', fontSize: 15 }}>{index + 1}</Text>
      </View>
    );
  }
  return (
    <View
      style={{
        width: 34,
        height: 34,
        borderRadius: 999,
        backgroundColor: c.inset,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name="lock" size={15} color={c.faint} strokeWidth={2} />
    </View>
  );
}
