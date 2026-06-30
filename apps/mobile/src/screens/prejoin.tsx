import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { MeetingsStackParamList } from '../navigation';
import {
  Field,
  GradientBox,
  GRADIENTS,
  Icon,
  PrimaryButton,
  Screen,
  ScreenHeader,
  TextField,
  useColors,
} from '../ui';

type Props = NativeStackScreenProps<MeetingsStackParamList, 'Prejoin'>;

/** Prejoin / device check (design import — Meetings #20): self-preview, device pickers, display name. */
export const PrejoinScreen = ({ route, navigation }: Props): ReactNode => {
  const c = useColors('light');
  const insets = useSafeAreaInsets();
  const { meetingId, title } = route.params;
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [name, setName] = useState('Aanya Sharma');

  return (
    <Screen>
      <ScreenHeader title="Ready to join?" subtitle={title} onBack={() => navigation.goBack()} />
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: 20,
          paddingBottom: insets.bottom + 90,
          gap: 14,
        }}
      >
        {/* Self preview */}
        <GradientBox
          colors={['#2a2350', '#12101f']}
          variant="radial"
          radius={16}
          style={{ height: 248 }}
        >
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            {camOn ? (
              <View
                style={{
                  width: 96,
                  height: 96,
                  borderRadius: 999,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <GradientBox
                  colors={GRADIENTS.hero}
                  radius={999}
                  style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
                />
                <Text style={{ color: '#fff', fontWeight: '800', fontSize: 38 }}>A</Text>
              </View>
            ) : (
              <Icon name="video-off" size={40} color="rgba(255,255,255,0.5)" />
            )}
          </View>
          <View
            style={{
              position: 'absolute',
              left: 14,
              bottom: 14,
              backgroundColor: 'rgba(10,12,18,0.6)',
              borderRadius: 999,
              paddingVertical: 6,
              paddingHorizontal: 12,
            }}
          >
            <Text style={{ color: '#fff', fontSize: 12, fontWeight: '600' }}>Aanya (You)</Text>
          </View>
          <View
            style={{ position: 'absolute', right: 14, bottom: 14, flexDirection: 'row', gap: 9 }}
          >
            <PreviewToggle
              name={micOn ? 'mic' : 'mic-off'}
              active={micOn}
              onPress={() => setMicOn((v) => !v)}
            />
            <PreviewToggle
              name={camOn ? 'video' : 'video-off'}
              active={camOn}
              onPress={() => setCamOn((v) => !v)}
            />
          </View>
        </GradientBox>

        <View style={{ gap: 10 }}>
          <DeviceRow icon="mic" label="Microphone" value="MacBook Pro Mic" />
          <DeviceRow icon="video" label="Camera" value="FaceTime HD" />
        </View>

        <Field label="Display name">
          <TextField value={name} onChangeText={setName} placeholder="Your name" />
        </Field>
      </ScrollView>

      <View
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          paddingHorizontal: 20,
          paddingTop: 14,
          paddingBottom: insets.bottom + 14,
          backgroundColor: c.surface,
          borderTopWidth: 1,
          borderTopColor: c.border,
        }}
      >
        <PrimaryButton
          label="Join now"
          onPress={() => navigation.navigate('Lobby', { meetingId, title })}
        />
      </View>
    </Screen>
  );
};

function PreviewToggle({
  name,
  active,
  onPress,
}: {
  name: 'mic' | 'mic-off' | 'video' | 'video-off';
  active: boolean;
  onPress: () => void;
}): ReactNode {
  return (
    <Pressable
      onPress={onPress}
      style={{
        width: 42,
        height: 42,
        borderRadius: 999,
        backgroundColor: active ? 'rgba(255,255,255,0.16)' : '#e11d48',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={name} size={20} color="#fff" strokeWidth={1.9} />
    </Pressable>
  );
}

function DeviceRow({
  icon,
  label,
  value,
}: {
  icon: 'mic' | 'video';
  label: string;
  value: string;
}): ReactNode {
  const c = useColors('light');
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 11,
        backgroundColor: c.surface,
        borderColor: c.border,
        borderWidth: 1,
        borderRadius: 11,
        paddingVertical: 12,
        paddingHorizontal: 14,
      }}
    >
      <Icon name={icon} size={18} color={c.primary} strokeWidth={1.9} />
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 10.5, color: c.faint, fontWeight: '600' }}>{label}</Text>
        <Text style={{ fontSize: 13, fontWeight: '700', color: c.text }}>{value}</Text>
      </View>
      <Icon name="chevron-down" size={17} color={c.muted} strokeWidth={2} />
    </View>
  );
}
