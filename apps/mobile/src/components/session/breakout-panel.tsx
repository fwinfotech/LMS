import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { apiErrorCode } from '../../lib/api-error';
import type { RosterEntryDto } from '../../hooks/use-session';
import {
  useAssignParticipant,
  useAutoAssign,
  useBreakoutState,
  useClearTimer,
  useCreateRoom,
  useExtendTimer,
  useMoveParticipant,
  useObserveBreakout,
  useOpenBreakouts,
  useReturnAll,
  useSetTimer,
  type BreakoutRoomDto,
  type BreakoutTimerDto,
  type InheritedPolicyDto,
} from '../../hooks/use-breakouts';

const MIN_ROOMS = 2;
const MAX_NAME = 120;
const DEFAULT_EXTEND_SEC = 120;

const SHARE_MODE_LABEL = {
  HOST_ONLY: 'session.breakout.policy.share.HOST_ONLY',
  EXPLICIT_GRANT: 'session.breakout.policy.share.EXPLICIT_GRANT',
  ALL_PARTICIPANTS: 'session.breakout.policy.share.ALL_PARTICIPANTS',
} as const;

/**
 * Feature 007 (US1–US8) — the host breakout control panel. Host-only (gated by the
 * session role; the server re-checks every write — default-deny). Covers: create +
 * name >=2 rooms (US1); a roster of participants with assign/move controls
 * (US1/US2); auto-assign even distribution (US5); return-all / end-breakouts
 * (US3); the server-authoritative timer set/extend/clear + countdown (US6); the
 * visible observe-join (US4); and the read-only inherited recording/consent/
 * sharing posture (US8). Everything goes through `use-breakouts` over the generated
 * client (Article XIX); a 403/409 routes to an inline notice — the client never
 * authorizes. Mirrors apps/web's BreakoutPanel.
 */
