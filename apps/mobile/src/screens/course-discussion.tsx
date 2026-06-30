import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';

import { useCourse, useThreads } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';
import { Card, Chip, Icon, liftShadow, Screen, ScreenHeader, useColors } from '../ui';

type Props = NativeStackScreenProps<RootStackParamList, 'CourseDiscussion'>;

const FILTERS = ['All', 'Questions', 'Announcements'];

/**
 * Course discussion threads (design import — Discussion #13). Tap a thread to read + reply. Filter chips
 * narrow by kind; announcements pin to the top. Wired to `useThreads`. (New-thread creation: follow-up.)
 */
export const CourseDiscussionScreen = ({ route, navigation }: Props): ReactNode => {
  const c = useColors('light');
  const { courseId } = route.params;
  const threads = useThreads(courseId);
  const course = useCourse(courseId);
  const [filter, setFilter] = useState(0);

  const all = threads.data ?? [];
  const items = all.filter((t) => {
    if (filter === 1) return t.kind.toLowerCase().includes('question');
    if (filter === 2) return t.kind.toLowerCase().includes('announce');
    return true;
  });

  return (
    <Screen>
      <ScreenHeader
        title="Discussion"
        subtitle={`${course.data?.title ?? 'Course'} · ${all.length} thread${all.length === 1 ? '' : 's'}`}
        onBack={() => navigation.goBack()}
      />
      <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 20, paddingBottom: 12 }}>
        {FILTERS.map((f, i) => (
          <Chip key={f} label={f} active={i === filter} onPress={() => setFilter(i)} />
        ))}
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 90, gap: 11 }}>
        {threads.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}
        {!threads.isLoading && items.length === 0 ? (
          <Text style={{ color: c.faint, fontSize: 13 }}>No discussion threads yet.</Text>
        ) : null}

        {items.map((t) => {
          const announce = t.kind.toLowerCase().includes('announce');
          const date = t.createdAt.length >= 10 ? t.createdAt.slice(0, 10) : '';
          return (
            <Pressable
              key={t.id}
              onPress={() =>
                navigation.navigate('Thread', { courseId, threadId: t.id, title: t.title })
              }
            >
              {announce ? (
                <View
                  style={{
                    backgroundColor: c.primaryWeak,
                    borderColor: c.primary,
                    borderWidth: 1,
                    borderRadius: 14,
                    padding: 14,
                  }}
                >
                  <View
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 7, marginBottom: 8 }}
                  >
                    <Icon name="bookmark" size={13} color={c.primary} />
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: '800',
                        color: c.primary,
                        letterSpacing: 0.4,
                      }}
                    >
                      PINNED · ANNOUNCEMENT
                    </Text>
                  </View>
                  <Text style={{ fontSize: 14.5, fontWeight: '700', color: c.text }}>
                    {t.title}
                  </Text>
                  {date ? (
                    <Text style={{ fontSize: 12, color: c.muted, marginTop: 4 }}>{date}</Text>
                  ) : null}
                </View>
              ) : (
                <Card>
                  <Text
                    style={{ fontSize: 14.5, fontWeight: '700', color: c.text, lineHeight: 19 }}
                  >
                    {t.title}
                  </Text>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      marginTop: 12,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: c.muted, fontWeight: '600' }}>
                      {t.kind || 'discussion'}
                      {date ? ` · ${date}` : ''}
                    </Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                      <Icon name="message" size={15} color={c.faint} strokeWidth={2} />
                      <Icon name="chevron-right" size={15} color={c.faint} strokeWidth={2} />
                    </View>
                  </View>
                </Card>
              )}
            </Pressable>
          );
        })}
      </ScrollView>

      {/* New-thread FAB (creation is a documented follow-up). */}
      <View
        style={[
          {
            position: 'absolute',
            bottom: 28,
            right: 22,
            width: 56,
            height: 56,
            borderRadius: 999,
            backgroundColor: c.primary,
            alignItems: 'center',
            justifyContent: 'center',
          },
          liftShadow(c.primary),
        ]}
      >
        <Icon name="edit" size={24} color="#fff" strokeWidth={2.2} />
      </View>
    </Screen>
  );
};
