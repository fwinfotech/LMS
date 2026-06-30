import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { nativeStyles, nativeTheme } from '@repo/ui-native';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';

import { useCatalog } from '../lib/data/hooks';
import { filterCatalog } from '../lib/data/mappers';
import type { RootStackParamList } from '../navigation';

type Props = NativeStackScreenProps<RootStackParamList, 'Catalog'>;

/**
 * Catalog browse + search (slice 207). Live results from `/catalog/courses` filtered client-side by the
 * search box; tapping a result opens the pre-enroll course detail. (Server-side search + facets is a
 * follow-up — the API doesn't expose its catalog query params in the OpenAPI contract yet.)
 */
export const CatalogScreen = ({ navigation }: Props): ReactNode => {
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  const [query, setQuery] = useState('');
  const catalog = useCatalog();
  const items = filterCatalog(catalog.data?.items ?? [], query);

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 14 }}>
      <TextInput
        style={{
          borderWidth: 1,
          borderColor: c.border,
          borderRadius: 12,
          padding: 14,
          fontSize: 16,
          color: c.text,
        }}
        value={query}
        onChangeText={setQuery}
        placeholder="Search courses…"
        autoCapitalize="none"
        autoCorrect={false}
        placeholderTextColor={c.muted}
      />

      {catalog.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}
      {catalog.isError ? (
        <Text style={{ color: c.danger, fontSize: 13 }}>Couldn’t load the catalog.</Text>
      ) : null}
      {!catalog.isLoading && !catalog.isError && items.length === 0 ? (
        <Text style={s.rowSub}>No courses found.</Text>
      ) : null}

      {items.map((course) => (
        <Pressable
          key={course.id}
          style={s.rowCard}
          onPress={() => navigation.navigate('CourseDetail', { courseId: course.id })}
        >
          <View style={s.iconTile(c.primary)}>
            <Text style={s.iconTileLabel}>{course.title.charAt(0).toUpperCase() || 'C'}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.rowTitle}>{course.title}</Text>
            <Text style={s.rowSub} numberOfLines={1}>
              {course.ratingCount > 0
                ? `★ ${course.ratingAvg?.toFixed(1) ?? '—'} (${course.ratingCount})`
                : (course.level ?? 'Course')}
            </Text>
          </View>
          <Text style={s.chevron}>›</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
};
