import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useJoinLiveSession, useLiveSession } from '../lib/data/hooks';
import type { JoinCoordinate } from '../lib/data/live-sessions';
import type { RootStackParamList } from '../navigation';
import {
  Avatar,
  Card,
  GradientBox,
  GRADIENTS,
  Icon,
  PrimaryButton,
  SectionTitle,
  useColors,
} from '../ui';

type Props = NativeStackScreenProps<RootStackParamList, 'LiveSessionDetail'>;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmt = (iso: string): { date: string; time: string } => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { date: '—', time: '—' };
  const hh = d.getHours();
  const mm = d.getMinutes().toString().padStart(2, '0');
  const h12 = ((hh + 11) % 12) + 1;
  return {
    date: `${MONTHS[d.getMonth()]} ${d.getDate()}`,
    time: `${h12}:${mm} ${hh >= 12 ? 'PM' : 'AM'}`,
  };
};

/**
 * Live-session detail (design import — Live #16). Fetches the join coordinate, confirms check-in, offers
 * the provider's join link, and shows the mandated recording notice. Wired to `useLiveSession` +
 * `useJoinLiveSession`.
 */
export const LiveSessionDetailScreen = ({ route, navigation }: Props): ReactNode => {
  const c = useColors('light');
  const insets = useSafeAreaInsets();
  const { sessionId } = route.params;
  const session = useLiveSession(sessionId);
  const join = useJoinLiveSession();
  const [coordinate, setCoordinate] = useState<JoinCoordinate | null>(null);

  const sv = session.data;
  const when = sv ? fmt(sv.startAt) : { date: '—', time: '—' };
  const open = sv?.joinState === 'open';
  const onJoin = (): void => join.mutate(sessionId, { onSuccess: (coord) => setCoordinate(coord) });

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 110 }}>
        <GradientBox colors={GRADIENTS.live} style={{ paddingTop: insets.top + 14 }}>
          <View
            style={{
              paddingHorizontal: 20,
              paddingBottom: 22,
              minHeight: 150,
              justifyContent: 'space-between',
            }}
          >
            <Pressable
              onPress={() => navigation.goBack()}
              style={{
                width: 38,
                height: 38,
                borderRadius: 999,
                backgroundColor: 'rgba(255,255,255,0.16)',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="chevron-left" size={20} color="#fff" strokeWidth={2.1} />
            </Pressable>
            <View>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  alignSelf: 'flex-start',
                  backgroundColor: 'rgba(255,255,255,0.18)',
                  borderRadius: 999,
                  paddingVertical: 6,
                  paddingHorizontal: 12,
                }}
              >
                <Icon name="clock" size={14} color="#fff" strokeWidth={2.2} />
                <Text style={{ color: '#fff', fontSize: 11, fontWeight: '800' }}>
                  {open ? 'Room open now' : `Starts ${when.date}`}
                </Text>
              </View>
              <Text
                style={{
                  fontSize: 22,
                  fontWeight: '700',
                  color: '#fff',
                  marginTop: 12,
                  letterSpacing: -0.3,
                  lineHeight: 28,
                }}
              >
                {sv?.title ?? 'Live session'}
              </Text>
            </View>
          </View>
        </GradientBox>

        <View style={{ paddingHorizontal: 20, paddingTop: 18 }}>
          {session.isLoading ? <ActivityIndicator style={{ marginVertical: 16 }} /> : null}

          <View style={{ flexDirection: 'row', gap: 11 }}>
            <InfoTile icon="calendar" label="Date" value={when.date} />
            <InfoTile icon="clock" label="Time" value={when.time} />
          </View>

          <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 11, marginTop: 14 }}>
            <Avatar label="H" color={c.success} size={42} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14, fontWeight: '700', color: c.text }}>Session host</Text>
              <Text style={{ fontSize: 12, color: c.muted }}>
                {sv ? `${sv.expectedDurationMinutes} min · ${sv.joinState}` : 'Host'}
              </Text>
            </View>
          </Card>

          {sv?.description ? (
            <>
              <SectionTitle style={{ marginTop: 18 }}>About this session</SectionTitle>
              <Text style={{ fontSize: 13.5, color: c.muted, lineHeight: 21, marginTop: 8 }}>
                {sv.description}
              </Text>
            </>
          ) : null}

          {sv?.recordingEnabled ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 9,
                backgroundColor: c.inset,
                borderRadius: 11,
                padding: 13,
                marginTop: 16,
              }}
            >
              <Icon name="camera" size={17} color={c.muted} strokeWidth={1.9} />
              <Text style={{ fontSize: 12.5, color: c.muted, fontWeight: '600', flex: 1 }}>
                This session may be recorded.
              </Text>
            </View>
          ) : null}

          {coordinate !== null ? (
            <Card style={{ marginTop: 14, backgroundColor: c.successWeak, borderColor: c.success }}>
              <Text style={{ fontSize: 14, fontWeight: '700', color: c.success }}>
                You’re checked in
              </Text>
              {coordinate.recordingNotice ? (
                <Text style={{ color: c.muted, fontSize: 13, marginTop: 6, lineHeight: 19 }}>
                  Recording is active for this session.
                </Text>
              ) : null}
              {coordinate.joinUrl !== null ? (
                <Pressable
                  accessibilityRole="link"
                  onPress={() => {
                    if (coordinate.joinUrl !== null) void Linking.openURL(coordinate.joinUrl);
                  }}
                  style={{ marginTop: 8 }}
                >
                  <Text style={{ color: c.success, fontSize: 13, fontWeight: '700' }}>
                    Open the session room
                  </Text>
                </Pressable>
              ) : null}
            </Card>
          ) : null}
          {join.isError ? (
            <Text style={{ color: c.danger, fontSize: 13, marginTop: 12 }}>
              Could not join. Please try again.
            </Text>
          ) : null}
        </View>
      </ScrollView>

      <View
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          flexDirection: 'row',
          gap: 12,
          paddingHorizontal: 20,
          paddingTop: 14,
          paddingBottom: insets.bottom + 14,
          backgroundColor: c.surface,
          borderTopWidth: 1,
          borderTopColor: c.border,
        }}
      >
        <View
          style={{
            width: 54,
            borderRadius: 11,
            borderWidth: 1,
            borderColor: c.border,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name="calendar-plus" size={20} color={c.text} strokeWidth={1.9} />
        </View>
        <PrimaryButton
          label={join.isPending ? 'Joining…' : open ? 'Join session' : 'Not open yet'}
          onPress={onJoin}
          disabled={!open || join.isPending}
          style={{ flex: 1 }}
        />
      </View>
    </View>
  );
};

function InfoTile({
  icon,
  label,
  value,
}: {
  icon: 'calendar' | 'clock';
  label: string;
  value: string;
}): ReactNode {
  const c = useColors('light');
  return (
    <View
      style={{
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        backgroundColor: c.surface,
        borderColor: c.border,
        borderWidth: 1,
        borderRadius: 13,
        padding: 13,
      }}
    >
      <Icon name={icon} size={18} color={c.primary} strokeWidth={1.9} />
      <View>
        <Text style={{ fontSize: 11, color: c.faint, fontWeight: '600' }}>{label}</Text>
        <Text style={{ fontSize: 12.5, fontWeight: '700', color: c.text }}>{value}</Text>
      </View>
    </View>
  );
}
