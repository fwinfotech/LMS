import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  useBeginArrival,
  useLeaveArrival,
  useOwnArrival,
  type ArrivalSelfDto,
} from '../../hooks/use-lobby';
import { useResolveJoin } from '../../hooks/use-join';
import { getGuestToken } from '../../context/guest-store';
import { apiErrorCode } from '../../lib/api-error';
import { ApiErrorText } from '../../components/api-error-text';
import { ConsentDialog } from '../../components/consent-dialog';
import { ConsentWithdraw } from '../../components/consent-withdraw';
import type { JoinStackParamList } from '../../navigation/types';

/**
 * Feature 003 + 012 — participant Waiting screen. The 002 participant join lands
 * here with its guest session token. BEFORE beginning to wait (and before any
 * media token is requested) the pre-join Consent prompt is shown when the
 * meeting has outstanding required notices — declining holds the person here. Once
 * consent is satisfied it begins waiting and polls own status so the view flips
 * to admitted / not-admitted / locked without a reload (admission truth is
 * server-authoritative). After admission the in-session "withdraw consent"
 * affordance is offered. Mirrors apps/web's WaitingPage + ConsentDialog/Withdraw.
 */
type Nav = NativeStackNavigationProp<JoinStackParamList, 'Lobby'>;

export function LobbyScreen() {
  const { t } = useTranslation();
  const navigation = useNavigation<Nav>();
  const route = useRoute<RouteProp<JoinStackParamList, 'Lobby'>>();
  const token = route.params.token;
  // The guest/host session token from the join flow (in-memory store), with the
  // route token as a fallback for a direct/resumed open.
  const sessionToken = getGuestToken() ?? token;

  // Resolve the join token to discover the meetingId (needed for the consent read).
  const resolved = useResolveJoin(token);
  const meetingId = resolved.data?.meeting.id ?? null;

  const [consentSatisfied, setConsentSatisfied] = useState(false);

  const begin = useBeginArrival();
  const poll = useOwnArrival(sessionToken, {
    enabled: consentSatisfied && (begin.isSuccess || begin.isIdle),
  });
  const leave = useLeaveArrival();

  // Begin waiting exactly once, after consent is satisfied and a token is held.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    if (!consentSatisfied) return;
    if (sessionToken === '' ) return;
    started.current = true;
    begin.mutate({ sessionToken });
  }, [consentSatisfied, sessionToken, begin]);

  if (sessionToken === '') {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('lobby.waiting.title')}
        </Text>
        <Text style={styles.alert} accessibilityRole="alert">
          {t('lobby.waiting.noToken')}
        </Text>
      </ScrollView>
    );
  }

  // Pre-join consent gate — shown before waiting/media when notices are outstanding.
  if (!consentSatisfied && meetingId !== null) {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('lobby.waiting.title')}
        </Text>
        <ConsentDialog
          sessionToken={sessionToken}
          meetingId={meetingId}
          onAllSatisfied={() => setConsentSatisfied(true)}
        />
      </ScrollView>
    );
  }

  if (!consentSatisfied) {
    // Still resolving the meeting (to know meetingId for the consent read).
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('lobby.waiting.title')}
        </Text>
        <Text style={styles.status} accessibilityRole="text">
          {t('lobby.waiting.connecting')}
        </Text>
      </ScrollView>
    );
  }

  // A typed refusal from the begin call (locked room, closed window, …).
  if (begin.isError) {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('lobby.waiting.title')}
        </Text>
        {apiErrorCode(begin.error) === 'ROOM_LOCKED' ? (
          <Text style={styles.alert} accessibilityRole="alert">
            {t('lobby.waiting.locked')}
          </Text>
        ) : (
          <ApiErrorText error={begin.error} />
        )}
      </ScrollView>
    );
  }

  const arrival: ArrivalSelfDto | undefined = poll.data ?? begin.data;

  if (arrival === undefined) {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('lobby.waiting.title')}
        </Text>
        <Text style={styles.status} accessibilityRole="text">
          {t('lobby.waiting.connecting')}
        </Text>
      </ScrollView>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('lobby.waiting.title')}
      </Text>
      <WaitingStatus arrival={arrival} />

      {arrival.state === 'WAITING' ? (
        <Pressable
          style={styles.button}
          accessibilityRole="button"
          accessibilityState={{ disabled: leave.isPending || leave.isSuccess }}
          disabled={leave.isPending || leave.isSuccess}
          onPress={() => leave.mutate(sessionToken)}
        >
          <Text style={styles.buttonText}>{t('lobby.waiting.leave')}</Text>
        </Pressable>
      ) : null}

      {/* Admitted → proceed to the pre-join device check, then the live session
          (features 004–008). Admission truth is server-authoritative; this CTA is
          only reachable once the poll reports ADMITTED. */}
      {arrival.state === 'ADMITTED' && meetingId !== null ? (
        <Pressable
          style={styles.button}
          accessibilityRole="button"
          onPress={() =>
            navigation.navigate('Prejoin', { meetingId, token: sessionToken })
          }
        >
          <Text style={styles.buttonText}>{t('lobby.waiting.enterSession')}</Text>
        </Pressable>
      ) : null}

      {/* In-session consent withdrawal (DPDP) — offered once admitted. */}
      {arrival.state === 'ADMITTED' && meetingId !== null ? (
        <ConsentWithdraw meetingId={meetingId} sessionToken={sessionToken} />
      ) : null}
    </ScrollView>
  );
}

/** Renders the authoritative arrival state in a live region. */
function WaitingStatus({ arrival }: { arrival: ArrivalSelfDto }) {
  const { t } = useTranslation();

  if (arrival.state === 'ADMITTED') {
    return (
      <Text
        style={styles.status}
        accessibilityRole="text"
        accessibilityLiveRegion="polite"
      >
        {arrival.readmission
          ? t('lobby.waiting.reconnected')
          : t('lobby.waiting.admitted')}
      </Text>
    );
  }
  if (arrival.state === 'DENIED') {
    return (
      <Text
        style={styles.alert}
        accessibilityRole="alert"
        accessibilityLiveRegion="assertive"
      >
        {t('lobby.waiting.denied')}
      </Text>
    );
  }
  if (arrival.state === 'LEFT') {
    return (
      <Text
        style={styles.status}
        accessibilityRole="text"
        accessibilityLiveRegion="polite"
      >
        {t('lobby.waiting.left')}
      </Text>
    );
  }
  return (
    <Text
      style={styles.status}
      accessibilityRole="text"
      accessibilityLiveRegion="polite"
    >
      {arrival.positionInQueue !== null
        ? t('lobby.waiting.position', { n: arrival.positionInQueue })
        : t('lobby.waiting.held')}
    </Text>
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
  status: {
    fontSize: 16,
  },
  alert: {
    fontSize: 16,
    color: '#b00020',
  },
  button: {
    marginTop: 8,
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  buttonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
});
