import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { nativeStyles, nativeTheme } from '@repo/ui-native';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';

import { useCreatePost, useThreadPosts } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';

type Props = NativeStackScreenProps<RootStackParamList, 'Thread'>;

/** A discussion thread (slice 212): nested posts (indented by depth) + a reply box. */
export const ThreadScreen = ({ route }: Props): ReactNode => {
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  const { courseId, threadId } = route.params;
  const posts = useThreadPosts(courseId, threadId);
  const createPost = useCreatePost();
  const [draft, setDraft] = useState('');

  const onReply = (): void => {
    if (draft.trim().length === 0) return;
    createPost.mutate(
      { courseId, threadId, body: draft.trim() },
      { onSuccess: () => setDraft('') },
    );
  };

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 12 }}>
      {posts.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}

      {(posts.data ?? []).map((post) => (
        <View key={post.id} style={[s.card, { marginLeft: Math.min(post.depth, 4) * 16, gap: 4 }]}>
          <Text style={{ color: c.text, fontSize: 14 }}>
            {post.state === 'visible' ? post.body : '(removed)'}
          </Text>
          {post.createdAt.length >= 10 ? (
            <Text style={s.rowSub}>{post.createdAt.slice(0, 10)}</Text>
          ) : null}
        </View>
      ))}

      <View style={[s.card, { gap: 10, marginTop: 8 }]}>
        <TextInput
          style={{
            borderWidth: 1,
            borderColor: c.border,
            borderRadius: 10,
            padding: 12,
            color: c.text,
          }}
          placeholder="Write a reply…"
          placeholderTextColor={c.muted}
          value={draft}
          onChangeText={setDraft}
          multiline
        />
        <Pressable
          style={[s.buttonPrimary, draft.trim().length === 0 ? { opacity: 0.5 } : null]}
          disabled={draft.trim().length === 0 || createPost.isPending}
          onPress={onReply}
        >
          <Text style={s.buttonPrimaryLabel}>{createPost.isPending ? 'Posting…' : 'Reply'}</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
};
