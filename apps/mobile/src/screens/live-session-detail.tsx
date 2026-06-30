import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { nativeStyles, nativeTheme } from '@repo/ui-native';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';

import { useJoinLiveSession, useLiveSession } from '../lib/data/hooks';
import type { JoinCoordinate } from '../lib/data/live-sessions';
import type { RootStackParamList } from '../navigation';

type Props = NativeStackScreenProps<RootStackParamList, 'LiveSessionDetail'>;

/**
 * Live-session detail (slice 213). Fetches the join coordinate; the actual WebRTC room is entered via
 * the conferencing fold (Meetings tab), so this confirms check-in and shows the mandated recording
 * notice when present.
 */
export const LiveSessionDetailScreen = ({ route }: Props): ReactNode => {
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  const { sessionId } = route.params;
  const session = useLiveSession(sessionId);
  const join = useJoinLiveSession();
  const [coordinate, setCoordinate] = useState<JoinCoordinate | null>(null);

  const sv = session.data;
  const onJoin = (): void => {
    join.mutate(sessionId, { onSuccess: (coord) => setCoordinate(coord) });
  };

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 14 }}>
      {session.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}

      {sv !== null && sv !== undefined ? (
        <>
          <View style={s.heroCard}>
            <Text style={s.heroEyebrow}>LIVE SESSION · {sv.joinState.toUpperCase()}</Text>
            <Text style={s.heroTitle}>{sv.title}</Text>
            {sv.startAt.length >= 10 ? (
              <Text style={s.heroSub}>{sv.startAt.slice(0, 10)}</Text>
            ) : null}
          </View>

          {sv.description ? (
            <Text style={{ color: c.text, fontSize: 14, lineHeight: 20 }}>{sv.description}</Text>
          ) : null}

          {sv.recordingEnabled ? (
            <Text style={{ color: c.warn, fontSize: 13 }}>This session may be recorded.</Text>
          ) : null}

          <Pressable
            style={[s.buttonPrimary, sv.joinState === 'open' ? null : { opacity: 0.5 }]}
            disabled={sv.joinState !== 'open' || join.isPending}
            onPress={onJoin}
          >
            <Text style={s.buttonPrimaryLabel}>
              {join.isPending ? 'Joining…' : sv.joinState === 'open' ? 'Join' : 'Not open yet'}
            </Text>
          </Pressable>

          {coordinate !== null ? (
            <View style={s.card}>
              <Text style={s.rowTitle}>You’re checked in</Text>
              <Text style={{ color: c.muted, fontSize: 13, marginTop: 6 }}>
                Open the Meetings tab to enter the room.
                {coordinate.recordingNotice ? ' Recording is active for this session.' : ''}
              </Text>
            </View>
          ) : null}
          {join.isError ? (
            <Text style={{ color: c.danger, fontSize: 13 }}>Could not join. Please try again.</Text>
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
};
