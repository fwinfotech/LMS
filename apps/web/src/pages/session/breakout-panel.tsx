import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiErrorCode } from '../../lib/api-error';
import type { RosterEntryDto } from '../../hooks/use-session-room';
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
  type InheritedPolicyDto,
  type BreakoutTimerDto,
} from '../../hooks/use-breakouts';

const MIN_ROOMS = 2;
const MAX_NAME = 120;
const DEFAULT_DURATION_SEC = 300;
const DEFAULT_EXTEND_SEC = 120;

/**
 * T075/T077/T078/T079/T080/T081 — the host breakout control panel (US1–US8). Host-
 * only (gated by the session role; the server re-checks every write — default-deny).
 * Covers: create + name >=2 rooms (US1); a roster of connected participants with
 * assign/move controls (US1/US2); auto-assign even distribution (US5); return-all /
 * end-breakouts (US3); the server-authoritative timer set/extend/clear + the
 * countdown + end-early (US6); the visible observe-join (US4); and the read-only
 * inherited recording/consent/sharing posture (US8). Everything goes through
 * `use-breakouts` over the generated client (Article XIX); a 403/409 routes to an
 * inline notice — the client never authorizes. Keyboard-operable; non-color cues.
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
  // The draft room names for the initial open (>=2). Starts with two empty rows.
  const [draftRooms, setDraftRooms] = useState<string[]>(['', '']);
  const [newRoomName, setNewRoomName] = useState('');
  const [timerMinutes, setTimerMinutes] = useState('5');

  const data = state.data;
  const isOpen = data?.status === 'OPEN';
  const rooms = data?.rooms ?? [];
  const memberships = data?.memberships ?? [];
  const timer = data?.timer ?? null;
  const inherited = data?.inheritedPolicy ?? null;

  // The current room of each participant from the host membership map (who→where).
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
    else if (code === 'BREAKOUT_TOO_FEW_ROOMS') setError(t('session.breakout.tooFewRooms'));
    else if (code === 'BREAKOUT_ALREADY_OPEN') setError(t('session.breakout.alreadyOpen'));
    else if (code === 'BREAKOUT_NOT_OPEN') setError(t('session.breakout.notOpen'));
    else if (code === 'BREAKOUT_CLOSED') setError(t('session.breakout.roomClosed'));
    else if (code === 'BREAKOUT_NO_TIMER') setError(t('session.breakout.noTimer'));
    else setError(code ?? 'error');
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
    createRoom.mutate({ sessionToken, name }, { onSuccess: () => setNewRoomName(''), onError });
  }

  function handleAssignOrMove(participantId: string, roomId: string | null): void {
    if (sessionToken === null) return;
    setError(null);
    const current = roomByParticipant.get(participantId);
    const alreadyPlaced = current !== undefined && current !== null;
    // A first placement is an assign (requires a concrete room); a re-placement (or
    // a return to main, roomId null) is a move.
    if (!alreadyPlaced && roomId !== null) {
      assign.mutate({ sessionToken, participantId, roomId }, { onError });
    } else {
      move.mutate({ sessionToken, participantId, roomId }, { onError });
    }
  }

  function handleAutoAssign(): void {
    if (sessionToken === null) return;
    setError(null);
    autoAssign.mutate({ sessionToken, strategy: 'EVEN' }, { onError });
  }

  function handleObserve(roomId: string): void {
    if (sessionToken === null) return;
    setError(null);
    observe.mutate({ sessionToken, roomId }, { onError });
  }

  function handleReturnAll(): void {
    if (sessionToken === null) return;
    setError(null);
    returnAll.mutate({ sessionToken }, { onError });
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

  function handleExtend(): void {
    if (sessionToken === null) return;
    setError(null);
    extendTimer.mutate({ sessionToken, extendBySec: DEFAULT_EXTEND_SEC }, { onError });
  }

  function handleClearTimer(): void {
    if (sessionToken === null) return;
    setError(null);
    clearTimer.mutate({ sessionToken }, { onError });
  }

  return (
    <section aria-label={t('session.breakout.title')} className="breakout-panel">
      <h2>{t('session.breakout.title')}</h2>

      {error !== null && (
        <p role="alert" className="breakout-error">
          {error}
        </p>
      )}

      {!isOpen ? (
        /* US1 — open + name >=2 rooms (the pre-open form). */
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleOpen();
          }}
        >
          <h3>{t('session.breakout.create.heading')}</h3>
          {draftRooms.map((name, i) => (
            <label key={i}>
              {t('session.breakout.create.roomName', { n: i + 1 })}
              <input
                type="text"
                value={name}
                maxLength={MAX_NAME}
                aria-label={t('session.breakout.create.roomName', { n: i + 1 })}
                onChange={(e) =>
                  setDraftRooms((prev) => prev.map((p, j) => (j === i ? e.target.value : p)))
                }
              />
            </label>
          ))}
          <button
            type="button"
            onClick={() => setDraftRooms((prev) => [...prev, ''])}
          >
            {t('session.breakout.create.addRoom')}
          </button>
          <button type="submit">{t('session.breakout.create.open')}</button>
        </form>
      ) : (
        <>
          {/* US8 — the read-only inherited posture (recording/consent/sharing). */}
          {inherited !== null && <InheritedPolicy policy={inherited} />}

          {/* US6 — the server-authoritative countdown + set/extend/clear + end-early. */}
          <TimerControls
            timer={timer}
            timerMinutes={timerMinutes}
            onChangeMinutes={setTimerMinutes}
            onSet={handleSetTimer}
            onExtend={handleExtend}
            onClear={handleClearTimer}
          />

          {/* US5 — auto-assign (even distribution). No conditional/self-selection. */}
          <div>
            <button type="button" onClick={handleAutoAssign}>
              {t('session.breakout.autoAssign.even')}
            </button>
          </div>

          {/* US1 — add another room mid-session. */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleCreateRoom();
            }}
          >
            <label>
              {t('session.breakout.create.newRoomName')}
              <input
                type="text"
                value={newRoomName}
                maxLength={MAX_NAME}
                aria-label={t('session.breakout.create.newRoomName')}
                onChange={(e) => setNewRoomName(e.target.value)}
              />
            </label>
            <button type="submit">{t('session.breakout.create.addRoom')}</button>
          </form>

          {/* The breakout layout (rooms + member counts) + US4 observe-join. */}
          <ul className="breakout-rooms" aria-label={t('session.breakout.rooms.heading')}>
            {rooms.map((room: BreakoutRoomDto) => (
              <li key={room.id} data-room-id={room.id}>
                <span>{room.name}</span>
                <span>{t('session.breakout.rooms.memberCount', { n: room.memberCount })}</span>
                {room.status === 'OPEN' && (
                  <button type="button" onClick={() => handleObserve(room.id)}>
                    {t('session.breakout.observe.join')}
                  </button>
                )}
              </li>
            ))}
          </ul>

          {/* US1/US2 — the roster with per-participant assign/move (who→where). */}
          <section aria-label={t('session.breakout.assign.heading')}>
            <h3>{t('session.breakout.assign.heading')}</h3>
            <ul className="breakout-roster">
              {roster
                .filter((entry) => entry.role !== 'HOST')
                .map((entry) => (
                  <li key={entry.participantId} data-participant-id={entry.participantId}>
                    <span>{entry.displayName}</span>
                    <label>
                      <span className="sr-only">
                        {t('session.breakout.assign.placeLabel', { name: entry.displayName })}
                      </span>
                      <select
                        aria-label={t('session.breakout.assign.placeLabel', {
                          name: entry.displayName,
                        })}
                        value={roomByParticipant.get(entry.participantId) ?? ''}
                        onChange={(e) =>
                          handleAssignOrMove(
                            entry.participantId,
                            e.target.value === '' ? null : e.target.value,
                          )
                        }
                      >
                        <option value="">{t('session.breakout.assign.mainRoom')}</option>
                        {rooms
                          .filter((r) => r.status === 'OPEN')
                          .map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name}
                            </option>
                          ))}
                      </select>
                    </label>
                  </li>
                ))}
            </ul>
          </section>

          {/* US3 — end breakouts / return all. */}
          <button type="button" onClick={handleReturnAll}>
            {t('session.breakout.returnAll')}
          </button>
        </>
      )}
    </section>
  );
}

