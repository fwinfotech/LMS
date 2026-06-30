import type { ReactNode } from 'react';
import { ScrollView, Text, View } from 'react-native';

import {
  Badge,
  Card,
  GradientBox,
  Icon,
  IconButton,
  IconTile,
  Screen,
  type Tone,
  useColors,
} from '../ui';

const RECORDINGS = [
  {
    id: 'r1',
    title: 'Design sync',
    meta: 'Jun 13 · 124 MB',
    len: '48:12',
    gradient: ['#2a2f3d', '#13151e'],
    saved: false,
  },
  {
    id: 'r2',
    title: 'Accessibility workshop',
    meta: 'Jun 10 · 142 MB',
    len: '57:40',
    gradient: ['#3a2f4d', '#181320'],
    saved: true,
  },
];

const ATTENDANCE: {
  id: string;
  title: string;
  meta: string;
  status: string;
  tone: Tone;
  icon: 'check' | 'clock' | 'x';
}[] = [
  {
    id: 'a1',
    title: 'Accessibility workshop',
    meta: 'Jun 10 · 58 min',
    status: 'Attended',
    tone: 'success',
    icon: 'check',
  },
  {
    id: 'a2',
    title: 'State management Q&A',
    meta: 'Jun 6 · 24 / 40 min',
    status: 'Partial',
    tone: 'warn',
    icon: 'clock',
  },
  {
    id: 'a3',
    title: 'Onboarding kickoff',
    meta: 'Jun 2 · Did not join',
    status: 'Missed',
    tone: 'danger',
    icon: 'x',
  },
];

/** Records & attendance (design import — Meetings #23): recordings, attendance log, certificate verify. */
export const RecordsScreen = (): ReactNode => {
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
          Records
        </Text>
        <IconButton name="bar-chart" iconSize={18} />
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 28, gap: 18 }}>
        {/* Recordings */}
        <View>
          <Text style={{ fontSize: 14, fontWeight: '800', color: c.text, marginBottom: 11 }}>
            Recordings
          </Text>
          <View style={{ gap: 10 }}>
            {RECORDINGS.map((r) => (
              <Card
                key={r.id}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 11 }}
              >
                <GradientBox
                  colors={r.gradient}
                  radius={9}
                  style={{ width: 66, height: 48, alignItems: 'center', justifyContent: 'center' }}
                >
                  <View
                    style={{
                      width: 26,
                      height: 26,
                      borderRadius: 999,
                      backgroundColor: 'rgba(255,255,255,0.94)',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Icon name="play" size={12} color={c.primary} />
                  </View>
                  <View
                    style={{
                      position: 'absolute',
                      right: 5,
                      bottom: 4,
                      backgroundColor: 'rgba(0,0,0,0.45)',
                      borderRadius: 4,
                      paddingHorizontal: 4,
                      paddingVertical: 1,
                    }}
                  >
                    <Text style={{ fontSize: 8, fontWeight: '700', color: '#fff' }}>{r.len}</Text>
                  </View>
                </GradientBox>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 14.5, fontWeight: '700', color: c.text }}>
                    {r.title}
                  </Text>
                  <Text style={{ fontSize: 11.5, color: c.muted, marginTop: 2 }}>{r.meta}</Text>
                </View>
                <View
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    backgroundColor: r.saved ? c.successWeak : c.inset,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Icon
                    name={r.saved ? 'check' : 'download'}
                    size={r.saved ? 16 : 17}
                    color={r.saved ? c.success : c.primary}
                    strokeWidth={2}
                  />
                </View>
              </Card>
            ))}
          </View>
        </View>

        {/* Attendance */}
        <View>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 11,
            }}
          >
            <Text style={{ fontSize: 14, fontWeight: '800', color: c.text }}>My attendance</Text>
            <Text style={{ fontSize: 12, fontWeight: '700', color: c.primary }}>This month</Text>
          </View>
          <Card style={{ paddingVertical: 2, paddingHorizontal: 14 }}>
            {ATTENDANCE.map((a, i) => (
              <View
                key={a.id}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  paddingVertical: 13,
                  borderBottomWidth: i === ATTENDANCE.length - 1 ? 0 : 1,
                  borderBottomColor: c.border,
                }}
              >
                <IconTile
                  name={a.icon}
                  bg={
                    a.tone === 'success'
                      ? c.successWeak
                      : a.tone === 'warn'
                        ? c.warnWeak
                        : c.dangerWeak
                  }
                  color={a.tone === 'success' ? c.success : a.tone === 'warn' ? c.warn : c.danger}
                  tile={36}
                  iconSize={18}
                  strokeWidth={2.1}
                />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 14, fontWeight: '700', color: c.text }}>{a.title}</Text>
                  <Text style={{ fontSize: 11.5, color: c.muted, marginTop: 1 }}>{a.meta}</Text>
                </View>
                <Badge label={a.status} tone={a.tone} />
              </View>
            ))}
          </Card>
        </View>

        {/* Verify certificate */}
        <Card
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            backgroundColor: c.primaryWeak,
            borderColor: c.primaryWeak,
          }}
        >
          <IconTile name="shield-check" bg={c.primary} color="#fff" iconSize={20} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 14, fontWeight: '700', color: c.text }}>
              Verify a certificate
            </Text>
            <Text style={{ fontSize: 11.5, color: c.muted, marginTop: 1 }}>
              Confirm authenticity with a code
            </Text>
          </View>
          <Icon name="chevron-right" size={19} color={c.primary} strokeWidth={2.1} />
        </Card>
      </ScrollView>
    </Screen>
  );
};
