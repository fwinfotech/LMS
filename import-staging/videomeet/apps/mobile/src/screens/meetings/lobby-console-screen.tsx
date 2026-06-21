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
import type { RouteProp } from '@react-navigation/native';
import { useRoute } from '@react-navigation/native';
import { roleHasPermission } from '@repo/shared';
import { useOrgContext } from '../../context/auth-context';
import {
  useAdmitArrival,
  useDenyArrival,
  useLobbyQueue,
  useLobbySocket,
  useLockRoom,
  useMarkHostPresent,
  useUnlockRoom,
  type ArrivalViewDto,
  type RoomStateDto,
} from '../../hooks/use-lobby';
import { ApiErrorText } from '../../components/api-error-text';
import { inviteStatusLabel } from '../../lib/labels';
import type { MeetingsStackParamList } from '../../navigation/types';

/**
 * Feature 003 — host (and granted-assistant) Admission screen: a live FIFO
 * waiting queue with per-person admit/deny and room lock/unlock + host-present.
 * Admission truth is server-authoritative — every action is a typed mutation
 * through `@repo/api-client`; the realtime hook only invalidates the cache
 * (mockable boundary; REST poll is the fallback). Mirrors apps/web's
 * LobbyHostConsolePage (batch-A subset — flags/override stay on web/admin).
 */
export function LobbyConsoleScreen() {
  const { t } = useTranslation();
  const route = useRoute<RouteProp<MeetingsStackParamList, 'LobbyConsole'>>();
  const org = useOrgContext();
  const orgId = org?.orgId ?? null;
  const { meetingId } = route.params;

  const queue = useLobbyQueue(orgId, meetingId);
  useLobbySocket({ orgId, meetingId });

  const admit = useAdmitArrival(orgId, meetingId);
  const deny = useDenyArrival(orgId, meetingId);
  const lock = useLockRoom(orgId, meetingId);
  const unlock = useUnlockRoom(orgId, meetingId);
  const hostPresent = useMarkHostPresent(orgId, meetingId);

  if (org === null) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('lobby.console.title')}
        </Text>
        <Text accessibilityRole="alert">{t('lobby.console.signinFirst')}</Text>
      </View>
    );
  }

  const room = queue.data?.room;
  const items = queue.data?.items ?? [];
  const waiting = items.filter((arrival) => arrival.state === 'WAITING');
  const canLock = roleHasPermission(org.role, 'lobby:lock');

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('lobby.console.title')}
      </Text>

      {room !== undefined ? (
        <RoomControls
          room={room}
          canLock={canLock}
          onHostPresent={() => hostPresent.mutate()}
          onLock={() => lock.mutate()}
          onUnlock={() => unlock.mutate()}
          lockPending={lock.isPending || unlock.isPending}
          lockError={lock.error}
          hostPresentPending={hostPresent.isPending}
        />
      ) : null}

      {queue.isPending ? (
        <Text accessibilityRole="text">{t('common.loading')}</Text>
      ) : null}
      <ApiErrorText error={queue.error} />
      <ApiErrorText error={admit.error} />
      <ApiErrorText error={deny.error} />

      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t('lobby.console.queueHeading', { n: waiting.length })}
      </Text>

      {queue.isSuccess && waiting.length === 0 ? (
        <Text accessibilityRole="text">{t('lobby.console.empty')}</Text>
      ) : (
        waiting.map((arrival, index) => (
          <ArrivalRow
            key={arrival.id}
            arrival={arrival}
            position={index + 1}
            onAdmit={() => admit.mutate(arrival.id)}
            onDeny={(reason) =>
              deny.mutate(
                reason === ''
                  ? { arrivalId: arrival.id }
                  : { arrivalId: arrival.id, reason },
              )
            }
            actionPending={admit.isPending || deny.isPending}
          />
        ))
      )}
    </ScrollView>
  );
}

