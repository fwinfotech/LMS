import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import type { MeetingsStackParamList } from '../navigation';
import { Avatar, Card, Icon, IconButton, liftShadow, Screen, useColors } from '../ui';

type Props = NativeStackScreenProps<MeetingsStackParamList, 'MeetingsHome'>;

/** Sample meetings (VideoMeet's live data is the real fold, reachable via "New meeting"). */
const UPCOMING = [
  {
    id: 'design-sync',
    title: 'Design sync',
    sub: 'Today · hosted by Maya I.',
    time: '2:30',
    ampm: 'PM',
    accent: true,
  },
  {
    id: '1-1-maya',
    title: '1:1 with Maya',
    sub: 'Today · 30 min',
    time: '5:00',
    ampm: 'PM',
    accent: false,
  },
];

/**
 * Meetings home (design import — Meetings #17). Quick actions, upcoming + past meetings. "New meeting"
 * opens the real folded VideoMeet surface (the Meetings tab's live integration); the scheduled-meeting
 * flow (detail → prejoin → lobby → in-call) and Records are the design surfaces.
 */
export const MeetingsHomeScreen = ({ navigation }: Props): ReactNode => {
  const c = useColors('light');
  return (
    <Screen>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingHorizontal: 20,
          paddingTop: 4,
          paddingBottom: 14,
        }}
      >
        <Text style={{ fontSize: 24, fontWeight: '700', letterSpacing: -0.3, color: c.text }}>
          Meetings
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <IconButton
            name="calendar-plus"
            iconSize={20}
            onPress={() => navigation.navigate('CreateMeeting')}
          />
          <Avatar label="A" color={c.primary} size={44} />
        </View>
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 28, gap: 16 }}>
        {/* Quick actions */}
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <Pressable
            onPress={() => navigation.navigate('VideoMeet')}
            style={[
              { flex: 1, backgroundColor: c.primary, borderRadius: 14, padding: 16 },
              liftShadow(c.primary),
            ]}
          >
            <View
              style={{
                width: 40,
                height: 40,
                borderRadius: 11,
                backgroundColor: 'rgba(255,255,255,0.2)',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="video" size={22} color="#fff" strokeWidth={2} />
            </View>
            <Text style={{ fontSize: 15, fontWeight: '700', color: '#fff', marginTop: 14 }}>
              New meeting
            </Text>
            <Text style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.8)', marginTop: 2 }}>
              Start instantly
            </Text>
          </Pressable>
          <Pressable
            onPress={() => navigation.navigate('Prejoin', { meetingId: 'code', title: 'Meeting' })}
            style={{
              flex: 1,
              backgroundColor: c.surface,
              borderColor: c.border,
              borderWidth: 1,
              borderRadius: 14,
              padding: 16,
            }}
          >
            <View
              style={{
                width: 40,
                height: 40,
                borderRadius: 11,
                backgroundColor: c.primaryWeak,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="keypad" size={22} color={c.primary} strokeWidth={2} />
            </View>
            <Text style={{ fontSize: 15, fontWeight: '700', color: c.text, marginTop: 14 }}>
              Join with code
            </Text>
            <Text style={{ fontSize: 11.5, color: c.muted, marginTop: 2 }}>Enter a meeting ID</Text>
          </Pressable>
        </View>

        {/* Upcoming */}
        <View>
          <Text style={{ fontSize: 14, fontWeight: '800', color: c.text, marginBottom: 11 }}>
            Upcoming
          </Text>
          <View style={{ gap: 10 }}>
            {UPCOMING.map((m) => (
              <Card
                key={m.id}
                onPress={() =>
                  navigation.navigate('MeetingDetail', { meetingId: m.id, title: m.title })
                }
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}
              >
                <View
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 12,
                    backgroundColor: m.accent ? c.primaryWeak : c.inset,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text
                    style={{
                      fontSize: 13,
                      fontWeight: '800',
                      lineHeight: 14,
                      color: m.accent ? c.primary : c.muted,
                    }}
                  >
                    {m.time}
                  </Text>
                  <Text
                    style={{
                      fontSize: 8.5,
                      fontWeight: '700',
                      color: m.accent ? c.primary : c.muted,
                    }}
                  >
                    {m.ampm}
                  </Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 14.5, fontWeight: '700', color: c.text }}>
                    {m.title}
                  </Text>
                  <Text style={{ fontSize: 12, color: c.muted, marginTop: 2 }}>{m.sub}</Text>
                </View>
                <View
                  style={{
                    backgroundColor: m.accent ? c.primary : c.primaryWeak,
                    borderRadius: 999,
                    paddingVertical: 8,
                    paddingHorizontal: 17,
                  }}
                >
                  <Text
                    style={{
                      color: m.accent ? '#fff' : c.primary,
                      fontWeight: '700',
                      fontSize: 13,
                    }}
                  >
                    Join
                  </Text>
                </View>
              </Card>
            ))}
          </View>
        </View>

        {/* Past */}
        <View>
          <Text style={{ fontSize: 14, fontWeight: '800', color: c.text, marginBottom: 11 }}>
            Past
          </Text>
          <Card
            onPress={() => navigation.navigate('Records')}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}
          >
            <View
              style={{
                width: 44,
                height: 44,
                borderRadius: 12,
                backgroundColor: c.inset,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="video" size={20} color={c.faint} strokeWidth={1.9} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14.5, fontWeight: '700', color: c.text }}>
                Sprint review
              </Text>
              <Text style={{ fontSize: 12, color: c.muted, marginTop: 2 }}>Yesterday · 48 min</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Icon name="play" size={16} color={c.text} />
              <Text style={{ fontSize: 12.5, fontWeight: '700', color: c.text }}>Recording</Text>
            </View>
          </Card>
        </View>
      </ScrollView>
    </Screen>
  );
};
