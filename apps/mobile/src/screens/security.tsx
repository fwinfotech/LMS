import { nativeStyles, nativeTheme } from '@repo/ui-native';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';

import { useRevokeSession, useSessions } from '../lib/data/hooks';

/**
 * Security (slice 210): the member's active sessions with a revoke action for every session but the
 * current one (you can't sign yourself out from here — use Profile → Sign out).
 */
export const SecurityScreen = (): ReactNode => {
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  const sessions = useSessions();
  const revoke = useRevokeSession();

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 14 }}>
      <Text style={s.sectionTitle}>Active sessions</Text>
      {sessions.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}
      {!sessions.isLoading && (sessions.data ?? []).length === 0 ? (
        <Text style={s.rowSub}>No other active sessions.</Text>
      ) : null}

      {(sessions.data ?? []).map((session) => (
        <View key={session.id} style={s.rowCard}>
          <View style={{ flex: 1 }}>
            <Text style={s.rowTitle}>
              {session.device ?? 'Device'}
              {session.current ? ' · this device' : ''}
            </Text>
            <Text style={s.rowSub}>
              {session.ip ?? 'unknown ip'}
              {session.lastActiveAt.length >= 10 ? ` · ${session.lastActiveAt.slice(0, 10)}` : ''}
            </Text>
          </View>
          {!session.current ? (
            <Pressable onPress={() => revoke.mutate(session.id)} disabled={revoke.isPending}>
              <Text style={{ color: c.danger, fontSize: 13, fontWeight: '700' }}>Revoke</Text>
            </Pressable>
          ) : null}
        </View>
      ))}
    </ScrollView>
  );
};
