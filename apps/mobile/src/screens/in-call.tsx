import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { MeetingsStackParamList } from '../navigation';
import type { IconName } from '../ui';
import { Badge, GradientBox, GRADIENTS, Icon, useColors } from '../ui';

type Props = NativeStackScreenProps<MeetingsStackParamList, 'InCall'>;

/** In-call room (design import — Meetings #22): active speaker, participant filmstrip, control bar. */
export const InCallScreen = ({ route, navigation }: Props): ReactNode => {
  const c = useColors('light');
  const insets = useSafeAreaInsets();
  const { title } = route.params;
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(false);

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: c.inset,
        paddingTop: insets.top + 6,
        paddingBottom: insets.bottom + 10,
      }}
    >
      {/* Top bar */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingHorizontal: 18,
          paddingVertical: 8,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
          <Pressable
            onPress={() => navigation.goBack()}
            style={{
              width: 36,
              height: 36,
              borderRadius: 999,
              backgroundColor: c.surface,
              borderColor: c.border,
              borderWidth: 1,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon name="chevron-down" size={18} color={c.text} strokeWidth={2} />
          </Pressable>
          <View>
            <Text style={{ fontSize: 14, fontWeight: '700', color: c.text }}>{title}</Text>
            <Text style={{ fontSize: 11.5, color: c.muted }}>12:30</Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Badge label="REC" tone="danger" dot />
          <View
            style={{
              width: 36,
              height: 36,
              borderRadius: 999,
              backgroundColor: c.surface,
              borderColor: c.border,
              borderWidth: 1,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon name="video" size={18} color={c.text} strokeWidth={1.9} />
          </View>
        </View>
      </View>

      {/* Stage */}
      <View style={{ flex: 1, paddingHorizontal: 12, paddingTop: 4, gap: 8 }}>
        <GradientBox
          colors={GRADIENTS.course}
          radius={16}
          style={{ flex: 1, borderWidth: 2.5, borderColor: c.primary }}
        >
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <View
              style={{
                width: 104,
                height: 104,
                borderRadius: 999,
                backgroundColor: 'rgba(255,255,255,0.18)',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: '#fff', fontWeight: '800', fontSize: 42 }}>M</Text>
            </View>
          </View>
          <View
            style={{
              position: 'absolute',
              left: 12,
              bottom: 12,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              backgroundColor: 'rgba(10,12,18,0.55)',
              borderRadius: 999,
              paddingVertical: 6,
              paddingHorizontal: 12,
            }}
          >
            <Text style={{ fontSize: 12.5, fontWeight: '700', color: '#fff' }}>Maya Iyer</Text>
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: 13 }}>
              <View style={{ width: 3, height: 7, borderRadius: 2, backgroundColor: '#34d399' }} />
              <View style={{ width: 3, height: 13, borderRadius: 2, backgroundColor: '#34d399' }} />
              <View style={{ width: 3, height: 6, borderRadius: 2, backgroundColor: '#34d399' }} />
            </View>
          </View>
        </GradientBox>

        {/* Filmstrip */}
        <View style={{ flexDirection: 'row', gap: 8, height: 90 }}>
          <FilmTile gradient={GRADIENTS.sky} initial="K" name="Karan" />
          <FilmTile gradient={GRADIENTS.green} initial="T" name="Tara" muted />
          <FilmTile gradient={['#2a3142', '#1f2430']} initial="A" name="You" border />
        </View>
      </View>

      {/* Controls */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingHorizontal: 16,
          paddingTop: 14,
        }}
      >
        <Control name={micOn ? 'mic' : 'mic-off'} on={micOn} onPress={() => setMicOn((v) => !v)} />
        <Control
          name={camOn ? 'video' : 'video-off'}
          danger={!camOn}
          onPress={() => setCamOn((v) => !v)}
        />
        <Control name="screen-share" />
        <Control name="hand" />
        <Control name="message" badge="3" />
        <Control name="users" />
        <Pressable
          onPress={() => navigation.goBack()}
          style={{
            width: 44,
            height: 44,
            borderRadius: 999,
            backgroundColor: c.danger,
            alignItems: 'center',
            justifyContent: 'center',
            shadowColor: c.danger,
            shadowOpacity: 0.5,
            shadowRadius: 10,
            shadowOffset: { width: 0, height: 6 },
            elevation: 5,
          }}
        >
          <View style={{ transform: [{ rotate: '135deg' }] }}>
            <Icon name="phone" size={21} color="#fff" />
          </View>
        </Pressable>
      </View>
    </View>
  );
};

function FilmTile({
  gradient,
  initial,
  name,
  muted = false,
  border = false,
}: {
  gradient: readonly string[];
  initial: string;
  name: string;
  muted?: boolean;
  border?: boolean;
}): ReactNode {
  const c = useColors('light');
  return (
    <GradientBox
      colors={gradient}
      radius={13}
      style={{ flex: 1, borderWidth: border ? 2 : 0, borderColor: c.primary }}
    >
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <View
          style={{
            width: 46,
            height: 46,
            borderRadius: 999,
            backgroundColor: 'rgba(255,255,255,0.2)',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ color: '#fff', fontWeight: '800', fontSize: 18 }}>{initial}</Text>
        </View>
      </View>
      <Text
        style={{
          position: 'absolute',
          left: 7,
          bottom: 7,
          fontSize: 10.5,
          fontWeight: '700',
          color: '#fff',
        }}
      >
        {name}
      </Text>
      {muted ? (
        <View
          style={{
            position: 'absolute',
            right: 7,
            bottom: 7,
            width: 22,
            height: 22,
            borderRadius: 999,
            backgroundColor: c.danger,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name="mic-off" size={12} color="#fff" strokeWidth={2.3} />
        </View>
      ) : null}
    </GradientBox>
  );
}

function Control({
  name,
  on = false,
  danger = false,
  badge,
  onPress,
}: {
  name: IconName;
  on?: boolean;
  danger?: boolean;
  badge?: string;
  onPress?: () => void;
}): ReactNode {
  const c = useColors('light');
  const bg = danger ? c.dangerWeak : c.surface;
  const fg = danger ? c.danger : c.text;
  return (
    <Pressable
      onPress={onPress}
      style={{
        width: 44,
        height: 44,
        borderRadius: 999,
        backgroundColor: bg,
        borderColor: danger ? 'transparent' : c.border,
        borderWidth: danger ? 0 : 1,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={name} size={20} color={on ? c.primary : fg} strokeWidth={1.9} />
      {badge ? (
        <View
          style={{
            position: 'absolute',
            top: -2,
            right: -2,
            minWidth: 17,
            height: 17,
            borderRadius: 999,
            backgroundColor: c.primary,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 2,
            borderColor: c.inset,
            paddingHorizontal: 3,
          }}
        >
          <Text style={{ color: '#fff', fontSize: 9.5, fontWeight: '800' }}>{badge}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}
