import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation } from '@react-navigation/native';
import { useOrgContext } from '../../context/auth-context';
import { useMeetingList, type MeetingSummaryDto } from '../../hooks/use-meetings';
import { ApiErrorText } from '../../components/api-error-text';
import { formatDateTime } from '../../lib/app-config';
import { meetingStatusLabel, meetingTypeLabel } from '../../lib/labels';
import type { MeetingsStackParamList } from '../../navigation/types';

/**
 * Feature 002 — practitioner meeting list (my upcoming/past). Each row's next
 * occurrence renders in the viewer's local time. Typed empty / loading / error
 * states; HOST/Assistant auto-filtering happens server-side. Mirrors apps/web's
 * MeetingsListPage.
 */
type Nav = NativeStackNavigationProp<MeetingsStackParamList, 'MeetingsList'>;

export function MeetingsListScreen() {
  const { t, i18n } = useTranslation();
  const navigation = useNavigation<Nav>();
  const org = useOrgContext();
  const list = useMeetingList(org?.orgId ?? null);

  if (org === null) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('meetings.title')}
        </Text>
        <Text accessibilityRole="text">{t('meetings.noMembership')}</Text>
      </View>
    );
  }

  const items = list.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <View style={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('meetings.list.title')}
      </Text>

      <Pressable
        style={styles.newButton}
        accessibilityRole="button"
        onPress={() => navigation.navigate('MeetingCreate')}
      >
        <Text style={styles.newButtonText}>{t('meetings.list.newCta')}</Text>
      </Pressable>

      {list.isPending ? (
        <Text accessibilityRole="text">{t('common.loading')}</Text>
      ) : null}
      <ApiErrorText error={list.error} />

      {list.isSuccess && items.length === 0 ? (
        <Text accessibilityRole="text">{t('meetings.list.empty')}</Text>
      ) : null}

      <FlatList<MeetingSummaryDto>
        data={items}
        keyExtractor={(meeting) => meeting.id}
        renderItem={({ item: meeting }) => (
          <Pressable
            style={styles.row}
            accessibilityRole="button"
            accessibilityLabel={`${meeting.title}. ${t('meetings.list.view')}`}
            onPress={() =>
              navigation.navigate('MeetingDetail', { meetingId: meeting.id })
            }
          >
            <Text style={styles.rowTitle}>{meeting.title}</Text>
            <Text style={styles.rowMeta}>
              {meetingTypeLabel(t, meeting.type)} ·{' '}
              {meetingStatusLabel(t, meeting.status)}
            </Text>
            <Text style={styles.rowMeta}>
              {t('meetings.list.next')}:{' '}
              {meeting.nextOccurrenceStartsAt === null
                ? t('meetings.list.noNext')
                : formatDateTime(meeting.nextOccurrenceStartsAt, i18n.language)}
            </Text>
          </Pressable>
        )}
        ListFooterComponent={
          list.hasNextPage ? (
            <Pressable
              style={styles.loadMore}
              accessibilityRole="button"
              accessibilityState={{ disabled: list.isFetchingNextPage }}
              disabled={list.isFetchingNextPage}
              onPress={() => void list.fetchNextPage()}
            >
              <Text style={styles.loadMoreText}>{t('common.loadMore')}</Text>
            </Pressable>
          ) : null
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 24,
    gap: 8,
  },
  title: {
    fontSize: 22,
    fontWeight: '600',
  },
  newButton: {
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
    marginBottom: 8,
  },
  newButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  row: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 12,
    marginBottom: 8,
    gap: 2,
  },
  rowTitle: {
    fontSize: 16,
    fontWeight: '600',
  },
  rowMeta: {
    fontSize: 14,
    color: '#444',
  },
  loadMore: {
    padding: 12,
    alignItems: 'center',
  },
  loadMoreText: {
    color: '#1f6feb',
    fontSize: 15,
    fontWeight: '600',
  },
});
