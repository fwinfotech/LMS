import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';

import { useSignOut } from '../auth/use-sign-out';
import { useProfile } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';
import {
  Card,
  GradientBox,
  GRADIENTS,
  Icon,
  type IconName,
  IconTile,
  Screen,
  ScreenHeader,
  type Tone,
  useColors,
} from '../ui';

type Props = NativeStackScreenProps<RootStackParamList, 'Profile'>;

type SettingsRoute = 'Preferences' | 'Security' | 'OfflineDownloads' | 'Consent' | 'Support';
type Row = {
  key: SettingsRoute;
  icon: IconName;
  tone: Tone;
  title: string;
  sub: string;
};

const ROWS: Row[] = [
  {
    key: 'Preferences',
    icon: 'sliders',
    tone: 'primary',
    title: 'Preferences',
    sub: 'Language · notifications',
  },
  { key: 'Security', icon: 'lock', tone: 'accent', title: 'Security', sub: 'Active sessions' },
  {
    key: 'OfflineDownloads',
    icon: 'download',
    tone: 'success',
    title: 'Downloads',
    sub: 'Offline lessons & storage',
  },
  {
    key: 'Consent',
    icon: 'shield-check',
    tone: 'success',
    title: 'Privacy & consent',
    sub: 'Manage your data consent',
  },
  { key: 'Support', icon: 'mail', tone: 'warn', title: 'Support', sub: 'Help & tickets' },
];

/**
 * Profile (design import — Account #25): the member's profile summary, links to settings + support, and
 * Sign out — which runs the full fail-closed wipe (offline queue + downloads + keychain session) via
 * `useSignOut`. Wired to `useProfile`.
 */
export const ProfileScreen = ({ navigation }: Props): ReactNode => {
  const c = useColors('light');
  const profile = useProfile();
  const signOut = useSignOut();
  const p = profile.data;
  const name = p?.displayName ?? 'Learner';

  const tile = (tone: Tone): { bg: string; color: string } => {
    switch (tone) {
      case 'accent':
        return { bg: c.accentWeak, color: c.accent };
      case 'success':
        return { bg: c.successWeak, color: c.success };
      case 'warn':
        return { bg: c.warnWeak, color: c.warn };
      default:
        return { bg: c.primaryWeak, color: c.primary };
    }
  };

  return (
    <Screen>
      <ScreenHeader title="Profile" onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 28, gap: 16 }}>
        {profile.isLoading ? <ActivityIndicator style={{ marginVertical: 8 }} /> : null}

        {/* Identity */}
        <View style={{ alignItems: 'center', gap: 12, paddingVertical: 8 }}>
          <GradientBox
            colors={GRADIENTS.brand}
            radius={22}
            style={{ width: 78, height: 78, alignItems: 'center', justifyContent: 'center' }}
          >
            <Text style={{ color: '#fff', fontWeight: '800', fontSize: 32 }}>
              {name.charAt(0).toUpperCase()}
            </Text>
          </GradientBox>
          <View style={{ alignItems: 'center' }}>
            <Text style={{ fontSize: 20, fontWeight: '800', color: c.text }}>{name}</Text>
            {p?.phone ? (
              <Text style={{ color: c.muted, fontSize: 13, marginTop: 2 }}>{p.phone}</Text>
            ) : null}
          </View>
        </View>

        {/* Settings rows */}
        <Card style={{ padding: 4 }}>
          {ROWS.map((row, i) => {
            const t = tile(row.tone);
            return (
              <Pressable
                key={row.key}
                onPress={() => navigation.navigate(row.key)}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 13,
                  paddingVertical: 12,
                  paddingHorizontal: 11,
                  borderBottomWidth: i === ROWS.length - 1 ? 0 : 1,
                  borderBottomColor: c.border,
                }}
              >
                <IconTile name={row.icon} bg={t.bg} color={t.color} iconSize={19} />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 15, fontWeight: '700', color: c.text }}>
                    {row.title}
                  </Text>
                  <Text style={{ fontSize: 12, color: c.faint, marginTop: 2 }}>{row.sub}</Text>
                </View>
                <Icon name="chevron-right" size={18} color={c.faint} strokeWidth={2} />
              </Pressable>
            );
          })}
        </Card>

        {/* Sign out */}
        <Pressable
          onPress={() => void signOut()}
          accessibilityRole="button"
          style={{
            backgroundColor: c.dangerWeak,
            borderRadius: 11,
            paddingVertical: 15,
            alignItems: 'center',
          }}
        >
          <Text style={{ color: c.danger, fontWeight: '700', fontSize: 15 }}>Sign out</Text>
        </Pressable>
        <Text style={{ color: c.muted, fontSize: 12, textAlign: 'center' }}>
          Signing out removes downloaded content and your session from this device.
        </Text>
      </ScrollView>
    </Screen>
  );
};
