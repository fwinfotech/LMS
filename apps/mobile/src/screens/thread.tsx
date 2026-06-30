import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useCreatePost, useThreadPosts } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';
import { Avatar, Icon, Screen, ScreenHeader, useColors } from '../ui';

type Props = NativeStackScreenProps<RootStackParamList, 'Thread'>;

const AVATAR_COLORS = ['#4f46e5', '#0ea5e9', '#15a34a', '#d97706', '#e11d48'];
const colorFor = (id: string): string =>
  AVATAR_COLORS[(id.charCodeAt(0) || 0) % AVATAR_COLORS.length]!;

/**
 * A discussion thread (design import — Discussion #14): the original post then nested replies, with a
 * reply composer. Wired to `useThreadPosts` + `useCreatePost`. (Author display names aren't in the post
 * payload yet — a backend gap; the author initial stands in.)
 */
export const ThreadScreen = ({ route, navigation }: Props): ReactNode => {
  const c = useColors('light');
  const insets = useSafeAreaInsets();
  const { courseId, threadId, title } = route.params;
  const posts = useThreadPosts(courseId, threadId);
  const createPost = useCreatePost();
  const [draft, setDraft] = useState('');

  const all = posts.data ?? [];
  const op = all[0];
  const replies = all.slice(1);

  const onReply = (): void => {
    if (draft.trim().length === 0) return;
    createPost.mutate(
      { courseId, threadId, body: draft.trim() },
      { onSuccess: () => setDraft('') },
    );
  };

  return (
    <Screen edges={['top']}>
      <ScreenHeader
        title="Thread"
        onBack={() => navigation.goBack()}
        style={{ borderBottomWidth: 1, borderBottomColor: c.border }}
      />

      <ScrollView contentContainerStyle={{ padding: 20, gap: 14, paddingBottom: 16 }}>
        {posts.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}

        {/* Original post */}
        <View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Avatar
              label={(op?.authorId ?? 'U').charAt(0).toUpperCase()}
              color={colorFor(op?.authorId ?? 'U')}
              size={36}
            />
            <View>
              <Text style={{ fontSize: 13.5, fontWeight: '700', color: c.text }}>Member</Text>
              <Text style={{ fontSize: 11.5, color: c.faint }}>
                {op && op.createdAt.length >= 10 ? op.createdAt.slice(0, 10) : 'Student'}
              </Text>
            </View>
          </View>
          <Text
            style={{
              fontSize: 17,
              fontWeight: '700',
              lineHeight: 23,
              color: c.text,
              marginTop: 12,
            }}
          >
            {title}
          </Text>
          {op ? (
            <Text style={{ fontSize: 13.5, color: c.muted, lineHeight: 21, marginTop: 8 }}>
              {op.state === 'visible' ? op.body : '(removed)'}
            </Text>
          ) : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18, marginTop: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Icon name="thumbs-up" size={16} color={c.primary} strokeWidth={2} />
              <Text style={{ fontSize: 12.5, fontWeight: '700', color: c.primary }}>Helpful</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Icon name="message" size={16} color={c.muted} strokeWidth={2} />
              <Text style={{ fontSize: 12.5, fontWeight: '600', color: c.muted }}>
                {replies.length} repl{replies.length === 1 ? 'y' : 'ies'}
              </Text>
            </View>
          </View>
        </View>

        <View style={{ height: 1, backgroundColor: c.border }} />

        {/* Replies */}
        {replies.map((post) => (
          <View
            key={post.id}
            style={{ flexDirection: 'row', gap: 11, paddingLeft: Math.min(post.depth, 3) * 24 }}
          >
            <Avatar
              label={post.authorId.charAt(0).toUpperCase()}
              color={colorFor(post.authorId)}
              size={32}
              style={{ borderRadius: 10 }}
            />
            <View
              style={{
                flex: 1,
                backgroundColor: c.surface,
                borderColor: c.border,
                borderWidth: 1,
                borderRadius: 13,
                padding: 12,
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: '700', color: c.text }}>Member</Text>
              <Text style={{ fontSize: 13, color: c.muted, lineHeight: 19, marginTop: 6 }}>
                {post.state === 'visible' ? post.body : '(removed)'}
              </Text>
            </View>
          </View>
        ))}
      </ScrollView>

      {/* Reply composer */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          paddingHorizontal: 16,
          paddingTop: 12,
          paddingBottom: insets.bottom + 12,
          backgroundColor: c.surface,
          borderTopWidth: 1,
          borderTopColor: c.border,
        }}
      >
        <Avatar label="A" color={c.accent} size={32} style={{ borderRadius: 10 }} />
        <TextInput
          style={{
            flex: 1,
            backgroundColor: c.inset,
            borderRadius: 999,
            paddingHorizontal: 16,
            paddingVertical: 11,
            fontSize: 13.5,
            color: c.text,
          }}
          placeholder="Write a reply…"
          placeholderTextColor={c.faint}
          value={draft}
          onChangeText={setDraft}
          multiline
        />
        <Pressable
          onPress={onReply}
          disabled={draft.trim().length === 0 || createPost.isPending}
          style={{
            width: 42,
            height: 42,
            borderRadius: 999,
            backgroundColor: c.primary,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: draft.trim().length === 0 ? 0.5 : 1,
          }}
        >
          <Icon name="send" size={19} color="#fff" strokeWidth={2} />
        </Pressable>
      </View>
    </Screen>
  );
};
