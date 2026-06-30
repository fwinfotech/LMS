import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';

import { useRevokeSession, useSessions } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';
import { Badge, Card, IconTile, Screen, ScreenHeader, useColors } from '../ui';

type Props = NativeStackScreenProps<RootStackParamList, 'Security'>;

/**
 * Security (design import). The member's active sessions with a revoke action for every session but the
 * current one (you can't sign yourself out from here — use Profile → Sign out). Wired to `useSessions`.
 */
export const SecurityScreen = ({ navigation }: Props): ReactNode => {
  const c = useColors('light');
  const sessions = useSessions();
  const revoke = useRevokeSession();
  const items = sessions.data ?? [];

  return (
    <Screen>
      <ScreenHeader
        title="Security"
        subtitle="Active sessions"
        onBack={() => navigation.goBack()}
      />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 28, gap: 12 }}>
        {sessions.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}
        {!sessions.isLoading && items.length === 0 ? (
          <Text style={{ color: c.faint, fontSize: 13 }}>No other active sessions.</Text>
        ) : null}

        {items.map((session) => (
          <Card key={session.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <IconTile name="lock" bg={c.primaryWeak} color={c.primary} iconSize={19} />
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                <Text
                  style={{ fontSize: 14.5, fontWeight: '700', color: c.text }}
                  numberOfLines={1}
                >
                  {session.device ?? 'Device'}
                </Text>
                {session.current ? <Badge label="This device" tone="success" /> : null}
              </View>
              <Text style={{ fontSize: 12, color: c.faint, marginTop: 2 }}>
                {session.ip ?? 'unknown ip'}
                {session.lastActiveAt.length >= 10 ? ` · ${session.lastActiveAt.slice(0, 10)}` : ''}
              </Text>
            </View>
            {!session.current ? (
              <Pressable
                onPress={() => revoke.mutate(session.id)}
                disabled={revoke.isPending}
                hitSlop={6}
              >
                <Text style={{ color: c.danger, fontSize: 13, fontWeight: '700' }}>Revoke</Text>
              </Pressable>
            ) : null}
          </Card>
        ))}
      </ScrollView>
    </Screen>
  );
};
