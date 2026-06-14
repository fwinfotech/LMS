import { ScrollView, StyleSheet, Text, Pressable, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMyAttendance } from '../../hooks/use-attendance';
import { getGuestToken } from '../../context/guest-store';
import { ApiErrorText } from '../../components/api-error-text';
import { verdictLabel } from '../../lib/labels';
import type { RecordsStackParamList } from '../../navigation/types';

/**
 * Feature 013 — the participant self-view (US1, FR-033). Shows ONLY the caller's
 * OWN attendance record + own certificate for a session (never another participant's
 * — own-scope is enforced server-side). The verdict is shown as explicit TEXT, never
 * color-only (WCAG). A certificate, when present, links to the verify screen with its
 * id so the holder can confirm/share authenticity. The session token is the in-memory
 * guest/host token from the 002 join. Mirrors apps/web's MyAttendancePage.
 */
type Route = RouteProp<RecordsStackParamList, 'MyAttendance'>;
type Nav = NativeStackNavigationProp<RecordsStackParamList, 'MyAttendance'>;

export function MyAttendanceScreen() {
  const { t } = useTranslation();
  const route = useRoute<Route>();
  const navigation = useNavigation<Nav>();
  const { mediaSessionId } = route.params;
  const sessionToken = getGuestToken();

  const me = useMyAttendance(sessionToken, mediaSessionId);

  if (sessionToken === null) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('attendance.self.title')}
        </Text>
        <Text accessibilityRole="text">{t('attendance.self.signinFirst')}</Text>
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('attendance.self.title')}
      </Text>

      {me.isPending ? (
        <Text accessibilityRole="text">{t('attendance.self.loading')}</Text>
      ) : null}
      <ApiErrorText error={me.error} />

      {me.isSuccess && me.data === undefined ? (
        <Text accessibilityRole="text">{t('attendance.self.notFound')}</Text>
      ) : null}

      {me.data !== undefined ? (
        <View style={styles.section}>
          <Text style={styles.label}>{t('attendance.self.credited')}</Text>
          <Text style={styles.value}>
            {t('attendance.self.minutes', { count: me.data.creditedMinutes })}
          </Text>

          <Text style={styles.label}>{t('attendance.self.verdict')}</Text>
          <Text style={styles.value}>
            {verdictLabel(t, me.data.effectiveVerdict)}
          </Text>

          {me.data.lateJoin ? (
            <Text style={styles.flag} accessibilityRole="text">
              {t('attendance.self.lateJoin')}
            </Text>
          ) : null}
          {me.data.earlyLeave ? (
            <Text style={styles.flag} accessibilityRole="text">
              {t('attendance.self.earlyLeave')}
            </Text>
          ) : null}

          {me.data.certificate !== null &&
          me.data.certificate !== undefined ? (
            <>
              <Text style={styles.label}>
                {t('attendance.self.certificate')}
              </Text>
              <Pressable
                style={styles.secondaryButton}
                accessibilityRole="button"
                onPress={() => {
                  const cert = me.data?.certificate;
                  if (cert != null) {
                    navigation.navigate('CertificateVerify', {
                      token: cert.id,
                    });
                  }
                }}
              >
                <Text style={styles.secondaryButtonText}>
                  {t('attendance.self.viewCertificate')}
                </Text>
              </Pressable>
            </>
          ) : null}
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 24, gap: 8 },
  title: { fontSize: 22, fontWeight: '600' },
  section: { marginTop: 12, gap: 2 },
  label: { fontSize: 13, fontWeight: '500', marginTop: 8, color: '#444' },
  value: { fontSize: 16 },
  flag: { fontSize: 14, color: '#7a5b00', marginTop: 6 },
  secondaryButton: {
    marginTop: 10,
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  secondaryButtonText: { color: '#1f6feb', fontSize: 15, fontWeight: '600' },
});
