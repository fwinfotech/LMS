import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { MeetingsStackParamList } from '../navigation';
import { Avatar, Icon, Screen, Spinner, useColors } from '../ui';

type Props = NativeStackScreenProps<MeetingsStackParamList, 'Lobby'>;

/**
 * Lobby / waiting room (design import — Meetings #21). Waits for the host; after the host admits you it
 * advances to the in-call room (simulated here on a short timer).
 */
export const LobbyScreen = ({ route, navigation }: Props): ReactNode => {
  const c = useColors('light');
  const insets = useSafeAreaInsets();
  const { meetingId, title } = route.params;

  useEffect(() => {
    const t = setTimeout(() => navigation.replace('InCall', { meetingId, title }), 2600);
    return () => clearTimeout(t);
  }, [navigation, meetingId, title]);

  return (
    <Screen edges={['top', 'bottom']}>
      <View
        style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }}
      >
        <View style={{ width: 96, height: 96, alignItems: 'center', justifyContent: 'center' }}>
          <Spinner size={96} color={c.primary} />
          <View
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon name="video" size={34} color={c.primary} strokeWidth={1.7} />
          </View>
        </View>

        <Text
          style={{
            fontSize: 21,
            fontWeight: '700',
            letterSpacing: -0.3,
            color: c.text,
            marginTop: 30,
          }}
        >
          Waiting for the host
        </Text>
        <Text
          style={{
            fontSize: 14,
            color: c.muted,
            marginTop: 10,
            lineHeight: 21,
            textAlign: 'center',
          }}
        >
          You'll join automatically once the host lets you in. Hang tight.
        </Text>

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 9,
            backgroundColor: c.surface,
            borderColor: c.border,
            borderWidth: 1,
            borderRadius: 999,
            paddingVertical: 9,
            paddingHorizontal: 16,
            marginTop: 24,
          }}
        >
          <Avatar label="M" color="#0ea5e9" size={26} rounded={false} />
          <Text style={{ fontSize: 13, fontWeight: '700', color: c.text }}>{title}</Text>
          <Text style={{ fontSize: 12, color: c.faint }}>· Maya hosting</Text>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 18 }}>
          <Icon name="check" size={15} color={c.success} strokeWidth={2.4} />
          <Text style={{ fontSize: 12.5, color: c.success, fontWeight: '700' }}>
            Mic and camera ready
          </Text>
        </View>
      </View>

      <View style={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 8 }}>
        <Pressable
          onPress={() => navigation.goBack()}
          style={{
            backgroundColor: c.dangerWeak,
            borderRadius: 11,
            paddingVertical: 14,
            alignItems: 'center',
          }}
        >
          <Text style={{ color: c.danger, fontWeight: '700', fontSize: 15 }}>Leave</Text>
        </Pressable>
      </View>
    </Screen>
  );
};
