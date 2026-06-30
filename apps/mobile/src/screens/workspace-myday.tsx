import { type MyDaySections, readDate, readString, type ViewNode } from '@repo/view-blocks';
import type { ReactNode } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { bucketMyDay, sampleWorkspaceTasks, toViewNodes } from '../lib/data/workspace';
import { Avatar, Icon, Screen, useColors } from '../ui';

/**
 * Workspace "My Day" (design import — Workspace #24) — built on the tested workspace mapping pipeline
 * (toViewNodes → shared `myDay` bucketing, the exact logic novaflow-web/mobile use). LIVE NovaFlow data
 * is BLOCKED on the NovaFlow runtime base-url/auth (identity unification — a needs-human item); until
 * that's wired this renders the clearly-labelled sample source through the real pipeline.
 */
const now = Date.now();

const SCHEDULE = [
  { time: '9:00', label: 'Focus block', color: '#4f46e5' },
  { time: '10:30', label: 'Design sync', color: '#0ea5e9' },
  { time: '2:30', label: 'PR review', color: '#15a34a' },
  { time: '5:00', label: '1:1 · Maya', color: '#d97706' },
];

const SECTIONS: {
  key: keyof MyDaySections;
  label: string;
  tone: 'danger' | 'default' | 'muted';
  badge: 'overdue' | 'today' | 'upcoming' | 'none';
}[] = [
  { key: 'overdue', label: 'Overdue', tone: 'danger', badge: 'overdue' },
  { key: 'today', label: 'Today', tone: 'default', badge: 'today' },
  { key: 'upcoming', label: 'Upcoming', tone: 'default', badge: 'upcoming' },
  { key: 'noDate', label: 'No date', tone: 'muted', badge: 'none' },
];

const DOT_COLORS = ['#4f46e5', '#0ea5e9', '#15a34a', '#d97706', '#6366f1'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function headerDate(): string {
  const d = new Date(now);
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return `${days[d.getDay()]}, ${months[d.getMonth()]} ${d.getDate()}`;
}

export function WorkspaceMyDayScreen(): ReactNode {
  const c = useColors('light');
  const sections = bucketMyDay(toViewNodes(sampleWorkspaceTasks(now)), now);

  return (
    <Screen>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingHorizontal: 20,
          paddingTop: 4,
          paddingBottom: 12,
        }}
      >
        <View>
          <Text style={{ fontSize: 24, fontWeight: '700', letterSpacing: -0.3, color: c.text }}>
            My Day
          </Text>
          <Text style={{ fontSize: 12.5, color: c.muted, marginTop: 2 }}>{headerDate()}</Text>
        </View>
        <Avatar label="A" color={c.primary} size={44} />
      </View>

      {/* Add task */}
      <View
        style={{
          marginHorizontal: 20,
          marginBottom: 14,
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
        <View
          style={{
            width: 24,
            height: 24,
            borderRadius: 8,
            backgroundColor: c.primary,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name="plus" size={14} color="#fff" strokeWidth={2.4} />
        </View>
        <Text style={{ fontSize: 14, color: c.faint, flex: 1 }}>Add a task…</Text>
        <Icon name="calendar" size={17} color={c.faint} strokeWidth={1.9} />
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 28, gap: 16 }}>
        {/* Schedule strip */}
        <View>
          <Text
            style={{
              fontSize: 10.5,
              fontWeight: '800',
              letterSpacing: 0.7,
              color: c.faint,
              marginBottom: 9,
            }}
          >
            TODAY'S SCHEDULE
          </Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 9 }}
          >
            {SCHEDULE.map((s) => (
              <View
                key={s.label}
                style={{
                  width: 118,
                  backgroundColor: c.surface,
                  borderColor: c.border,
                  borderWidth: 1,
                  borderLeftWidth: 3,
                  borderLeftColor: s.color,
                  borderRadius: 12,
                  padding: 11,
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: '700', color: c.muted }}>{s.time}</Text>
                <Text style={{ fontSize: 12.5, fontWeight: '700', color: c.text, marginTop: 4 }}>
                  {s.label}
                </Text>
              </View>
            ))}
          </ScrollView>
        </View>

        {/* Buckets */}
        {SECTIONS.map((section) => {
          const tasks = sections[section.key];
          if (tasks.length === 0) return null;
          return (
            <View key={section.key}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 7 }}>
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: '800',
                    color:
                      section.tone === 'danger'
                        ? c.danger
                        : section.tone === 'muted'
                          ? c.muted
                          : c.text,
                  }}
                >
                  {section.label}
                </Text>
                <Text style={{ fontSize: 11, fontWeight: '700', color: c.faint }}>
                  {tasks.length}
                </Text>
              </View>
              {tasks.map((task, i) => (
                <TaskRow
                  key={task.id}
                  task={task}
                  index={i}
                  badge={section.badge}
                  last={i === tasks.length - 1}
                />
              ))}
            </View>
          );
        })}
      </ScrollView>
    </Screen>
  );
}

function TaskRow({
  task,
  index,
  badge,
  last,
}: {
  task: ViewNode;
  index: number;
  badge: 'overdue' | 'today' | 'upcoming' | 'none';
  last: boolean;
}): ReactNode {
  const c = useColors('light');
  const title = readString(task, 'title') ?? 'Untitled';
  const dot = DOT_COLORS[index % DOT_COLORS.length]!;
  const due = readDate(task, 'due');

  const badgeNode = ((): ReactNode => {
    if (badge === 'overdue') {
      const days = due ? Math.max(1, Math.round((now - due) / 86_400_000)) : 1;
      return <Pill label={`${days}d ago`} bg={c.dangerWeak} fg={c.danger} />;
    }
    if (badge === 'today') return <Pill label="Today" bg={c.primaryWeak} fg={c.primary} />;
    if (badge === 'upcoming') {
      const label = due ? WEEKDAYS[new Date(due).getDay()]! : 'Soon';
      return <Pill label={label} bg={c.inset} fg={c.muted} />;
    }
    return null;
  })();

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 11,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: c.border,
      }}
    >
      <View
        style={{
          width: 22,
          height: 22,
          borderRadius: 7,
          borderWidth: 2,
          borderColor: badge === 'overdue' ? c.danger : c.faint,
        }}
      />
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 14, fontWeight: '600', color: c.text }}>{title}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 4 }}>
          <View style={{ width: 7, height: 7, borderRadius: 3, backgroundColor: dot }} />
          <Text style={{ fontSize: 10.5, fontWeight: '700', color: c.muted }}>Workspace</Text>
        </View>
      </View>
      {badgeNode}
    </View>
  );
}

function Pill({ label, bg, fg }: { label: string; bg: string; fg: string }): ReactNode {
  return (
    <View
      style={{ backgroundColor: bg, borderRadius: 999, paddingVertical: 5, paddingHorizontal: 10 }}
    >
      <Text style={{ fontSize: 10.5, fontWeight: '800', color: fg }}>{label}</Text>
    </View>
  );
}
