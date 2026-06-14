import { useState } from 'react';
import { ScrollView, StyleSheet, Text, Pressable, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { RouteProp } from '@react-navigation/native';
import { useRoute } from '@react-navigation/native';
import {
  useVerifyCertificate,
  type CertificateVerificationDto,
} from '../../hooks/use-attendance';
import { formatDateTime } from '../../lib/app-config';
import type { RecordsStackParamList } from '../../navigation/types';

/**
 * Feature 013 — the PUBLIC certificate verify screen (US6). UNAUTHENTICATED — a
 * third party (employer, accreditation body) confirms authenticity from the verify
 * token alone (deep-linked from a QR/verify link, or pasted). Valid / not-valid
 * (unknown / revoked) is shown as an explicit TEXT label (with a non-color glyph),
 * never color-only (WCAG 2.2 AA), exposing only the non-sensitive details. Mirrors
 * apps/web's CertificateVerifyPage.
 */
type Route = RouteProp<RecordsStackParamList, 'CertificateVerify'>;

export function CertificateVerifyScreen() {
  const { t } = useTranslation();
  const route = useRoute<Route>();
  const initialToken = route.params?.token ?? '';

  const [input, setInput] = useState(initialToken);
  const [token, setToken] = useState<string | null>(
    initialToken !== '' ? initialToken : null,
  );

  const verify = useVerifyCertificate(token);

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('attendance.verify.title')}
      </Text>
      <Text style={styles.intro}>{t('attendance.verify.intro')}</Text>

      <Text style={styles.label}>{t('attendance.verify.tokenLabel')}</Text>
      <TextInput
        style={styles.input}
        accessibilityLabel={t('attendance.verify.tokenLabel')}
        autoCapitalize="none"
        autoCorrect={false}
        value={input}
        onChangeText={setInput}
      />
      <Pressable
        style={[styles.button, input.trim() === '' ? styles.buttonDisabled : null]}
        accessibilityRole="button"
        accessibilityState={{ disabled: input.trim() === '' }}
        disabled={input.trim() === ''}
        onPress={() => setToken(input.trim())}
      >
        <Text style={styles.buttonText}>{t('attendance.verify.verify')}</Text>
      </Pressable>

      {verify.isFetching ? (
        <Text accessibilityRole="text" style={styles.status}>
          {t('attendance.verify.loading')}
        </Text>
      ) : null}

      {token !== null && !verify.isFetching ? (
        <VerifyResult data={verify.data} isError={verify.isError} />
      ) : null}
    </ScrollView>
  );
}

function VerifyResult({
  data,
  isError,
}: {
  data: CertificateVerificationDto | undefined;
  isError: boolean;
}) {
  const { t, i18n } = useTranslation();

  if (isError || data === undefined || !data.valid) {
    const revoked = data?.status === 'NOT_VALID_REVOKED';
    return (
      <View style={styles.resultSection}>
        <View
          style={styles.resultRow}
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
        >
          <Text style={styles.invalid} accessibilityElementsHidden>
            ✗
          </Text>
          <Text style={styles.invalid}>
            {revoked
              ? t('attendance.verify.notValidRevoked')
              : t('attendance.verify.notValidUnknown')}
          </Text>
        </View>
        {revoked && data?.subjectDisplayName != null ? (
          <>
            <Text style={styles.label}>{t('attendance.verify.subject')}</Text>
            <Text style={styles.value}>{data.subjectDisplayName}</Text>
            {data.revokedAt != null ? (
              <>
                <Text style={styles.label}>
                  {t('attendance.verify.revokedOn')}
                </Text>
                <Text style={styles.value}>
                  {formatDateTime(data.revokedAt, i18n.language)}
                </Text>
              </>
            ) : null}
          </>
        ) : null}
      </View>
    );
  }

  return (
    <View style={styles.resultSection}>
      <View
        style={styles.resultRow}
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
      >
        <Text style={styles.valid} accessibilityElementsHidden>
          ✓
        </Text>
        <Text style={styles.valid}>{t('attendance.verify.valid')}</Text>
      </View>
      {data.subjectDisplayName != null ? (
        <>
          <Text style={styles.label}>{t('attendance.verify.subject')}</Text>
          <Text style={styles.value}>{data.subjectDisplayName}</Text>
        </>
      ) : null}
      {data.session != null ? (
        <>
          <Text style={styles.label}>{t('attendance.verify.session')}</Text>
          <Text style={styles.value}>
            {data.session.meetingTitle} · {data.session.sessionDate}
          </Text>
        </>
      ) : null}
      {data.issuedAt != null ? (
        <>
          <Text style={styles.label}>{t('attendance.verify.date')}</Text>
          <Text style={styles.value}>
            {formatDateTime(data.issuedAt, i18n.language)}
          </Text>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 6 },
  title: { fontSize: 22, fontWeight: '600' },
  intro: { fontSize: 14, color: '#444', marginBottom: 8 },
  label: { fontSize: 13, fontWeight: '500', marginTop: 8, color: '#444' },
  value: { fontSize: 16 },
  input: { borderWidth: 1, borderRadius: 8, padding: 12, fontSize: 16 },
  status: { fontSize: 15, marginTop: 12 },
  resultSection: { marginTop: 16, gap: 2 },
  resultRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  valid: { fontSize: 18, fontWeight: '600', color: '#1a7f37' },
  invalid: { fontSize: 18, fontWeight: '600', color: '#b00020' },
  button: {
    marginTop: 14,
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  buttonDisabled: { backgroundColor: '#9bbcf0' },
  buttonText: { color: '#ffffff', fontSize: 15, fontWeight: '600' },
});
