import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { nativeStyles, nativeTheme } from '@repo/ui-native';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';

import { useCourseLiveSessions } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';

type Props = NativeStackScreenProps<RootStackParamList, 'LiveSessions'>;

/** A course's live sessions (slice 213). Tap a session for details + to join. */
export const LiveSessionsScreen = ({ route, navigation }: Props): ReactNode => {
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  const { courseId } = route.params;
  const sessions = useCourseLiveSessions(courseId);
  const items = sessions.data ?? [];

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 14 }}>
      {sessions.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}
      {!sessions.isLoading && items.length === 0 ? (
        <Text style={s.rowSub}>No live sessions scheduled.</Text>
      ) : null}

      {items.map((session) => (
        <Pressable
          key={session.id}
          style={s.rowCard}
          onPress={() =>
            navigation.navigate('LiveSessionDetail', {
              sessionId: session.id,
              title: session.title,
            })
          }
        >
          <View style={s.iconTile(session.joinState === 'open' ? c.success : c.primary)}>
            <Text style={s.iconTileLabel}>🎥</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.rowTitle}>{session.title}</Text>
            <Text style={s.rowSub}>
              {session.startAt.length >= 10 ? session.startAt.slice(0, 10) : ''} ·{' '}
              {session.joinState}
            </Text>
          </View>
          <Text style={s.chevron}>›</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
};
