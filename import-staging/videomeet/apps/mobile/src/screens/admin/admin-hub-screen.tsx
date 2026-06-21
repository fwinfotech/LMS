import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { roleHasPermission } from '@repo/shared';
import { useOrgContext } from '../../context/auth-context';
import { roleLabel } from '../../lib/labels';
import type { AdminStackParamList } from '../../navigation/types';

/**
 * Batch D — the Admin hub. The landing surface for the role-gated admin console
 * (Owner/Admin manage; Auditor read-only) linking to every admin surface:
 * org dashboard + meeting-defaults / retention / legal-holds / diagnostics (014),
 * the audit explorer (009), billing (015), analytics (018), and the integrations
 * surfaces (019). Billing is additionally finance-gated (`billing:read`) and the
 * revenue slice of analytics is billing-gated — links are only shown for a role
 * that can read them; server default-deny is the backstop (Article VI).
 */
type Nav = NativeStackNavigationProp<AdminStackParamList, 'AdminHub'>;

/** The hub-reachable routes (all take undefined params; not the timeline). */
type HubRoute = Exclude<
  keyof AdminStackParamList,
  'AdminHub' | 'AdminAuditTimeline'
>;

interface HubLink {
  key: HubRoute;
  labelKey:
    | 'admin.hub.dashboard'
    | 'admin.hub.meetingDefaults'
    | 'admin.hub.retention'
    | 'admin.hub.legalHolds'
    | 'admin.hub.diagnostics'
    | 'admin.hub.audit'
    | 'admin.hub.billing'
    | 'admin.hub.analytics'
    | 'admin.hub.credentials'
    | 'admin.hub.webhooks'
    | 'admin.hub.calendar';
}

export function AdminHubScreen() {
  const { t } = useTranslation();
  const navigation = useNavigation<Nav>();
  const org = useOrgContext();

  if (org === null) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('admin.hub.title')}
        </Text>
        <Text accessibilityRole="text">{t('admin.hub.signinFirst')}</Text>
      </View>
    );
  }

  const canBilling = roleHasPermission(org.role, 'billing:read');
  const canManage = roleHasPermission(org.role, 'org:settings:update');

  const links: HubLink[] = [
    { key: 'AdminDashboard', labelKey: 'admin.hub.dashboard' },
    { key: 'AdminMeetingDefaults', labelKey: 'admin.hub.meetingDefaults' },
    { key: 'AdminRetention', labelKey: 'admin.hub.retention' },
    { key: 'AdminLegalHolds', labelKey: 'admin.hub.legalHolds' },
    { key: 'AdminDiagnostics', labelKey: 'admin.hub.diagnostics' },
    { key: 'AdminAudit', labelKey: 'admin.hub.audit' },
    { key: 'AdminAnalytics', labelKey: 'admin.hub.analytics' },
    ...(canBilling
      ? ([{ key: 'AdminBilling', labelKey: 'admin.hub.billing' }] as HubLink[])
      : []),
    { key: 'AdminCredentials', labelKey: 'admin.hub.credentials' },
    { key: 'AdminWebhooks', labelKey: 'admin.hub.webhooks' },
    { key: 'AdminCalendar', labelKey: 'admin.hub.calendar' },
  ];

  // Every hub route takes no params; a typed switch keeps navigate's overloads
  // happy (a union route name does not resolve a single overload otherwise).
  const goTo = (route: HubRoute): void => {
    navigation.navigate(route);
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('admin.hub.title')}
      </Text>
      <Text style={styles.intro}>{t('admin.hub.intro')}</Text>
      <Text style={styles.roleNote} accessibilityRole="text">
        {t('admin.hub.roleNote', { role: roleLabel(t, org.role) })}
      </Text>
      {!canManage ? (
        <Text style={styles.readOnly} accessibilityRole="text">
          {t('admin.hub.readOnlyNote')}
        </Text>
      ) : null}

      {links.map((link) => (
        <Pressable
          key={link.key}
          style={styles.linkButton}
          accessibilityRole="button"
          onPress={() => goTo(link.key)}
        >
          <Text style={styles.linkButtonText}>{t(link.labelKey)}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 8 },
  title: { fontSize: 22, fontWeight: '600' },
  intro: { fontSize: 14, color: '#444' },
  roleNote: { fontSize: 14, color: '#444' },
  readOnly: { fontSize: 13, color: '#7a3d00', marginBottom: 4 },
  linkButton: {
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 8,
    padding: 14,
    alignItems: 'center',
  },
  linkButtonText: { color: '#1f6feb', fontSize: 15, fontWeight: '600' },
});
