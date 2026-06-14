import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useOrgContext } from '../../context/auth-context';
import type { RecordsStackParamList } from '../../navigation/types';

/**
 * Features 010 + 013 — the Records hub. A member enters a meeting/session context
 * (the ids they were given for a session) and reaches the role-gated session files,
 * their own attendance + certificate, the public certificate-verify, and (for a
 * practitioner) the read-only attendance report. The hub keeps the records surfaces
 * reachable from the tab bar without coupling them to the live-session stack.
 */
type Nav = NativeStackNavigationProp<RecordsStackParamList, 'RecordsHub'>;

export function RecordsHubScreen() {
  const { t } = useTranslation();
  const navigation = useNavigation<Nav>();
  const org = useOrgContext();

  const [meetingId, setMeetingId] = useState('');
  const [mediaSessionId, setMediaSessionId] = useState('');

  const hasMeeting = meetingId.trim() !== '';
  const hasSession = mediaSessionId.trim() !== '';

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('records.title')}
      </Text>
      <Text style={styles.intro}>{t('records.intro')}</Text>

      <Text style={styles.label}>{t('records.meetingIdLabel')}</Text>
      <TextInput
        style={styles.input}
        accessibilityLabel={t('records.meetingIdLabel')}
        autoCapitalize="none"
        autoCorrect={false}
        value={meetingId}
        onChangeText={setMeetingId}
      />

      <Text style={styles.label}>{t('records.sessionIdLabel')}</Text>
      <TextInput
        style={styles.input}
        accessibilityLabel={t('records.sessionIdLabel')}
        autoCapitalize="none"
        autoCorrect={false}
        value={mediaSessionId}
        onChangeText={setMediaSessionId}
      />

      <Pressable
        style={[styles.button, hasMeeting ? null : styles.buttonDisabled]}
        accessibilityRole="button"
        accessibilityState={{ disabled: !hasMeeting }}
        disabled={!hasMeeting}
        onPress={() =>
          navigation.navigate('Files', { meetingId: meetingId.trim() })
        }
      >
        <Text style={styles.buttonText}>{t('records.openFiles')}</Text>
      </Pressable>

      <Pressable
        style={[styles.button, hasSession ? null : styles.buttonDisabled]}
        accessibilityRole="button"
        accessibilityState={{ disabled: !hasSession }}
        disabled={!hasSession}
        onPress={() =>
          navigation.navigate('MyAttendance', {
            mediaSessionId: mediaSessionId.trim(),
          })
        }
      >
        <Text style={styles.buttonText}>{t('records.openAttendance')}</Text>
      </Pressable>

      <Pressable
        style={styles.secondaryButton}
        accessibilityRole="button"
        onPress={() => navigation.navigate('CertificateVerify')}
      >
        <Text style={styles.secondaryButtonText}>{t('records.openVerify')}</Text>
      </Pressable>

      {org !== null ? (
        <Pressable
          style={styles.secondaryButton}
          accessibilityRole="button"
          onPress={() => navigation.navigate('AttendanceReport')}
        >
          <Text style={styles.secondaryButtonText}>
            {t('records.openReport')}
          </Text>
        </Pressable>
      ) : null}

      {!hasMeeting && !hasSession ? (
        <Text style={styles.hint} accessibilityRole="text">
          {t('records.noContext')}
        </Text>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 6 },
  title: { fontSize: 22, fontWeight: '600' },
  intro: { fontSize: 14, color: '#444', marginBottom: 8 },
  label: { fontSize: 13, fontWeight: '500', marginTop: 10, color: '#444' },
  input: { borderWidth: 1, borderRadius: 8, padding: 12, fontSize: 16 },
  button: {
    marginTop: 14,
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  buttonDisabled: { backgroundColor: '#9bbcf0' },
  buttonText: { color: '#ffffff', fontSize: 15, fontWeight: '600' },
  secondaryButton: {
    marginTop: 12,
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  secondaryButtonText: { color: '#1f6feb', fontSize: 15, fontWeight: '600' },
  hint: { fontSize: 14, color: '#444', marginTop: 16 },
});