/** Lock/unlock + host-present controls. Lock disabled until host present. */
function RoomControls({
  room,
  canLock,
  onHostPresent,
  onLock,
  onUnlock,
  lockPending,
  lockError,
  hostPresentPending,
}: {
  room: RoomStateDto;
  canLock: boolean;
  onHostPresent: () => void;
  onLock: () => void;
  onUnlock: () => void;
  lockPending: boolean;
  lockError: unknown;
  hostPresentPending: boolean;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.roomControls} accessibilityLabel={t('lobby.room.label')}>
      {room.locked ? (
        <Text style={styles.alert} accessibilityRole="alert">
          {t('lobby.room.lockedBanner')}
        </Text>
      ) : null}
      {!room.hostPresent ? (
        <Pressable
          style={styles.secondaryButton}
          accessibilityRole="button"
          accessibilityState={{ disabled: hostPresentPending }}
          disabled={hostPresentPending}
          onPress={onHostPresent}
        >
          <Text style={styles.secondaryButtonText}>
            {t('lobby.room.markPresent')}
          </Text>
        </Pressable>
      ) : null}
      {canLock ? (
        room.locked ? (
          <Pressable
            style={styles.secondaryButton}
            accessibilityRole="button"
            accessibilityState={{ disabled: lockPending }}
            disabled={lockPending}
            onPress={onUnlock}
          >
            <Text style={styles.secondaryButtonText}>
              {t('lobby.room.unlock')}
            </Text>
          </Pressable>
        ) : (
          <Pressable
            style={[
              styles.secondaryButton,
              !room.hostPresent ? styles.buttonDisabled : null,
            ]}
            accessibilityRole="button"
            accessibilityState={{ disabled: lockPending || !room.hostPresent }}
            disabled={lockPending || !room.hostPresent}
            onPress={onLock}
          >
            <Text style={styles.secondaryButtonText}>{t('lobby.room.lock')}</Text>
          </Pressable>
        )
      ) : null}
      <ApiErrorText error={lockError} />
    </View>
  );
}

/** A single waiting arrival row with admit/deny. */
function ArrivalRow({
  arrival,
  position,
  onAdmit,
  onDeny,
  actionPending,
}: {
  arrival: ArrivalViewDto;
  position: number;
  onAdmit: () => void;
  onDeny: (reason: string) => void;
  actionPending: boolean;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const waitMinutes = Math.floor(arrival.waitingMs / 60000);
  return (
    <View
      style={styles.row}
      accessibilityLabel={arrival.claimedDisplayName}
    >
      <Text style={styles.rowName}>
        {t('lobby.console.position', { n: position })}{' '}
        {arrival.claimedDisplayName}
      </Text>
      <Text style={styles.rowMeta}>
        {inviteStatusLabel(t, arrival.inviteStatus)} ·{' '}
        {t('lobby.console.waited', { minutes: waitMinutes })}
      </Text>
      {arrival.reasonForVisit !== null && arrival.reasonForVisit !== '' ? (
        <Text style={styles.rowMeta}>
          {t('lobby.console.reason', { reason: arrival.reasonForVisit })}
        </Text>
      ) : null}

      <View style={styles.rowActions}>
        <Pressable
          style={styles.admitButton}
          accessibilityRole="button"
          accessibilityState={{ disabled: actionPending }}
          disabled={actionPending}
          onPress={onAdmit}
        >
          <Text style={styles.admitButtonText}>{t('lobby.console.admit')}</Text>
        </Pressable>
      </View>

      <Text style={styles.label}>{t('lobby.console.denyReason')}</Text>
      <TextInput
        style={styles.input}
        accessibilityLabel={t('lobby.console.denyReason')}
        autoCapitalize="none"
        value={reason}
        onChangeText={setReason}
      />
      <Pressable
        style={styles.denyButton}
        accessibilityRole="button"
        accessibilityState={{ disabled: actionPending }}
        disabled={actionPending}
        onPress={() => onDeny(reason)}
      >
        <Text style={styles.denyButtonText}>{t('lobby.console.deny')}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 24,
    gap: 8,
  },
  title: {
    fontSize: 22,
    fontWeight: '600',
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '600',
    marginTop: 12,
  },
  roomControls: {
    gap: 8,
    marginVertical: 8,
  },
  row: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 12,
    marginBottom: 8,
    gap: 4,
  },
  rowName: {
    fontSize: 16,
    fontWeight: '600',
  },
  rowMeta: {
    fontSize: 14,
    color: '#444',
  },
  rowActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 6,
  },
  label: {
    fontSize: 13,
    fontWeight: '500',
    marginTop: 6,
    color: '#444',
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    fontSize: 15,
  },
  admitButton: {
    backgroundColor: '#1a7f37',
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 18,
  },
  admitButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  denyButton: {
    marginTop: 6,
    backgroundColor: '#b00020',
    borderRadius: 8,
    padding: 10,
    alignItems: 'center',
  },
  denyButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  secondaryButton: {
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 8,
    padding: 10,
    alignItems: 'center',
  },
  secondaryButtonText: {
    color: '#1f6feb',
    fontSize: 15,
    fontWeight: '600',
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  alert: {
    fontSize: 15,
    color: '#b00020',
  },
});
