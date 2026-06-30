import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { nativeStyles, nativeTheme } from '@repo/ui-native';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';

import { useSignOut } from '../auth/use-sign-out';
import { useProfile } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';

type Props = NativeStackScreenProps<RootStackParamList, 'Profile'>;

/**
 * Profile (slice 210): the member's profile summary, links to Preferences + Security, and Sign out —
 * which runs the full fail-closed wipe (offline queue + downloads + keychain session) via useSignOut.
 */
export const ProfileScreen = ({ navigation }: Props): ReactNode => {
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  const profile = useProfile();
  const signOut = useSignOut();
  const p = profile.data;

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 14 }}>
      {profile.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}

      <View style={{ alignItems: 'center', gap: 8, paddingVertical: 8 }}>
        <View style={s.avatar(c.primary)}>
          <Text style={s.avatarLabel}>{(p?.displayName ?? 'L').charAt(0).toUpperCase()}</Text>
        </View>
        <Text style={{ color: c.text, fontSize: 18, fontWeight: '800' }}>
          {p?.displayName ?? 'Learner'}
        </Text>
        {p?.phone ? <Text style={{ color: c.muted, fontSize: 13 }}>{p.phone}</Text> : null}
      </View>

      <Pressable style={s.rowCard} onPress={() => navigation.navigate('Preferences')}>
        <View style={s.iconTile(c.primary)}>
          <Text style={s.iconTileLabel}>⚙</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.rowTitle}>Preferences</Text>
          <Text style={s.rowSub}>Language · notifications</Text>
        </View>
        <Text style={s.chevron}>›</Text>
      </Pressable>

      <Pressable style={s.rowCard} onPress={() => navigation.navigate('Security')}>
        <View style={s.iconTile(c.accent)}>
          <Text style={s.iconTileLabel}>🔒</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.rowTitle}>Security</Text>
          <Text style={s.rowSub}>Active sessions</Text>
        </View>
        <Text style={s.chevron}>›</Text>
      </Pressable>

      <Pressable style={s.rowCard} onPress={() => navigation.navigate('Support')}>
        <View style={s.iconTile(c.primary)}>
          <Text style={s.iconTileLabel}>🛟</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.rowTitle}>Support</Text>
          <Text style={s.rowSub}>Help &amp; tickets</Text>
        </View>
        <Text style={s.chevron}>›</Text>
      </Pressable>

      <Pressable style={s.rowCard} onPress={() => navigation.navigate('Consent')}>
        <View style={s.iconTile(c.success)}>
          <Text style={s.iconTileLabel}>🛡</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.rowTitle}>Privacy &amp; consent</Text>
          <Text style={s.rowSub}>Manage your data consent</Text>
        </View>
        <Text style={s.chevron}>›</Text>
      </Pressable>

      <Pressable
        style={[s.buttonPrimary, { backgroundColor: c.danger, marginTop: 8 }]}
        onPress={() => void signOut()}
        accessibilityRole="button"
      >
        <Text style={s.buttonPrimaryLabel}>Sign out</Text>
      </Pressable>
      <Text style={{ color: c.muted, fontSize: 12, textAlign: 'center' }}>
        Signing out removes downloaded content and your session from this device.
      </Text>
    </ScrollView>
  );
};
