import { ScrollView, StyleSheet, Text, Pressable, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { RouteProp } from '@react-navigation/native';
import { useRoute } from '@react-navigation/native';
import {
  useFileAccessLog,
  useFileList,
  useIssueFileAccess,
  fileContentUrl,
} from '../../hooks/use-files';
import { getGuestToken } from '../../context/guest-store';
import { useOrgContext } from '../../context/auth-context';
import { ApiErrorText } from '../../components/api-error-text';
import { formatDateTime } from '../../lib/app-config';
import {
  fileCapabilityLabel,
  fileLifecycleLabel,
  fileScanLabel,
} from '../../lib/labels';
import { isForbidden } from '../../lib/api-error';
import type { RecordsStackParamList } from '../../navigation/types';

/**
 * Feature 010 — file detail + preview/download affordance + version history (US2).
 * Issuing an access URL (VIEW/DOWNLOAD) is default-deny + LOGGED server-side — the
 * screen requests the signed URL and surfaces the resolved content URL (the actual
 * open/save runs on the device via the native viewer; here we show the affordance
 * and that the access was logged). Version history reads the org access-log
 * (file:read, admins) and degrades gracefully to a note on a typed 403. The
 * download action is only offered when the caller's effective capability allows it.
 */
type Route = RouteProp<RecordsStackParamList, 'FileDetail'>;

export function FileDetailScreen() {
  const { t, i18n } = useTranslation();
  const route = useRoute<Route>();
  const { meetingId, fileId } = route.params;
  const sessionToken = getGuestToken();
  const org = useOrgContext();

  const files = useFileList(sessionToken, meetingId);
  const file = files.data?.items.find((item) => item.id === fileId);
  const access = useIssueFileAccess();
  const log = useFileAccessLog(org?.orgId ?? null, fileId);

  function issue(capability: 'VIEW' | 'DOWNLOAD'): void {
    if (sessionToken === null) return;
    access.mutate({ sessionToken, fileId, capability });
  }

  const canDownload = file?.effectiveCapability === 'DOWNLOAD';
  const resolvedUrl =
    access.data !== undefined ? fileContentUrl(access.data.accessUrl) : null;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      {files.isPending ? (
        <Text accessibilityRole="text">{t('common.loading')}</Text>
      ) : null}
      <ApiErrorText error={files.error} />

      {file !== undefined ? (
        <>
          <Text style={styles.title} accessibilityRole="header">
            {file.displayName}
          </Text>

          <View style={styles.section}>
            <Text style={styles.label}>{t('files.detail.typeLabel')}</Text>
            <Text style={styles.value}>{file.declaredType}</Text>
            <Text style={styles.label}>{t('files.detail.stateLabel')}</Text>
            <Text style={styles.value}>
              {fileLifecycleLabel(t, file.lifecycleState)}
            </Text>
            <Text style={styles.label}>{t('files.detail.addedLabel')}</Text>
            <Text style={styles.value}>
              {formatDateTime(file.createdAt, i18n.language)}
            </Text>
            <Text style={styles.label}>
              {t('files.detail.capabilityLabel')}
            </Text>
            <Text style={styles.value}>
              {fileCapabilityLabel(t, file.effectiveCapability)}
            </Text>
          </View>

          <View style={styles.section}>
            <Pressable
              style={styles.button}
              accessibilityRole="button"
              accessibilityState={{ disabled: access.isPending }}
              disabled={access.isPending}
              onPress={() => issue('VIEW')}
            >
              <Text style={styles.buttonText}>{t('files.detail.preview')}</Text>
            </Pressable>
            {canDownload ? (
              <Pressable
                style={styles.secondaryButton}
                accessibilityRole="button"
                accessibilityState={{ disabled: access.isPending }}
                disabled={access.isPending}
                onPress={() => issue('DOWNLOAD')}
              >
                <Text style={styles.secondaryButtonText}>
                  {t('files.detail.download')}
                </Text>
              </Pressable>
            ) : null}
            <ApiErrorText error={access.error} />
            {resolvedUrl !== null ? (
              <>
                <Text style={styles.status} accessibilityRole="text">
                  {t('files.detail.accessIssued')}
                </Text>
                <Text selectable style={styles.linkValue}>
                  {resolvedUrl}
                </Text>
              </>
            ) : null}
            <Text style={styles.hint}>
              {t('files.detail.previewUnavailable')}
            </Text>
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>
              {t('files.detail.versionsTitle')}
            </Text>
            {isForbidden(log.error) || (org === null && !log.isPending) ? (
              <Text accessibilityRole="text">
                {t('files.detail.historyUnavailable')}
              </Text>
            ) : log.isPending ? (
              <Text accessibilityRole="text">{t('common.loading')}</Text>
            ) : log.data !== undefined && log.data.versions.length > 0 ? (
              log.data.versions.map((version) => (
                <View key={version.id} style={styles.versionRow}>
                  <Text style={styles.value}>
                    {t('files.list.versionLabel', {
                      n: version.versionSequence,
                    })}
                  </Text>
                  <Text style={styles.rowMeta}>
                    {fileScanLabel(t, version.scanStatus)} ·{' '}
                    {formatDateTime(version.createdAt, i18n.language)}
                  </Text>
                </View>
              ))
            ) : (
              <Text accessibilityRole="text">{t('files.detail.noVersions')}</Text>
            )}
          </View>
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 8 },
  title: { fontSize: 22, fontWeight: '600' },
  section: { marginTop: 16, gap: 2 },
  sectionTitle: { fontSize: 17, fontWeight: '600', marginBottom: 4 },
  label: { fontSize: 13, fontWeight: '500', marginTop: 6, color: '#444' },
  value: { fontSize: 16 },
  rowMeta: { fontSize: 14, color: '#444' },
  versionRow: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 10,
    marginTop: 6,
  },
  status: { fontSize: 15, marginTop: 8 },
  linkValue: { fontSize: 13, color: '#1f6feb', marginTop: 4 },
  hint: { fontSize: 13, color: '#444', marginTop: 8 },
  button: {
    marginTop: 4,
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  secondaryButton: {
    marginTop: 10,
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  buttonText: { color: '#ffffff', fontSize: 15, fontWeight: '600' },
  secondaryButtonText: { color: '#1f6feb', fontSize: 15, fontWeight: '600' },
});