export function BreakoutPanel({
  sessionToken,
  meetingId,
  roster,
  enabled = true,
}: {
  sessionToken: string | null;
  meetingId: string;
  roster: RosterEntryDto[];
  enabled?: boolean;
}) {
  const { t } = useTranslation();
  const state = useBreakoutState(sessionToken, meetingId, { enabled });
  const open = useOpenBreakouts(meetingId);
  const createRoom = useCreateRoom(meetingId);
  const assign = useAssignParticipant(meetingId);
  const move = useMoveParticipant(meetingId);
  const autoAssign = useAutoAssign(meetingId);
  const observe = useObserveBreakout(meetingId);
  const returnAll = useReturnAll(meetingId);
  const setTimer = useSetTimer(meetingId);
  const extendTimer = useExtendTimer(meetingId);
  const clearTimer = useClearTimer(meetingId);

  const [error, setError] = useState<string | null>(null);
  const [draftRooms, setDraftRooms] = useState<string[]>(['', '']);
  const [newRoomName, setNewRoomName] = useState('');
  const [timerMinutes, setTimerMinutes] = useState('5');

  const data = state.data;
  const isOpen = data?.status === 'OPEN';
  const rooms = useMemo(() => data?.rooms ?? [], [data?.rooms]);
  const memberships = useMemo(() => data?.memberships ?? [], [data?.memberships]);
  const timer = data?.timer ?? null;
  const inherited = data?.inheritedPolicy ?? null;

  const roomByParticipant = useMemo(() => {
    const m = new Map<string, string | null>();
    for (const ms of memberships) m.set(ms.participantId, ms.roomId);
    return m;
  }, [memberships]);

  function onError(err: unknown): void {
    const code = apiErrorCode(err);
    if (code === 'BREAKOUT_NOT_PERMITTED') setError(t('session.breakout.denied'));
    else if (code === 'BREAKOUT_OBSERVE_NOT_PERMITTED')
      setError(t('session.breakout.observeDenied'));
    else if (code === 'BREAKOUT_TOO_FEW_ROOMS')
      setError(t('session.breakout.tooFewRooms'));
    else if (code === 'BREAKOUT_ALREADY_OPEN')
      setError(t('session.breakout.alreadyOpen'));
    else if (code === 'BREAKOUT_NOT_OPEN') setError(t('session.breakout.notOpen'));
    else if (code === 'BREAKOUT_CLOSED') setError(t('session.breakout.roomClosed'));
    else if (code === 'BREAKOUT_NO_TIMER') setError(t('session.breakout.noTimer'));
    else setError(t('session.breakout.error'));
  }

  if (sessionToken === null) return null;

  function handleOpen(): void {
    if (sessionToken === null) return;
    const names = draftRooms.map((n) => n.trim()).filter((n) => n.length > 0);
    if (names.length < MIN_ROOMS) {
      setError(t('session.breakout.tooFewRooms'));
      return;
    }
    setError(null);
    open.mutate(
      { sessionToken, rooms: names.map((name) => ({ name })) },
      { onError },
    );
  }

  function handleCreateRoom(): void {
    if (sessionToken === null) return;
    const name = newRoomName.trim();
    if (name.length === 0) {
      setError(t('session.breakout.nameRequired'));
      return;
    }
    setError(null);
    createRoom.mutate(
      { sessionToken, name },
      { onSuccess: () => setNewRoomName(''), onError },
    );
  }

  function handleAssignOrMove(participantId: string, roomId: string | null): void {
    if (sessionToken === null) return;
    setError(null);
    const current = roomByParticipant.get(participantId);
    const alreadyPlaced = current !== undefined && current !== null;
    if (!alreadyPlaced && roomId !== null) {
      assign.mutate({ sessionToken, participantId, roomId }, { onError });
    } else {
      move.mutate({ sessionToken, participantId, roomId }, { onError });
    }
  }

  function handleSetTimer(): void {
    if (sessionToken === null) return;
    const minutes = Number.parseInt(timerMinutes, 10);
    if (!Number.isFinite(minutes) || minutes <= 0) {
      setError(t('session.breakout.timer.invalid'));
      return;
    }
    setError(null);
    setTimer.mutate({ sessionToken, durationSec: minutes * 60 }, { onError });
  }

  return (
    <View style={styles.section} accessibilityLabel={t('session.breakout.title')}>
      <Text style={styles.heading} accessibilityRole="header">
        {t('session.breakout.title')}
      </Text>

      {error !== null ? (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}

      {!isOpen ? (
        /* US1 — open + name >=2 rooms (the pre-open form). */
        <View style={styles.subBlock}>
          <Text style={styles.subHeading} accessibilityRole="header">
            {t('session.breakout.create.heading')}
          </Text>
          {draftRooms.map((name, i) => (
            <TextInput
              key={i}
              style={styles.input}
              value={name}
              maxLength={MAX_NAME}
              accessibilityLabel={t('session.breakout.create.roomName', {
                n: i + 1,
              })}
              placeholder={t('session.breakout.create.roomName', { n: i + 1 })}
              onChangeText={(val) =>
                setDraftRooms((prev) =>
                  prev.map((p, j) => (j === i ? val : p)),
                )
              }
            />
          ))}
          <Pressable
            style={styles.secondaryButton}
            accessibilityRole="button"
            onPress={() => setDraftRooms((prev) => [...prev, ''])}
          >
            <Text style={styles.secondaryButtonText}>
              {t('session.breakout.create.addRoom')}
            </Text>
          </Pressable>
          <Pressable
            style={styles.button}
            accessibilityRole="button"
            onPress={handleOpen}
          >
            <Text style={styles.buttonText}>
              {t('session.breakout.create.open')}
            </Text>
          </Pressable>
        </View>
      ) : (
        <>
          {/* US8 — the read-only inherited posture. */}
          {inherited !== null ? <InheritedPolicy policy={inherited} /> : null}

          {/* US6 — the countdown + set/extend/clear. */}
          <TimerControls
            timer={timer}
            timerMinutes={timerMinutes}
            onChangeMinutes={setTimerMinutes}
            onSet={handleSetTimer}
            onExtend={() => {
              setError(null);
              extendTimer.mutate(
                { sessionToken, extendBySec: DEFAULT_EXTEND_SEC },
                { onError },
              );
            }}
            onClear={() => {
              setError(null);
              clearTimer.mutate({ sessionToken }, { onError });
            }}
          />

          {/* US5 — auto-assign (even distribution). */}
          <Pressable
            style={styles.secondaryButton}
            accessibilityRole="button"
            onPress={() => {
              setError(null);
              autoAssign.mutate(
                { sessionToken, strategy: 'EVEN' },
                { onError },
              );
            }}
          >
            <Text style={styles.secondaryButtonText}>
              {t('session.breakout.autoAssign.even')}
            </Text>
          </Pressable>

          {/* US1 — add another room mid-session. */}
          <View style={styles.subBlock}>
            <Text style={styles.label}>
              {t('session.breakout.create.newRoomName')}
            </Text>
            <TextInput
              style={styles.input}
              value={newRoomName}
              maxLength={MAX_NAME}
              accessibilityLabel={t('session.breakout.create.newRoomName')}
              onChangeText={setNewRoomName}
            />
            <Pressable
              style={styles.secondaryButton}
              accessibilityRole="button"
              onPress={handleCreateRoom}
            >
              <Text style={styles.secondaryButtonText}>
                {t('session.breakout.create.addRoom')}
              </Text>
            </Pressable>
          </View>

          {/* Rooms + member counts + US4 observe-join. */}
          <Text style={styles.subHeading} accessibilityRole="header">
            {t('session.breakout.rooms.heading')}
          </Text>
          {rooms.map((room: BreakoutRoomDto) => (
            <View key={room.id} style={styles.roomRow}>
              <Text style={styles.roomName}>{room.name}</Text>
              <Text style={styles.muted}>
                {t('session.breakout.rooms.memberCount', { n: room.memberCount })}
              </Text>
              {room.status === 'OPEN' ? (
                <Pressable
                  style={styles.smallSecondary}
                  accessibilityRole="button"
                  onPress={() => {
                    setError(null);
                    observe.mutate(
                      { sessionToken, roomId: room.id },
                      { onError },
                    );
                  }}
                >
                  <Text style={styles.secondaryButtonText}>
                    {t('session.breakout.observe.join')}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ))}

          {/* US1/US2 — the roster with per-participant assign/move (who→where). */}
          <Text style={styles.subHeading} accessibilityRole="header">
            {t('session.breakout.assign.heading')}
          </Text>
          {roster
            .filter((entry) => entry.role !== 'HOST')
            .map((entry) => {
              const placed = roomByParticipant.get(entry.participantId) ?? null;
              return (
                <View key={entry.participantId} style={styles.assignRow}>
                  <Text style={styles.roomName}>{entry.displayName}</Text>
                  <View style={styles.assignChips}>
                    <Pressable
                      style={[
                        styles.smallSecondary,
                        placed === null ? styles.chipSelected : null,
                      ]}
                      accessibilityRole="button"
                      accessibilityState={{ selected: placed === null }}
                      accessibilityLabel={t('session.breakout.assign.placeLabel', {
                        name: entry.displayName,
                      })}
                      onPress={() =>
                        handleAssignOrMove(entry.participantId, null)
                      }
                    >
                      <Text
                        style={
                          placed === null
                            ? styles.chipTextSelected
                            : styles.secondaryButtonText
                        }
                      >
                        {t('session.breakout.assign.mainRoom')}
                      </Text>
                    </Pressable>
                    {rooms
                      .filter((r) => r.status === 'OPEN')
                      .map((r) => {
                        const selected = placed === r.id;
                        return (
                          <Pressable
                            key={r.id}
                            style={[
                              styles.smallSecondary,
                              selected ? styles.chipSelected : null,
                            ]}
                            accessibilityRole="button"
                            accessibilityState={{ selected }}
                            onPress={() =>
                              handleAssignOrMove(entry.participantId, r.id)
                            }
                          >
                            <Text
                              style={
                                selected
                                  ? styles.chipTextSelected
                                  : styles.secondaryButtonText
                              }
                            >
                              {r.name}
                            </Text>
                          </Pressable>
                        );
                      })}
                  </View>
                </View>
              );
            })}

          {/* US3 — end breakouts / return all. */}
          <Pressable
            style={styles.button}
            accessibilityRole="button"
            onPress={() => {
              setError(null);
              returnAll.mutate({ sessionToken }, { onError });
            }}
          >
            <Text style={styles.buttonText}>
              {t('session.breakout.returnAll')}
            </Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

/** US8 — the read-only inherited posture (no per-breakout control). Non-color cue. */
function InheritedPolicy({ policy }: { policy: InheritedPolicyDto }) {
  const { t } = useTranslation();
  return (
    <View
      style={styles.policyBlock}
      accessibilityLabel={t('session.breakout.policy.heading')}
    >
      <Text style={styles.subHeading} accessibilityRole="header">
        {t('session.breakout.policy.heading')}
      </Text>
      <Text style={styles.status} accessibilityRole="text">
        {policy.recordingActive
          ? '⏺ ' + t('session.breakout.policy.recordingOn')
          : t('session.breakout.policy.recordingOff')}
      </Text>
      <Text style={styles.status}>
        {policy.consentRequired
          ? t('session.breakout.policy.consentRequired')
          : t('session.breakout.policy.consentNotRequired')}
      </Text>
      <Text style={styles.status}>
        {t('session.breakout.policy.sharing')}
        {': '}
        {t(SHARE_MODE_LABEL[policy.sharePermissionMode])}
      </Text>
    </View>
  );
}

/** US6 — the host timer controls. The countdown is rendered from server truth. */
function TimerControls({
  timer,
  timerMinutes,
  onChangeMinutes,
  onSet,
  onExtend,
  onClear,
}: {
  timer: BreakoutTimerDto | null;
  timerMinutes: string;
  onChangeMinutes: (v: string) => void;
  onSet: () => void;
  onExtend: () => void;
  onClear: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View
      style={styles.subBlock}
      accessibilityLabel={t('session.breakout.timer.heading')}
    >
      <Text style={styles.subHeading} accessibilityRole="header">
        {t('session.breakout.timer.heading')}
      </Text>
      {timer !== null ? (
        <>
          <Text
            style={styles.status}
            accessibilityRole="text"
            accessibilityLiveRegion="polite"
          >
            {t('session.breakout.timer.remaining', {
              sec: Math.max(0, Math.floor(timer.remainingSec)),
            })}
          </Text>
          <View style={styles.timerButtons}>
            <Pressable
              style={styles.smallSecondary}
              accessibilityRole="button"
              onPress={onExtend}
            >
              <Text style={styles.secondaryButtonText}>
                {t('session.breakout.timer.extend')}
              </Text>
            </Pressable>
            <Pressable
              style={styles.smallSecondary}
              accessibilityRole="button"
              onPress={onClear}
            >
              <Text style={styles.secondaryButtonText}>
                {t('session.breakout.timer.clear')}
              </Text>
            </Pressable>
          </View>
        </>
      ) : (
        <>
          <Text style={styles.label}>
            {t('session.breakout.timer.minutes')}
          </Text>
          <TextInput
            style={styles.input}
            value={timerMinutes}
            keyboardType="number-pad"
            accessibilityLabel={t('session.breakout.timer.minutes')}
            onChangeText={onChangeMinutes}
          />
          <Pressable
            style={styles.secondaryButton}
            accessibilityRole="button"
            onPress={onSet}
          >
            <Text style={styles.secondaryButtonText}>
              {t('session.breakout.timer.set')}
            </Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    borderTopWidth: 1,
    borderTopColor: '#e0e0e0',
    paddingTop: 12,
    gap: 8,
  },
  heading: {
    fontSize: 16,
    fontWeight: '600',
  },
  subHeading: {
    fontSize: 14,
    fontWeight: '600',
    marginTop: 6,
  },
  label: {
    fontSize: 13,
    fontWeight: '500',
    color: '#444',
  },
  status: {
    fontSize: 14,
  },
  muted: {
    fontSize: 13,
    color: '#666',
  },
  error: {
    color: '#b00020',
    fontSize: 14,
  },
  subBlock: {
    gap: 6,
  },
  policyBlock: {
    gap: 2,
  },
  roomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  roomName: {
    fontSize: 14,
    fontWeight: '500',
  },
  assignRow: {
    gap: 4,
    marginBottom: 4,
  },
  assignChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  timerButtons: {
    flexDirection: 'row',
    gap: 8,
  },
  input: {
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 8,
    padding: 10,
    fontSize: 15,
  },
  button: {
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
  secondaryButton: {
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 8,
    padding: 10,
    alignItems: 'center',
  },
  secondaryButtonText: {
    color: '#1f6feb',
    fontSize: 14,
    fontWeight: '600',
  },
  smallSecondary: {
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  chipSelected: {
    backgroundColor: '#1f6feb',
  },
  chipTextSelected: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '600',
  },
});
