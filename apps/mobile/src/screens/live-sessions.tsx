import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';

import { useCourse, useCourseLiveSessions } from '../lib/data/hooks';
import type { LiveSessionView } from '../lib/data/live-sessions';
import type { RootStackParamList } from '../navigation';
import { Badge, Card, Icon, Screen, ScreenHeader, useColors } from '../ui';

type Props = NativeStackScreenProps<RootStackParamList, 'LiveSessions'>;

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const parseDay = (iso: string): { mon: string; day: string; time: string } => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { mon: '—', day: '--', time: '' };
  const hh = d.getHours();
  const mm = d.getMinutes().toString().padStart(2, '0');
  const ampm = hh >= 12 ? 'PM' : 'AM';
  const h12 = ((hh + 11) % 12) + 1;
  return {
    mon: MONTHS[d.getMonth()] ?? '',
    day: String(d.getDate()),
    time: `${h12}:${mm} ${ampm}`,
  };
};

/**
 * A course's live sessions (design import — Live #15). Live-now, upcoming and ended sessions, each
 * tappable for details + to join. Wired to `useCourseLiveSessions`.
 */
export const LiveSessionsScreen = ({ route, navigation }: Props): ReactNode => {
  const c = useColors('light');
  const { courseId } = route.params;
  const sessions = useCourseLiveSessions(courseId);
  const course = useCourse(courseId);
  const items = sessions.data ?? [];

  return (
    <Screen>
      <ScreenHeader
        title="Live sessions"
        subtitle={course.data?.title ?? 'Course'}
        onBack={() => navigation.goBack()}
      />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 28, gap: 12 }}>
        {sessions.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}
        {!sessions.isLoading && items.length === 0 ? (
          <Text style={{ color: c.faint, fontSize: 13 }}>No live sessions scheduled.</Text>
        ) : null}

        {items.map((session) => (
          <SessionCard
            key={session.id}
            session={session}
            onOpen={() =>
              navigation.navigate('LiveSessionDetail', {
                sessionId: session.id,
                title: session.title,
              })
            }
          />
        ))}
      </ScrollView>
    </Screen>
  );
};

function SessionCard({
  session,
  onOpen,
}: {
  session: LiveSessionView;
  onOpen: () => void;
}): ReactNode {
  const c = useColors('light');
  const { mon, day, time } = parseDay(session.startAt);
  const open = session.joinState === 'open';
  const ended = session.joinState === 'closed' || session.state === 'ended';

  if (open) {
    return (
      <Pressable onPress={onOpen}>
        <View
          style={{
            backgroundColor: c.surface,
            borderColor: c.danger,
            borderWidth: 1.5,
            borderRadius: 14,
            padding: 15,
            shadowColor: c.danger,
            shadowOpacity: 0.25,
            shadowRadius: 14,
            shadowOffset: { width: 0, height: 8 },
            elevation: 4,
          }}
        >
          <View
            style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
          >
            <Badge label="LIVE NOW" tone="danger" dot />
            <Text style={{ fontSize: 12, color: c.muted }}>In progress</Text>
          </View>
          <Text style={{ fontSize: 15.5, fontWeight: '700', color: c.text, marginTop: 11 }}>
            {session.title}
          </Text>
          <View
            style={{
              backgroundColor: c.danger,
              borderRadius: 11,
              paddingVertical: 13,
              alignItems: 'center',
              marginTop: 13,
            }}
          >
            <Text style={{ color: '#fff', fontWeight: '700', fontSize: 14.5 }}>
              Join live session
            </Text>
          </View>
        </View>
      </Pressable>
    );
  }

  return (
    <Card onPress={onOpen}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 13 }}>
        <View
          style={{
            width: 48,
            height: 48,
            borderRadius: 12,
            backgroundColor: ended ? c.inset : c.primaryWeak,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ fontSize: 9, fontWeight: '800', color: ended ? c.muted : c.primary }}>
            {mon}
          </Text>
          <Text
            style={{
              fontSize: 18,
              fontWeight: '800',
              lineHeight: 18,
              color: ended ? c.muted : c.primary,
            }}
          >
            {day}
          </Text>
        </View>
        <View style={{ flex: 1 }}>
          <View
            style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
          >
            <Text
              style={{ fontSize: 14.5, fontWeight: '700', color: c.text, flex: 1 }}
              numberOfLines={1}
            >
              {session.title}
            </Text>
            <Badge label={ended ? 'Ended' : 'Open'} tone={ended ? 'neutral' : 'success'} />
          </View>
          <Text style={{ fontSize: 12, color: c.muted, marginTop: 3 }}>
            {mon} {day} · {time}
          </Text>
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 9, marginTop: 13 }}>
        <View
          style={{
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 7,
            backgroundColor: ended ? c.inset : c.primaryWeak,
            borderRadius: 10,
            paddingVertical: 11,
          }}
        >
          {ended ? <Icon name="play" size={15} color={c.text} /> : null}
          <Text style={{ color: ended ? c.text : c.primary, fontWeight: '700', fontSize: 13.5 }}>
            {ended ? 'Watch recording' : 'Set reminder'}
          </Text>
        </View>
      </View>
    </Card>
  );
}
