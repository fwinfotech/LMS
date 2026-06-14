import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useFileList, type FileListItemDto } from '../../hooks/use-files';
import { getGuestToken } from '../../context/guest-store';
import { ApiErrorText } from '../../components/api-error-text';
import { formatDateTime } from '../../lib/app-config';
import { fileCapabilityLabel, fileLifecycleLabel } from '../../lib/labels';
import type { RecordsStackParamList } from '../../navigation/types';

/**
 * Feature 010 — the session files list (US1/US2, FR-009). Role-gated server-side
 * (default-deny — a non-granted file is simply absent; the client never authorizes).
 * Each row shows the file, its lifecycle state, current version, and the caller's
 * effective capability (text, never color-only). A host/practitioner can upload
 * (the upload screen gates the actual write server-side). Mirrors apps/web's file
 * panel. The session token is the in-memory guest/host token from the 002 join.
 */
type Nav = NativeStackNavigationProp<RecordsStackParamList, 'Files'>;

export function FilesScreen() {
  const { t, i18n } = useTranslation();
  const navigation = useNavigation<Nav>();
  const route = useRoute<RouteProp<RecordsStackParamList, 'Files'>>();
  const { meetingId } = route.params;
  const sessionToken = getGuestToken();

  const files = useFileList(sessionToken, meetingId);

  if (sessionToken === null) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('files.list.title')}
        </Text>
        <Text accessibilityRole="text">{t('files.list.signinFirst')}</Text>
      </View>
    );
  }

  const items = files.data?.items ?? [];

  return (
    <View style={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('files.list.title')}
      </Text>

      <Pressable
        style={styles.uploadButton}
        accessibilityRole="button"
        onPress={() => navigation.navigate('FileUpload', { meetingId })}
      >
        <Text style={styles.uploadButtonText}>{t('files.list.uploadCta')}</Text>
      </Pressable>

      {files.isPending ? (
        <Text accessibilityRole="text">{t('files.list.loading')}</Text>
      ) : null}
      <ApiErrorText error={files.error} />

      {files.isSuccess && items.length === 0 ? (
        <Text accessibilityRole="text">{t('files.list.empty')}</Text>
      ) : null}

      <FlatList<FileListItemDto>
        data={items}
        keyExtractor={(file) => file.id}
        renderItem={({ item: file }) => (
          <Pressable
            style={styles.row}
            accessibilityRole="button"
            accessibilityLabel={`${file.displayName}. ${t('files.list.view')}`}
            onPress={() =>
              navigation.navigate('FileDetail', {
                meetingId,
                fileId: file.id,
              })
            }
          >
            <Text style={styles.rowTitle}>{file.displayName}</Text>
            <Text style={styles.rowMeta}>
              {fileLifecycleLabel(t, file.lifecycleState)} ·{' '}
              {fileCapabilityLabel(t, file.effectiveCapability)}
            </Text>
            {file.currentVersion !== null ? (
              <Text style={styles.rowMeta}>
                {t('files.list.versionLabel', {
                  n: file.currentVersion.versionSequence,
                })}{' '}
                · {formatDateTime(file.createdAt, i18n.language)}
              </Text>
            ) : null}
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 24, gap: 8 },
  title: { fontSize: 22, fontWeight: '600' },
  uploadButton: {
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
    marginBottom: 8,
  },
  uploadButtonText: { color: '#ffffff', fontSize: 15, fontWeight: '600' },
  row: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 12,
    marginBottom: 8,
    gap: 2,
  },
  rowTitle: { fontSize: 16, fontWeight: '600' },
  rowMeta: { fontSize: 14, color: '#444' },
});
