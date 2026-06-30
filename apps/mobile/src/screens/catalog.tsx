import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';

import { useCatalog } from '../lib/data/hooks';
import { filterCatalog } from '../lib/data/mappers';
import type { CatalogCourse } from '../lib/data/types';
import type { RootStackParamList } from '../navigation';
import {
  Card,
  Chip,
  GradientBox,
  GRADIENTS,
  Icon,
  IconButton,
  Screen,
  TextField,
  useColors,
} from '../ui';

type Props = NativeStackScreenProps<RootStackParamList, 'Catalog'>;

const CATEGORIES = ['All', 'Development', 'Design', 'Data'];
const LEVELS = ['All levels', 'Beginner', 'Intermediate', 'Advanced'];
const CARD_GRADIENTS = [GRADIENTS.course, GRADIENTS.sky, GRADIENTS.green];
const CARD_ICONS = ['code', 'database', 'cap'] as const;

/**
 * Catalog browse + search (design import — Learn #4). Live results from `/catalog/courses` filtered
 * client-side by the search box and the level chips; tapping a result opens the pre-enroll detail.
 * (Server-side search + category facets is a follow-up — the API doesn't expose its catalog query yet.)
 */
export const CatalogScreen = ({ navigation }: Props): ReactNode => {
  const c = useColors('light');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState(0);
  const [level, setLevel] = useState(0);
  const catalog = useCatalog();

  let items = filterCatalog(catalog.data?.items ?? [], query);
  if (level > 0) {
    const wanted = LEVELS[level]!.toLowerCase();
    items = items.filter((i) => (i.level ?? '').toLowerCase() === wanted);
  }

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
        <Text style={{ fontSize: 24, fontWeight: '700', letterSpacing: -0.3, color: c.text }}>
          Explore
        </Text>
        <IconButton name="sliders" />
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 28, gap: 14 }}>
        <TextField
          icon="search"
          value={query}
          onChangeText={setQuery}
          placeholder="Search courses, topics, skills"
          autoCapitalize="none"
          autoCorrect={false}
        />

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
        >
          {CATEGORIES.map((cat, i) => (
            <Chip key={cat} label={cat} active={i === category} onPress={() => setCategory(i)} />
          ))}
        </ScrollView>

        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          {LEVELS.map((lvl, i) => (
            <Chip key={lvl} label={lvl} active={i === level} onPress={() => setLevel(i)} small />
          ))}
        </View>

        <View
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <Text style={{ fontSize: 13, color: c.muted, fontWeight: '600' }}>
            <Text style={{ fontWeight: '700', color: c.text }}>{items.length}</Text> courses
          </Text>
          <Text style={{ fontSize: 12.5, fontWeight: '700', color: c.primary }}>Sort: Popular</Text>
        </View>

        {catalog.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}
        {catalog.isError ? (
          <Text style={{ color: c.danger, fontSize: 13 }}>Couldn’t load the catalog.</Text>
        ) : null}
        {!catalog.isLoading && !catalog.isError && items.length === 0 ? (
          <Text style={{ color: c.faint, fontSize: 13 }}>No courses found.</Text>
        ) : null}

        {items.map((course, i) => (
          <CourseCard
            key={course.id}
            course={course}
            index={i}
            onPress={() => navigation.navigate('CourseDetail', { courseId: course.id })}
          />
        ))}
      </ScrollView>
    </Screen>
  );
};

function CourseCard({
  course,
  index,
  onPress,
}: {
  course: CatalogCourse;
  index: number;
  onPress: () => void;
}): ReactNode {
  const c = useColors('light');
  const gradient = CARD_GRADIENTS[index % CARD_GRADIENTS.length]!;
  const icon = CARD_ICONS[index % CARD_ICONS.length]!;
  const level = course.level ?? 'Course';
  const accent = gradient[gradient.length - 1]!;
  return (
    <Card onPress={onPress} style={{ padding: 0, overflow: 'hidden' }}>
      <GradientBox
        colors={gradient}
        style={{ height: 112, alignItems: 'center', justifyContent: 'center' }}
      >
        <Icon name={icon} size={44} color="rgba(255,255,255,0.85)" strokeWidth={1.4} />
        <View
          style={{
            position: 'absolute',
            top: 11,
            left: 11,
            backgroundColor: '#fff',
            borderRadius: 999,
            paddingVertical: 4,
            paddingHorizontal: 10,
          }}
        >
          <Text style={{ fontSize: 10.5, fontWeight: '800', color: accent }}>{level}</Text>
        </View>
      </GradientBox>
      <View style={{ padding: 14 }}>
        <Text style={{ fontSize: 15.5, fontWeight: '700', color: c.text }} numberOfLines={2}>
          {course.title}
        </Text>
        {course.description.length > 0 ? (
          <Text style={{ fontSize: 12.5, color: c.muted, marginTop: 6 }} numberOfLines={2}>
            {course.description}
          </Text>
        ) : null}
        {course.ratingCount > 0 ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 11 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Icon name="star" size={13} color={c.warn} />
              <Text style={{ color: c.warn, fontWeight: '700', fontSize: 12 }}>
                {course.ratingAvg?.toFixed(1) ?? '—'}
              </Text>
            </View>
            <Text style={{ color: c.faint, fontSize: 12 }}>·</Text>
            <Text style={{ color: c.muted, fontSize: 12 }}>{course.ratingCount} ratings</Text>
          </View>
        ) : null}
      </View>
    </Card>
  );
}
