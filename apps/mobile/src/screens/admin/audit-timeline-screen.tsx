import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import { useOrgContext } from '../../context/auth-context';
import { useEvidencePack, useSessionTimeline } from '../../hooks/use-audit';
import { ApiErrorText } from '../../components/api-error-text';
import { formatDateTime } from '../../lib/app-config';
import { auditActorKindLabel, type AuditActorKind } from '../../lib/labels';
import type { AdminStackParamList } from '../../navigation/types';

/**
 * Feature 009 — the session timeline + evidence-pack trigger. Shows a session's
 * chronological audit events (sequence + action + actor + time, redaction
 * server-enforced) and a one-tap "generate evidence pack" that fetches the gated
 * pack (timeline + recording + file/consent evidence + chain verification) and
 * renders its verification result + section counts. The pack body is shown
 * inline (the JS-only build has no file download); on a real device a later batch
 * wires a share/save target. Mirrors apps/admin's TimelinePage + EvidencePackPage.
 */
type ScreenRoute = RouteProp<AdminStackParamList, 'AdminAuditTimeline'>;

export function AdminAuditTimelineScreen() {
  const { t, i18n } = useTranslation();
  const route = useRoute<ScreenRoute>();
  const sessionRef = route.params.sessionRef;
  const org = useOrgContext();
  const orgId = org?.orgId ?? null;

  const timeline = useSessionTimeline(orgId, sessionRef);
  const [packEnabled, setPackEnabled] = useState(false);
  const pack = useEvidencePack(orgId, sessionRef, { enabled: packEnabled });

  const items = timeline.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('audit.timeline.title')}
      </Text>
      <Text style={styles.ref} accessibilityRole="text">
        {t('audit.timeline.sessionRef', { ref: sessionRef })}
      </Text>

      <Pressable
        style={styles.button}
        accessibilityRole="button"
        accessibilityState={{ disabled: pack.isFetching }}
        disabled={pack.isFetching}
        onPress={() => setPackEnabled(true)}
        testID="evidence-pack-trigger"
      >
        <Text style={styles.buttonText}>
          {pack.isFetching
            ? t('audit.evidencePack.generating')
            : t('audit.evidencePack.generate')}
        </Text>
      </Pressable>

      <ApiErrorText error={pack.error} />
      {pack.data !== undefined ? (
        <View style={styles.packBox} testID="evidence-pack-result">
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {t('audit.evidencePack.resultTitle')}
          </Text>
          <Text
            style={styles.packLine}
            accessibilityRole="text"
            testID="evidence-pack-verification"
          >
            {pack.data.verification.intact
              ? t('audit.evidencePack.intact')
              : t('audit.evidencePack.broken')}
          </Text>
          <Text style={styles.packLine}>
            {t('audit.evidencePack.counts', {
              timeline: pack.data.timeline.length,
              recordings: pack.data.recording.items.length,
              files: pack.data.fileAccess.length,
              consent: pack.data.consent.length,
            })}
          </Text>
          <Text style={styles.packLine}>
            {t('audit.evidencePack.generatedAt', {
              time: formatDateTime(pack.data.generatedAt, i18n.language),
            })}
          </Text>
        </View>
      ) : null}

      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t('audit.timeline.eventsTitle')}
      </Text>
      {timeline.isPending ? (
        <Text accessibilityRole="text">{t('common.loading')}</Text>
      ) : null}
      <ApiErrorText error={timeline.error} />
      {timeline.isSuccess && items.length === 0 ? (
        <Text accessibilityRole="text">{t('audit.timeline.empty')}</Text>
      ) : null}

      {items.map((event) => (
        <View
          key={event.id}
          style={styles.row}
          testID={`timeline-event-${event.id}`}
        >
          <Text style={styles.rowTitle}>
            {t('audit.sequence', { n: event.sequence })} · {event.action}
          </Text>
          <Text style={styles.rowMeta} accessibilityRole="text">
            {auditActorKindLabel(t, event.actor.kind as AuditActorKind)}
            {event.actor.displayName !== undefined
              ? ` · ${event.actor.displayName}`
              : ''}
          </Text>
          <Text style={styles.rowMeta}>
            {formatDateTime(event.createdAt, i18n.language)}
          </Text>
        </View>
      ))}

      {timeline.hasNextPage ? (
        <Pressable
          style={styles.loadMore}
          accessibilityRole="button"
          accessibilityState={{ disabled: timeline.isFetchingNextPage }}
          disabled={timeline.isFetchingNextPage}
          onPress={() => void timeline.fetchNextPage()}
        >
          <Text style={styles.loadMoreText}>{t('common.loadMore')}</Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 6 },
  title: { fontSize: 22, fontWeight: '600' },
  ref: { fontSize: 13, color: '#444' },
  button: {
    marginTop: 8,
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  buttonText: { color: '#ffffff', fontSize: 15, fontWeight: '600' },
  packBox: {
    borderWidth: 1,
    borderColor: '#1a7f37',
    borderRadius: 8,
    padding: 12,
    marginTop: 8,
    gap: 2,
    backgroundColor: '#f0fdf4',
  },
  packLine: { fontSize: 14 },
  sectionTitle: { fontSize: 16, fontWeight: '600', marginTop: 12 },
  row: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 12,
    gap: 2,
  },
  rowTitle: { fontSize: 15, fontWeight: '600' },
  rowMeta: { fontSize: 13, color: '#444' },
  loadMore: {
    marginTop: 12,
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  loadMoreText: { color: '#1f6feb', fontSize: 15, fontWeight: '600' },
});
