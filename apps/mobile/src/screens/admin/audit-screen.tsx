import { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useOrgContext } from '../../context/auth-context';
import { useAuditEvents, type AuditFilters } from '../../hooks/use-audit';
import { ApiErrorText } from '../../components/api-error-text';
import { formatDateTime } from '../../lib/app-config';
import { auditActorKindLabel, type AuditActorKind } from '../../lib/labels';
import type { AdminStackParamList } from '../../navigation/types';

/**
 * Feature 009 — the cross-feature audit explorer. Filter by action / actor / session
 * / meeting / date range (the support `view` redacts fields server-side); each item
 * shows its chain `sequence`, the action, the actor (member/guest/system kind as
 * TEXT — guests are visually/semantically distinguished, FR-038), and time. Tapping
 * an item with a session ref opens its timeline. Reads via the generated client
 * only (Article XIX); redaction is server-enforced. Mirrors apps/admin's AuditPage.
 */
type Nav = NativeStackNavigationProp<AdminStackParamList, 'AdminAudit'>;

const EMPTY: AuditFilters = {
  action: '',
  actorAccountId: '',
  sessionRef: '',
  meetingRef: '',
  from: '',
  to: '',
};

export function AdminAuditScreen() {
  const { t, i18n } = useTranslation();
  const navigation = useNavigation<Nav>();
  const org = useOrgContext();
  const orgId = org?.orgId ?? null;

  const [draft, setDraft] = useState<AuditFilters>(EMPTY);
  const [supportView, setSupportView] = useState(false);
  const [filters, setFilters] = useState<AuditFilters>(EMPTY);

  const events = useAuditEvents(orgId, filters, { enabled: orgId !== null });

  if (org === null) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('audit.explorerTitle')}
        </Text>
        <Text accessibilityRole="text">{t('admin.hub.signinFirst')}</Text>
      </View>
    );
  }

  const items = events.data?.pages.flatMap((page) => page.items) ?? [];

  const apply = (): void => {
    setFilters({ ...draft, ...(supportView ? { view: 'support' } : {}) });
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('audit.explorerTitle')}
      </Text>
      <Text style={styles.intro}>{t('audit.intro')}</Text>

      <Text style={styles.label}>{t('audit.action')}</Text>
      <TextInput
        style={styles.input}
        accessibilityLabel={t('audit.action')}
        autoCapitalize="none"
        autoCorrect={false}
        value={draft.action ?? ''}
        onChangeText={(v) => setDraft({ ...draft, action: v })}
      />

      <Text style={styles.label}>{t('audit.actorAccountId')}</Text>
      <TextInput
        style={styles.input}
        accessibilityLabel={t('audit.actorAccountId')}
        autoCapitalize="none"
        autoCorrect={false}
        value={draft.actorAccountId ?? ''}
        onChangeText={(v) => setDraft({ ...draft, actorAccountId: v })}
      />

      <Text style={styles.label}>{t('audit.sessionRef')}</Text>
      <TextInput
        style={styles.input}
        accessibilityLabel={t('audit.sessionRef')}
        autoCapitalize="none"
        autoCorrect={false}
        value={draft.sessionRef ?? ''}
        onChangeText={(v) => setDraft({ ...draft, sessionRef: v })}
      />

      <Text style={styles.label}>{t('audit.from')}</Text>
      <TextInput
        style={styles.input}
        accessibilityLabel={t('audit.from')}
        placeholder="2026-06-01"
        autoCapitalize="none"
        autoCorrect={false}
        value={draft.from ?? ''}
        onChangeText={(v) => setDraft({ ...draft, from: v })}
      />

      <Text style={styles.label}>{t('audit.to')}</Text>
      <TextInput
        style={styles.input}
        accessibilityLabel={t('audit.to')}
        placeholder="2026-06-14"
        autoCapitalize="none"
        autoCorrect={false}
        value={draft.to ?? ''}
        onChangeText={(v) => setDraft({ ...draft, to: v })}
      />

      <Pressable
        style={styles.toggle}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: supportView }}
        accessibilityLabel={t('audit.supportView')}
        onPress={() => setSupportView((cur) => !cur)}
      >
        <Text style={styles.toggleText}>
          {supportView ? t('audit.supportOn') : t('audit.supportOff')}
        </Text>
      </Pressable>

      <Pressable
        style={styles.button}
        accessibilityRole="button"
        onPress={apply}
      >
        <Text style={styles.buttonText}>{t('audit.apply')}</Text>
      </Pressable>

      {events.isPending ? (
        <Text accessibilityRole="text">{t('common.loading')}</Text>
      ) : null}
      <ApiErrorText error={events.error} />
      {events.isSuccess && items.length === 0 ? (
        <Text accessibilityRole="text">{t('audit.empty')}</Text>
      ) : null}

      {items.map((event) => {
        const sessionRef = event.target?.id ?? null;
        const canOpen =
          event.target?.type === 'session' && sessionRef !== null;
        return (
          <Pressable
            key={event.id}
            style={styles.row}
            accessibilityRole={canOpen ? 'button' : 'text'}
            disabled={!canOpen}
            onPress={() =>
              canOpen && sessionRef !== null
                ? navigation.navigate('AdminAuditTimeline', { sessionRef })
                : undefined
            }
            testID={`audit-event-${event.id}`}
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
          </Pressable>
        );
      })}

      {events.hasNextPage ? (
        <Pressable
          style={styles.loadMore}
          accessibilityRole="button"
          accessibilityState={{ disabled: events.isFetchingNextPage }}
          disabled={events.isFetchingNextPage}
          onPress={() => void events.fetchNextPage()}
        >
          <Text style={styles.loadMoreText}>{t('common.loadMore')}</Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 4 },
  title: { fontSize: 22, fontWeight: '600' },
  intro: { fontSize: 14, color: '#444', marginBottom: 4 },
  label: { fontSize: 13, fontWeight: '500', marginTop: 8, color: '#444' },
  input: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 16 },
  toggle: {
    marginTop: 12,
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 8,
    padding: 10,
    alignItems: 'center',
  },
  toggleText: { color: '#1f6feb', fontSize: 14, fontWeight: '600' },
  button: {
    marginTop: 12,
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  buttonText: { color: '#ffffff', fontSize: 15, fontWeight: '600' },
  row: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 12,
    marginTop: 8,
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
