import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { nativeStyles, nativeTheme } from '@repo/ui-native';
import { Pressable, ScrollView, Text, View } from 'react-native';

import type { RootStackParamList } from '../navigation';
import { useOfflineProgress } from '../offline/use-offline-progress';

type Props = NativeStackScreenProps<RootStackParamList, 'Home'>;

const COURSES = [
  { id: 'course1', title: 'Foundations of Lumen', accentKey: 'primary' as const },
  { id: 'course2', title: 'Assessment Design', accentKey: 'accent' as const },
];

/** Mobile home (036) — pixel-perfect to the handoff (design-spec §5.1): greeting, continue hero,
 *  course list, and the real offline-sync banner. Content is on-device/demo (mobile API wiring = follow-up). */
export const HomeScreen = ({ navigation }: Props) => {
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  const { pending, syncing, sync } = useOfflineProgress();
  const featured = COURSES[0]!;

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 14 }}>
      {/* Greeting */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={s.avatar(c.primary)}>
          <Text style={s.avatarLabel}>LU</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.muted, fontSize: 12 }}>Welcome back</Text>
          <Text style={{ color: c.text, fontSize: 16, fontWeight: '800' }}>Lumen learner</Text>
        </View>
        <View style={s.iconButton}>
          <Text style={{ color: c.muted, fontSize: 16 }}>🔔</Text>
          <View
            style={{
              position: 'absolute',
              top: 8,
              right: 9,
              width: 7,
              height: 7,
              borderRadius: 4,
              backgroundColor: c.danger,
            }}
          />
        </View>
      </View>

      {/* Continue hero */}
      <View style={s.heroCard}>
        <Text style={s.heroEyebrow}>CONTINUE LEARNING</Text>
        <Text style={s.heroTitle}>{featured.title}</Text>
        <Text style={s.heroSub}>Pick up where you left off</Text>
        <Pressable
          style={s.whiteButton}
          onPress={() =>
            navigation.navigate('Course', { courseId: featured.id, title: featured.title })
          }
        >
          <Text style={s.whiteButtonLabel}>▶ Resume lesson</Text>
        </Pressable>
      </View>

      {/* Offline sync banner (real feature) */}
      {pending.length > 0 ? (
        <View style={[s.rowCard, { backgroundColor: c.warnWeak, borderColor: c.warn }]}>
          <Text style={{ flex: 1, color: c.text, fontSize: 13, fontWeight: '600' }}>
            {pending.length} completion{pending.length === 1 ? '' : 's'} waiting to sync
          </Text>
          <Pressable style={s.buttonPrimary} disabled={syncing} onPress={() => void sync()}>
            <Text style={s.buttonPrimaryLabel}>{syncing ? 'Syncing…' : 'Sync now'}</Text>
          </Pressable>
        </View>
      ) : null}

      {/* My courses */}
      <Text style={s.sectionTitle}>My courses</Text>
      {COURSES.map((course) => (
        <Pressable
          key={course.id}
          style={s.rowCard}
          onPress={() =>
            navigation.navigate('Course', { courseId: course.id, title: course.title })
          }
        >
          <View style={s.iconTile(c[course.accentKey])}>
            <Text style={s.iconTileLabel}>{course.title.charAt(0)}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.rowTitle}>{course.title}</Text>
            <Text style={s.rowSub}>Tap to open the player</Text>
          </View>
          <Text style={s.chevron}>›</Text>
        </Pressable>
      ))}

      {/* Certificates */}
      <Pressable style={s.rowCard} onPress={() => navigation.navigate('Certificates')}>
        <View style={s.iconTile(c.success)}>
          <Text style={s.iconTileLabel}>★</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.rowTitle}>My certificates</Text>
          <Text style={s.rowSub}>Verifiable · shareable</Text>
        </View>
        <Text style={s.chevron}>›</Text>
      </Pressable>
    </ScrollView>
  );
};
