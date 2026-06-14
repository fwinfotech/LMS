import { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useOrgContext } from '../../context/auth-context';
import {
  useCancelMeeting,
  useEndMeeting,
  useJoinLinks,
  useMeeting,
  useStartMeeting,
} from '../../hooks/use-meetings';
import { ApiErrorText } from '../../components/api-error-text';
import { formatDateTime } from '../../lib/app-config';
import { meetingStatusLabel, meetingTypeLabel, roleLabel } from '../../lib/labels';
import type { MeetingsStackParamList } from '../../navigation/types';

/**
 * Feature 002 — meeting detail. Renders metadata in viewer-local time, the
 * host/participant link panel (read-only — raw tokens are issuance-only), the
 * start/end controls (typed 409 INVALID_MEETING_STATE), a cancel-with-confirm,
 * and a route into the host waiting-room console (feature 003). All writes go
 * through the typed client. Mirrors apps/web's MeetingDetailPage (batch-A
 * subset — series/occurrence editing stays on web/admin for now).
 */
type Nav = NativeStackNavigationProp<MeetingsStackParamList, 'MeetingDetail'>;

export function MeetingDetailScreen() {
  const { t, i18n } = useTranslation();
  const navigation = useNavigation<Nav>();
  const route = useRoute<RouteProp<MeetingsStackParamList, 'MeetingDetail'>>();
  const org = useOrgContext();
  const orgId = org?.orgId ?? null;
  const { meetingId } = route.params;

  const meeting = useMeeting(orgId, meetingId);
  const links = useJoinLinks(orgId, meetingId);
  const start = useStartMeeting(orgId, meetingId);
  const end = useEndMeeting(orgId, meetingId);
  const cancel = useCancelMeeting(orgId, meetingId);

  const [confirmingCancel, setConfirmingCancel] = useState(false);

  const data = meeting.data?.meeting;
  const isCancelled = data?.status === 'CANCELLED';
  const isEnded = data?.status === 'ENDED';

  return (
    <ScrollView contentContainerStyle={styles.container}>
      {meeting.isPending ? (
        <Text accessibilityRole="text">{t('common.loading')}</Text>
      ) : null}
      <ApiErrorText error={meeting.error} />

      {data !== undefined ? (
        <>
          <Text style={styles.title} accessibilityRole="header">
            {data.title}
          </Text>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>{t('meetings.detail.metaTitle')}</Text>
            <Text style={styles.label}>{t('meetings.detail.typeLabel')}</Text>
            <Text style={styles.value}>{meetingTypeLabel(t, data.type)}</Text>
            <Text style={styles.label}>{t('meetings.detail.statusLabel')}</Text>
            <Text style={styles.value}>{meetingStatusLabel(t, data.status)}</Text>
            <Text style={styles.label}>{t('meetings.detail.durationLabel')}</Text>
            <Text style={styles.value}>
              {t('meetings.detail.minutes', { count: data.durationMinutes })}
            </Text>
            <Text style={styles.label}>{t('meetings.detail.timezoneLabel')}</Text>
            <Text style={styles.value}>{data.timezone}</Text>

            {!isCancelled && !isEnded && data.status === 'SCHEDULED' ? (
              <Pressable
                style={styles.button}
                accessibilityRole="button"
                accessibilityState={{ disabled: start.isPending }}
                disabled={start.isPending}
                onPress={() => start.mutate()}
              >
                <Text style={styles.buttonText}>{t('meetings.detail.start')}</Text>
              </Pressable>
            ) : null}
            {!isCancelled && !isEnded && data.status === 'STARTED' ? (
              <Pressable
                style={styles.button}
                accessibilityRole="button"
                accessibilityState={{ disabled: end.isPending }}
                disabled={end.isPending}
                onPress={() => end.mutate()}
              >
                <Text style={styles.buttonText}>{t('meetings.detail.end')}</Text>
              </Pressable>
            ) : null}
            {start.isSuccess ? (
              <Text style={styles.status} accessibilityRole="text">
                {t('meetings.detail.started')}
              </Text>
            ) : null}
            {end.isSuccess ? (
              <Text style={styles.status} accessibilityRole="text">
                {t('meetings.detail.ended')}
              </Text>
            ) : null}
            <ApiErrorText error={start.error} />
            <ApiErrorText error={end.error} />

            <Pressable
              style={styles.secondaryButton}
              accessibilityRole="button"
              onPress={() => navigation.navigate('LobbyConsole', { meetingId })}
            >
              <Text style={styles.secondaryButtonText}>
                {t('meetings.detail.openLobby')}
              </Text>
            </Pressable>
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>{t('meetings.detail.linksTitle')}</Text>
            <ApiErrorText error={links.error} />
            {links.data !== undefined && links.data.items.length > 0 ? (
              links.data.items.map((link) => (
                <View key={link.id} style={styles.linkRow}>
                  <Text style={styles.value}>{roleLabel(t, link.role)}</Text>
                  <Text style={styles.rowMeta}>
                    {link.revokedAt !== null
                      ? t('meetings.detail.linkRevoked')
                      : `${t('meetings.detail.linkValidUntil')}: ${formatDateTime(
                          link.validUntil,
                          i18n.language,
                        )}`}
                  </Text>
                </View>
              ))
            ) : (
              <Text accessibilityRole="text">{t('meetings.detail.noLinks')}</Text>
            )}
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>{t('meetings.detail.cancelTitle')}</Text>
            {isCancelled || cancel.isSuccess ? (
              <Text style={styles.status} accessibilityRole="text">
                {t('meetings.detail.cancelled')}
              </Text>
            ) : (
              <>
                <Text style={styles.warning}>{t('meetings.detail.cancelWarning')}</Text>
                {confirmingCancel ? (
                  <>
                    <Pressable
                      style={styles.dangerButton}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: cancel.isPending }}
                      disabled={cancel.isPending}
                      onPress={() =>
                        cancel.mutate(undefined, {
                          onSuccess: () => setConfirmingCancel(false),
                        })
                      }
                    >
                      <Text style={styles.buttonText}>
                        {t('meetings.detail.cancelConfirm')}
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setConfirmingCancel(false)}
                    >
                      <Text style={styles.link}>{t('common.cancel')}</Text>
                    </Pressable>
                  </>
                ) : (
                  <Pressable
                    style={styles.dangerButton}
                    accessibilityRole="button"
                    onPress={() => setConfirmingCancel(true)}
                  >
                    <Text style={styles.buttonText}>
                      {t('meetings.detail.cancel')}
                    </Text>
                  </Pressable>
                )}
                <ApiErrorText error={cancel.error} />
              </>
            )}
          </View>
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 24,
    gap: 8,
  },
  title: {
    fontSize: 22,
    fontWeight: '600',
  },
  section: {
    marginTop: 16,
    gap: 2,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '600',
    marginBottom: 4,
  },
  label: {
    fontSize: 13,
    fontWeight: '500',
    marginTop: 6,
    color: '#444',
  },
  value: {
    fontSize: 16,
  },
  rowMeta: {
    fontSize: 14,
    color: '#444',
  },
  linkRow: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 10,
    marginTop: 6,
  },
  status: {
    fontSize: 15,
    marginTop: 8,
  },
  warning: {
    fontSize: 14,
    color: '#444',
    marginVertical: 6,
  },
  button: {
    marginTop: 12,
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  secondaryButton: {
    marginTop: 12,
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  secondaryButtonText: {
    color: '#1f6feb',
    fontSize: 15,
    fontWeight: '600',
  },
  dangerButton: {
    marginTop: 12,
    backgroundColor: '#b00020',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  buttonText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '600',
  },
  link: {
    color: '#1f6feb',
    fontSize: 15,
    marginTop: 12,
  },
});
