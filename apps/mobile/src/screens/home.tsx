import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';

import { useCourse, useCourseProgress, useEnrollments, useProfile } from '../lib/data/hooks';
import { selectContinueLearning } from '../lib/data/mappers';
import type { RootStackParamList } from '../navigation';
import { useOfflineProgress } from '../offline/use-offline-progress';
import {
  Avatar,
  Card,
  GradientBox,
  GRADIENTS,
  Icon,
  IconTile,
  liftShadow,
  ProgressBar,
  Screen,
  useColors,
} from '../ui';

type Props = NativeStackScreenProps<RootStackParamList, 'Home'>;

const TILE_COLORS = ['#4f46e5', '#0ea5e9', '#15a34a', '#d97706'] as const;

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning,';
  if (h < 18) return 'Good afternoon,';
  return 'Good evening,';
}

/**
 * Mobile home (design import — Learn #3). LIVE: greeting from the real profile, a continue-learning
 * gradient hero with server progress, the offline-sync banner, and the real enrollment list. (Enrollments
 * carry no title, so each card resolves it via `GET /courses/:id` — a known backend gap.)
 */
export const HomeScreen = ({ navigation }: Props): ReactNode => {
  const c = useColors('light');
  const { pending, syncing, sync } = useOfflineProgress();
  const profile = useProfile();
  const enrollmentsQuery = useEnrollments();
  const enrollments = enrollmentsQuery.data ?? [];
  const hero = selectContinueLearning(enrollments, {});
  const name = profile.data?.displayName ?? 'Femto LMS learner';
  const initial = name.charAt(0).toUpperCase() || 'L';

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ paddingBottom: 28 }}>
        {/* Greeting */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: 20,
            paddingTop: 4,
            paddingBottom: 14,
          }}
        >
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 12.5, color: c.muted, fontWeight: '600' }}>{greeting()}</Text>
            <Text
              style={{
                fontSize: 21,
                fontWeight: '700',
                letterSpacing: -0.3,
                color: c.text,
                marginTop: 2,
              }}
              numberOfLines={1}
            >
              {name}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Pressable
              onPress={() => navigation.navigate('Profile')}
              style={{
                width: 38,
                height: 38,
                borderRadius: 11,
                backgroundColor: c.surface,
                borderColor: c.border,
                borderWidth: 1,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="bell" size={20} color={c.text} />
              <View
                style={{
                  position: 'absolute',
                  top: 7,
                  right: 8,
                  width: 9,
                  height: 9,
                  borderRadius: 5,
                  backgroundColor: c.danger,
                  borderWidth: 2,
                  borderColor: c.surface,
                }}
              />
            </Pressable>
            <Pressable onPress={() => navigation.navigate('Profile')}>
              <Avatar label={initial} color={c.primary} size={44} />
            </Pressable>
          </View>
        </View>

        <View style={{ paddingHorizontal: 20, gap: 16 }}>
          {/* Continue learning hero */}
          {hero !== null ? (
            <ContinueHero
              courseId={hero.courseId}
              onOpen={(title) => navigation.navigate('Course', { courseId: hero.courseId, title })}
            />
          ) : null}

          {/* Offline sync banner (real) */}
          {pending.length > 0 ? (
            <Card
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                backgroundColor: c.warnWeak,
                borderColor: c.warn,
              }}
            >
              <IconTile name="download" bg="#fff" color={c.warn} />
              <Text style={{ flex: 1, color: c.text, fontSize: 13, fontWeight: '600' }}>
                {pending.length} completion{pending.length === 1 ? '' : 's'} waiting to sync
              </Text>
              <Pressable
                onPress={() => void sync()}
                disabled={syncing}
                style={{
                  backgroundColor: c.warn,
                  borderRadius: 999,
                  paddingVertical: 8,
                  paddingHorizontal: 14,
                }}
              >
                <Text style={{ color: '#fff', fontWeight: '700', fontSize: 13 }}>
                  {syncing ? 'Syncing…' : 'Sync now'}
                </Text>
              </Pressable>
            </Card>
          ) : null}

          {/* Your courses */}
          <View
            style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
          >
            <Text style={{ fontSize: 15, fontWeight: '800', color: c.text }}>Your courses</Text>
            <Pressable onPress={() => navigation.navigate('Catalog')}>
              <Text style={{ fontSize: 12.5, fontWeight: '700', color: c.primary }}>See all</Text>
            </Pressable>
          </View>

          {enrollmentsQuery.isLoading ? <ActivityIndicator style={{ marginVertical: 8 }} /> : null}
          {enrollmentsQuery.isError ? (
            <Text style={{ color: c.danger, fontSize: 13 }}>
              Couldn’t load your courses. Pull to retry.
            </Text>
          ) : null}
          {!enrollmentsQuery.isLoading && !enrollmentsQuery.isError && enrollments.length === 0 ? (
            <Text style={{ color: c.faint, fontSize: 13 }}>
              You’re not enrolled in any courses yet.
            </Text>
          ) : null}

          <View style={{ gap: 10 }}>
            {enrollments.map((e, i) => (
              <CourseRow
                key={e.id}
                courseId={e.courseId}
                status={e.status}
                color={TILE_COLORS[i % TILE_COLORS.length]!}
                onOpen={(title) => navigation.navigate('Course', { courseId: e.courseId, title })}
              />
            ))}
          </View>

          {/* Live sessions entry (real navigation into the first course's live schedule) */}
          {enrollments[0] ? (
            <Card
              onPress={() =>
                navigation.navigate('LiveSessions', { courseId: enrollments[0]!.courseId })
              }
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}
            >
              <IconTile
                name="calendar"
                bg={c.accentWeak}
                color={c.accent}
                tile={46}
                iconSize={22}
              />
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <View
                    style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: c.accent }}
                  />
                  <Text
                    style={{
                      fontSize: 10.5,
                      fontWeight: '800',
                      color: c.accent,
                      letterSpacing: 0.4,
                    }}
                  >
                    LIVE SESSIONS
                  </Text>
                </View>
                <Text style={{ fontSize: 14.5, fontWeight: '700', color: c.text, marginTop: 4 }}>
                  Scheduled classes
                </Text>
                <Text style={{ fontSize: 12, color: c.muted, marginTop: 1 }}>
                  Join upcoming & watch recordings
                </Text>
              </View>
              <Icon name="chevron-right" size={18} color={c.faint} strokeWidth={2} />
            </Card>
          ) : null}

          {/* Certificates */}
          <Card
            onPress={() => navigation.navigate('Certificates')}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}
          >
            <IconTile name="award" bg={c.warn} color="#fff" />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: '700', color: c.text }}>
                Your certificates
              </Text>
              <Text style={{ fontSize: 12, color: c.faint, marginTop: 2 }}>Download or share</Text>
            </View>
            <Icon name="chevron-right" size={18} color={c.faint} strokeWidth={2} />
          </Card>
        </View>
      </ScrollView>
    </Screen>
  );
};

