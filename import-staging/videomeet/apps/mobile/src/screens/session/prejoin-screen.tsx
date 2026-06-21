import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  getStoredDeviceChoice,
  storeDeviceChoice,
} from '../../lib/media-devices';
import { getGuestToken } from '../../context/guest-store';
import type { SessionStackParamList } from '../../navigation/types';

/**
 * Feature 004 (US1) — the pre-join device check. On a real device the camera
 * preview, the live mic-level meter and the speaker test are NATIVE concerns
 * (they need the device + permissions) behind the media boundary; on this JS host
 * the screen presents the readiness check + the camera toggle and persists the
 * choice (mic/camera/speaker on/off) into the in-memory device store so it carries
 * into the room. Camera is NOT mandatory — a participant without a camera proceeds
 * audio-only (the CTA text reflects that). Mirrors apps/web's SessionPrejoinPage.
 */
type Nav = NativeStackNavigationProp<SessionStackParamList, 'Prejoin'>;

export function SessionPrejoinScreen() {
  const { t } = useTranslation();
  const navigation = useNavigation<Nav>();
  const route = useRoute<RouteProp<SessionStackParamList, 'Prejoin'>>();
  const meetingId = route.params.meetingId;
  const token = route.params.token ?? getGuestToken() ?? '';

  const initial = getStoredDeviceChoice();
  const [cameraEnabled, setCameraEnabled] = useState(!initial.cameraDisabled);
  const [micEnabled, setMicEnabled] = useState(initial.audioDeviceId !== '');

  function proceed(): void {
    storeDeviceChoice({
      cameraDisabled: !cameraEnabled,
      // A null device id selects the platform default; the empty string marks an
      // explicit "off" so the room joins listen-only.
      audioDeviceId: micEnabled ? null : '',
      videoDeviceId: cameraEnabled ? null : '',
    });
    navigation.navigate('SessionRoom', { meetingId, token });
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('session.prejoin.title')}
      </Text>
      <Text style={styles.body}>{t('session.prejoin.subtitle')}</Text>

      {/* The live camera preview + mic meter run on a capable host behind the
          media boundary; here we present the readiness as TEXT (no color cue). */}
      <Text style={styles.status} accessibilityRole="text">
        {t('session.prejoin.previewUnavailable')}
      </Text>

      <View style={styles.row}>
        <Switch
          value={cameraEnabled}
          onValueChange={setCameraEnabled}
          accessibilityLabel={t('session.prejoin.cameraToggle')}
        />
        <Text style={styles.rowLabel}>
          {cameraEnabled
            ? t('session.prejoin.cameraOn')
            : t('session.prejoin.cameraOff')}
        </Text>
      </View>

      <View style={styles.row}>
        <Switch
          value={micEnabled}
          onValueChange={setMicEnabled}
          accessibilityLabel={t('session.prejoin.micToggle')}
        />
        <Text style={styles.rowLabel}>
          {micEnabled
            ? t('session.prejoin.micOn')
            : t('session.prejoin.micOff')}
        </Text>
      </View>

      <Pressable
        style={styles.button}
        accessibilityRole="button"
        onPress={proceed}
      >
        <Text style={styles.buttonText}>
          {cameraEnabled
            ? t('session.prejoin.join')
            : t('session.prejoin.joinAudioOnly')}
        </Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 24,
    gap: 12,
  },
  title: {
    fontSize: 22,
    fontWeight: '600',
  },
  body: {
    fontSize: 15,
  },
  status: {
    fontSize: 14,
    color: '#666',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  rowLabel: {
    fontSize: 15,
  },
  button: {
    marginTop: 16,
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    padding: 14,
    alignItems: 'center',
  },
  buttonText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '600',
  },
});