/** US8 — the read-only inherited posture display (no per-breakout control). A
 * non-color cue (icon + text) carries the recording posture (WCAG 2.2 AA). */
function InheritedPolicy({ policy }: { policy: InheritedPolicyDto }) {
  const { t } = useTranslation();
  return (
    <section aria-label={t('session.breakout.policy.heading')} className="breakout-policy">
      <h3>{t('session.breakout.policy.heading')}</h3>
      <p role="status">
        {policy.recordingActive
          ? '⏺ ' + t('session.breakout.policy.recordingOn')
          : t('session.breakout.policy.recordingOff')}
      </p>
      <p>
        {policy.consentRequired
          ? t('session.breakout.policy.consentRequired')
          : t('session.breakout.policy.consentNotRequired')}
      </p>
      <p>
        {t('session.breakout.policy.sharing')}:{' '}
        {t(`session.breakout.policy.share.${policy.sharePermissionMode}`)}
      </p>
    </section>
  );
}

/** US6 — the host timer controls. The countdown is rendered from server truth
 * (`remainingSec`); the client never owns it. */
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
    <section aria-label={t('session.breakout.timer.heading')} className="breakout-timer">
      <h3>{t('session.breakout.timer.heading')}</h3>
      {timer !== null ? (
        <>
          <p role="status" aria-live="polite">
            {t('session.breakout.timer.remaining', {
              sec: Math.max(0, Math.floor(timer.remainingSec)),
            })}
          </p>
          <button type="button" onClick={onExtend}>
            {t('session.breakout.timer.extend')}
          </button>
          <button type="button" onClick={onClear}>
            {t('session.breakout.timer.clear')}
          </button>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSet();
          }}
        >
          <label>
            {t('session.breakout.timer.minutes')}
            <input
              type="number"
              min={1}
              value={timerMinutes}
              aria-label={t('session.breakout.timer.minutes')}
              onChange={(e) => onChangeMinutes(e.target.value)}
            />
          </label>
          <button type="submit">{t('session.breakout.timer.set')}</button>
        </form>
      )}
    </section>
  );
}

export { DEFAULT_DURATION_SEC };
