import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { RouteProp } from '@react-navigation/native';
import { useRoute } from '@react-navigation/native';
import {
  useAuthorizeUpload,
  useFinalizeUpload,
  putFileBytes,
} from '../../hooks/use-files';
import { getGuestToken } from '../../context/guest-store';
import { ApiErrorText } from '../../components/api-error-text';
import { pickDocument, type PickedDocument } from '../../lib/document-picker';
import type { RecordsStackParamList } from '../../navigation/types';

/**
 * Feature 010 — file upload (US1). The pick step goes through the MOCKABLE
 * document-picker boundary (native on a device, returns null on this JS host so
 * the screen renders + is testable). The real flow is: declare metadata →
 * authorize (host/assistant/admin server-side — the client never authorizes) →
 * PUT bytes to the signed capability URL (a direct fetch, the Article XIX seam) →
 * finalize (idempotent consume + scan gate). A typed 403 surfaces as a permission
 * denial; the uploaded file appears in the list once the scan passes. Mirrors
 * apps/web's upload flow (browser File → the same authorize/PUT/finalize).
 */
type Route = RouteProp<RecordsStackParamList, 'FileUpload'>;

type Phase = 'idle' | 'uploading' | 'done' | 'failed';

export function FileUploadScreen() {
  const { t } = useTranslation();
  const route = useRoute<Route>();
  const { meetingId } = route.params;
  const sessionToken = getGuestToken();

  const authorize = useAuthorizeUpload(meetingId);
  const finalize = useFinalizeUpload(meetingId);

  const [picked, setPicked] = useState<PickedDocument | null>(null);
  const [pickUnavailable, setPickUnavailable] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');

  async function onPick(): Promise<void> {
    const doc = await pickDocument();
    if (doc === null) {
      setPickUnavailable(true);
      return;
    }
    setPicked(doc);
    setPickUnavailable(false);
    setPhase('idle');
  }

  async function onUpload(): Promise<void> {
    if (sessionToken === null || picked === null) return;
    setPhase('uploading');
    try {
      const auth = await authorize.mutateAsync({
        sessionToken,
        displayName: picked.name,
        declaredType: picked.mimeType,
        declaredSize: picked.size,
      });
      const put = await putFileBytes(auth.uploadUrl, picked.bytes);
      if (!put.ok) {
        setPhase('failed');
        return;
      }
      await finalize.mutateAsync({
        sessionToken,
        fileId: auth.fileId,
        uploadAuthorizationId: auth.uploadAuthorizationId,
      });
      setPhase('done');
    } catch {
      // The typed-envelope error is rendered from the mutation state below.
      setPhase('failed');
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('files.upload.title')}
      </Text>
      <Text style={styles.intro}>{t('files.upload.intro')}</Text>

      <Pressable
        style={styles.secondaryButton}
        accessibilityRole="button"
        onPress={() => void onPick()}
      >
        <Text style={styles.secondaryButtonText}>{t('files.upload.pick')}</Text>
      </Pressable>

      {pickUnavailable ? (
        <Text style={styles.hint} accessibilityRole="text">
          {t('files.upload.pickUnavailable')}
        </Text>
      ) : null}

      {picked !== null ? (
        <Text style={styles.status} accessibilityRole="text">
          {t('files.upload.picked', { name: picked.name })}
        </Text>
      ) : null}

      <ApiErrorText error={authorize.error} />
      <ApiErrorText error={finalize.error} />

      {phase === 'done' ? (
        <Text style={styles.status} accessibilityRole="alert">
          {t('files.upload.uploaded')}
        </Text>
      ) : null}
      {phase === 'failed' &&
      authorize.error == null &&
      finalize.error == null ? (
        <Text style={styles.error} accessibilityRole="alert">
          {t('files.upload.failed')}
        </Text>
      ) : null}

      <Pressable
        style={[
          styles.button,
          picked === null || phase === 'uploading' ? styles.buttonDisabled : null,
        ]}
        accessibilityRole="button"
        accessibilityState={{ disabled: picked === null || phase === 'uploading' }}
        disabled={picked === null || phase === 'uploading'}
        onPress={() => void onUpload()}
      >
        <Text style={styles.buttonText}>
          {phase === 'uploading'
            ? t('files.upload.uploading')
            : t('files.upload.submit')}
        </Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 8 },
  title: { fontSize: 22, fontWeight: '600' },
  intro: { fontSize: 14, color: '#444', marginBottom: 8 },
  status: { fontSize: 15, marginTop: 8 },
  hint: { fontSize: 14, color: '#444', marginTop: 8 },
  error: { fontSize: 14, color: '#b00020', marginTop: 8 },
  secondaryButton: {
    marginTop: 8,
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  secondaryButtonText: { color: '#1f6feb', fontSize: 15, fontWeight: '600' },
  button: {
    marginTop: 20,
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    padding: 14,
    alignItems: 'center',
  },
  buttonDisabled: { backgroundColor: '#9bbcf0' },
  buttonText: { color: '#ffffff', fontSize: 16, fontWeight: '600' },
});
