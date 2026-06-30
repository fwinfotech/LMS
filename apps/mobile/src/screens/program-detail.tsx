import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { nativeStyles, nativeTheme } from '@repo/ui-native';
import type { ReactNode } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';

import { useProgramProgress } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';

type Props = NativeStackScreenProps<RootStackParamList, 'ProgramDetail'>;

/**
 * Program detail (slice 208): the learner's progress toward a program credential — required-course
 * completion and earned competencies. (No GET /programs/:id endpoint yet, so the title is generic — a
 * documented backend gap.)
 */
export const ProgramDetailScreen = ({ route }: Props): ReactNode => {
  const { programId } = route.params;
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  const progress = useProgramProgress(programId);
  const p = progress.data;

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 14 }}>
      {progress.isLoading ? <ActivityIndicator style={{ marginVertical: 24 }} /> : null}

      <View style={s.heroCard}>
        <Text style={s.heroEyebrow}>PROGRAM</Text>
        <Text style={s.heroTitle}>Program progress</Text>
        {p !== undefined ? <Text style={s.heroSub}>{p.percentage}% complete</Text> : null}
      </View>

      {p !== undefined ? (
        <View style={s.card}>
          <Text style={s.rowTitle}>Progress</Text>
          <View
            style={{
              height: 8,
              borderRadius: 99,
              backgroundColor: c.border,
              overflow: 'hidden',
              marginTop: 10,
            }}
          >
            <View
              style={{
                height: '100%',
                width: `${p.percentage}%`,
                backgroundColor: c.success,
                borderRadius: 99,
              }}
            />
          </View>
          <Text style={[s.rowSub, { marginTop: 8 }]}>
            {p.completedRequired}/{p.totalRequired} required courses ·{' '}
            {p.earnedCompetencyIds.length} competenc
            {p.earnedCompetencyIds.length === 1 ? 'y' : 'ies'} earned
          </Text>
        </View>
      ) : null}
    </ScrollView>
  );
};
