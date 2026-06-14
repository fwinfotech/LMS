import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { nativeStyles, nativeTheme } from '@repo/ui-native';
import { Pressable, ScrollView, Text, View } from 'react-native';

import type { RootStackParamList } from '../navigation';
import { useOfflineProgress } from '../offline/use-offline-progress';

type Props = NativeStackScreenProps<RootStackParamList, 'Home'>;

const COURSES = [
  { id: 'course1', title: 'Foundations of Lumen' },
  { id: 'course2', title: 'Assessment Design' },
];

/** Mobile home (032): continue-learning tiles + the offline sync status banner. */
export const HomeScreen = ({ navigation }: Props) => {
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  const { pending, syncing, sync } = useOfflineProgress();

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 12 }}>
      {pending.length > 0 && (
        <View style={[s.card, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}>
          <Text style={{ flex: 1, color: c.text }}>
            {pending.length} completion{pending.length === 1 ? '' : 's'} waiting to sync
          </Text>
          <Pressable style={s.buttonPrimary} disabled={syncing} onPress={() => void sync()}>
            <Text style={s.buttonPrimaryLabel}>{syncing ? 'Syncing…' : 'Sync now'}</Text>
          </Pressable>
        </View>
      )}

      <Text style={{ fontSize: 20, fontWeight: '800', color: c.text }}>Continue learning</Text>
      {COURSES.map((course) => (
        <Pressable
          key={course.id}
          style={s.card}
          onPress={() =>
            navigation.navigate('Course', { courseId: course.id, title: course.title })
          }
        >
          <Text style={{ fontSize: 16, fontWeight: '700', color: c.text }}>{course.title}</Text>
          <Text style={{ marginTop: 4, color: c.muted }}>Tap to open the player</Text>
        </Pressable>
      ))}

      <Pressable style={s.card} onPress={() => navigation.navigate('Certificates')}>
        <Text style={{ fontSize: 16, fontWeight: '700', color: c.text }}>My certificates →</Text>
      </Pressable>
    </ScrollView>
  );
};