/** Continue-learning hero — resolves the course title + server progress, opens the player. */
function ContinueHero({
  courseId,
  onOpen,
}: {
  courseId: string;
  onOpen: (title: string) => void;
}): ReactNode {
  const c = useColors('light');
  const { data: course } = useCourse(courseId);
  const { data: progress } = useCourseProgress(courseId);
  const title = course?.title ?? 'Your course';
  const pct = progress?.percentage ?? 0;
  return (
    <GradientBox colors={GRADIENTS.hero} radius={18} style={liftShadow(c.primary)}>
      <View
        style={{
          position: 'absolute',
          top: -40,
          right: -30,
          width: 140,
          height: 140,
          borderRadius: 999,
          backgroundColor: 'rgba(255,255,255,0.10)',
        }}
      />
      <View style={{ padding: 18 }}>
        <Text
          style={{
            fontSize: 11,
            fontWeight: '700',
            letterSpacing: 1,
            color: 'rgba(255,255,255,0.85)',
          }}
        >
          CONTINUE LEARNING
        </Text>
        <Text
          style={{ fontSize: 17, fontWeight: '700', color: '#fff', marginTop: 9 }}
          numberOfLines={1}
        >
          {title}
        </Text>
        <Text style={{ fontSize: 13, color: 'rgba(255,255,255,0.82)', marginTop: 3 }}>
          Pick up where you left off
        </Text>
        <View style={{ marginTop: 15 }}>
          <ProgressBar value={pct} fill="#fff" track="rgba(255,255,255,0.25)" />
        </View>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginTop: 13,
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: '600', color: 'rgba(255,255,255,0.92)' }}>
            {pct}% complete
          </Text>
          <Pressable
            onPress={() => onOpen(title)}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 7,
              backgroundColor: '#fff',
              borderRadius: 999,
              paddingVertical: 9,
              paddingHorizontal: 16,
            }}
          >
            <Icon name="play" size={13} color={c.primary} />
            <Text style={{ color: c.primary, fontWeight: '700', fontSize: 13.5 }}>Resume</Text>
          </Pressable>
        </View>
      </View>
    </GradientBox>
  );
}

/** A single enrolled-course row — resolves its title via the course lookup. */
function CourseRow({
  courseId,
  status,
  color,
  onOpen,
}: {
  courseId: string;
  status: string;
  color: string;
  onOpen: (title: string) => void;
}): ReactNode {
  const c = useColors('light');
  const { data: course } = useCourse(courseId);
  const title = course?.title ?? 'Course';
  return (
    <Card
      onPress={() => onOpen(title)}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}
    >
      <IconTile name="code" bg={color} color="#fff" />
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 15, fontWeight: '700', color: c.text }} numberOfLines={1}>
          {title}
        </Text>
        <Text style={{ fontSize: 12, color: c.faint, marginTop: 2 }}>
          {status === 'completed' ? 'Completed · 100%' : 'In progress · tap to open'}
        </Text>
      </View>
      <Icon name="chevron-right" size={18} color={c.faint} strokeWidth={2} />
    </Card>
  );
}
