import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { nativeStyles, nativeTheme } from '@repo/ui-native';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';

import { useCourse, useEnrollments } from '../lib/data/hooks';
import { selectContinueLearning } from '../lib/data/mappers';
import type { RootStackParamList } from '../navigation';
import { useOfflineProgress } from '../offline/use-offline-progress';

type Props = NativeStackScreenProps<RootStackParamList, 'Home'>;

/**
 * Mobile home (slice 206) — now LIVE: real enrollments from `/me/enrollments`, course titles resolved
 * per card, a continue-learning hero, and the real offline-sync banner. (Enrollments carry no title, so
 * each card resolves it via `GET /courses/:id` — a backend gap noted in the plan.)
 */
export const HomeScreen = ({ navigation }: Props): ReactNode => {
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  const { pending, syncing, sync } = useOfflineProgress();
  const enrollmentsQuery = useEnrollments();
  const enrollments = enrollmentsQuery.data ?? [];
  const hero = selectContinueLearning(enrollments, {});

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 14 }}>
      {/* Greeting */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Pressable
          style={s.avatar(c.primary)}
          onPress={() => navigation.navigate('Profile')}
          accessibilityRole="button"
          accessibilityLabel="Open profile"
        >
          <Text style={s.avatarLabel}>LU</Text>
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.muted, fontSize: 12 }}>Welcome back</Text>
          <Text style={{ color: c.text, fontSize: 16, fontWeight: '800' }}>Lumen learner</Text>
        </View>
        <Pressable style={s.iconButton} onPress={() => navigation.navigate('Profile')}>
          <Text style={{ color: c.muted, fontSize: 16 }}>🔔</Text>
        </Pressable>
      </View>

      {/* Continue hero (real) */}
      {hero !== null ? (
        <ContinueHero
          courseId={hero.courseId}
          onOpen={(title) => navigation.navigate('Course', { courseId: hero.courseId, title })}
        />
      ) : null}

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

      {/* My courses (real) */}
      <Text style={s.sectionTitle}>My courses</Text>
      {enrollmentsQuery.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}
      {enrollmentsQuery.isError ? (
        <Text style={{ color: c.danger, fontSize: 13 }}>
          Couldn’t load your courses. Pull to retry.
        </Text>
      ) : null}
      {!enrollmentsQuery.isLoading && !enrollmentsQuery.isError && enrollments.length === 0 ? (
        <Text style={s.rowSub}>You’re not enrolled in any courses yet.</Text>
      ) : null}
      {enrollments.map((e) => (
        <EnrollmentRow
          key={e.id}
          courseId={e.courseId}
          onOpen={(title) => navigation.navigate('Course', { courseId: e.courseId, title })}
        />
      ))}

      {/* Browse catalog */}
      <Pressable style={s.rowCard} onPress={() => navigation.navigate('Catalog')}>
        <View style={s.iconTile(c.accent)}>
          <Text style={s.iconTileLabel}>🔎</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.rowTitle}>Browse catalog</Text>
          <Text style={s.rowSub}>Find new courses to enroll in</Text>
        </View>
        <Text style={s.chevron}>›</Text>
      </Pressable>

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

/** Continue-learning hero — resolves the course title and opens the player. */
function ContinueHero({
  courseId,
  onOpen,
}: {
  courseId: string;
  onOpen: (title: string) => void;
}): ReactNode {
  const s = nativeStyles('light');
  const { data: course } = useCourse(courseId);
  const title = course?.title ?? 'Your course';
  return (
    <View style={s.heroCard}>
      <Text style={s.heroEyebrow}>CONTINUE LEARNING</Text>
      <Text style={s.heroTitle}>{title}</Text>
      <Text style={s.heroSub}>Pick up where you left off</Text>
      <Pressable style={s.whiteButton} onPress={() => onOpen(title)}>
        <Text style={s.whiteButtonLabel}>▶ Resume lesson</Text>
      </Pressable>
    </View>
  );
}

/** A single enrolled-course row — resolves its title via the course lookup. */
function EnrollmentRow({
  courseId,
  onOpen,
}: {
  courseId: string;
  onOpen: (title: string) => void;
}): ReactNode {
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  const { data: course } = useCourse(courseId);
  const title = course?.title ?? 'Course';
  return (
    <Pressable style={s.rowCard} onPress={() => onOpen(title)}>
      <View style={s.iconTile(c.primary)}>
        <Text style={s.iconTileLabel}>{title.charAt(0).toUpperCase() || 'C'}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={s.rowTitle}>{title}</Text>
        <Text style={s.rowSub}>Tap to open the player</Text>
      </View>
      <Text style={s.chevron}>›</Text>
    </Pressable>
  );
}
