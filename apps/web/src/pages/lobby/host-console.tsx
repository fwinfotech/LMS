import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { roleHasPermission } from '@repo/shared';
import {
  useAdmitArrival,
  useDenyArrival,
  useFlagArrival,
  useLobbyQueue,
  useLockRoom,
  useMarkHostPresent,
  useOverrideArrival,
  useUnlockRoom,
  type ArrivalViewDto,
  type RoomStateDto,
} from '../../hooks/use-lobby';
import { useLobbySocket } from '../../hooks/use-lobby-socket';
import { useOrgContext, MeetingsSignInGate } from '../../components/meetings-shell';
import { apiErrorCode } from '../../lib/api-error';
import { ApiErrorAlert } from '../../components/api-error-alert';

/**
 * T037/T048/T067/T071/T086/T093 — host (and granted-assistant) waiting-room
 * console (US1/US2/US3/US4/US6). A live FIFO queue with per-person admit/deny,
 * room lock/unlock, an assistant flag, and a host override of an assistant
 * decision. Admission truth is server-authoritative — every action is a typed
 * mutation through `@repo/api-client`; the socket push hook only invalidates
 * the cache. A polite ARIA live region announces new arrivals (FR-002/FR-019);
 * the assistant projection withholds the intake summary server-side (FR-024).
 */
export function LobbyHostConsolePage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const { meetingId } = useParams<'meetingId'>();
  const mid = meetingId ?? '';

  const orgId = org?.orgId ?? null;
  const queue = useLobbyQueue(orgId, mid === '' ? null : mid);
  useLobbySocket({ orgId, meetingId: mid === '' ? null : mid });

  const admit = useAdmitArrival(orgId, mid);
  const deny = useDenyArrival(orgId, mid);
  const flag = useFlagArrival(orgId, mid);
  const override = useOverrideArrival(orgId, mid);
  const lock = useLockRoom(orgId, mid);
  const unlock = useUnlockRoom(orgId, mid);
  const hostPresent = useMarkHostPresent(orgId, mid);

  if (org === null) return <MeetingsSignInGate />;

  const room = queue.data?.room;
  const items = queue.data?.items ?? [];
  const waiting = items.filter((a) => a.state === 'WAITING');
  const isAssistant = org.role === 'ASSISTANT';
  const canLock = roleHasPermission(org.role, 'lobby:lock');

  return (
    <main>
      <h1>{t('lobby.console.title')}</h1>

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

      {queue.isPending ? <p role="status">{t('common.loading')}</p> : null}
      <ApiErrorAlert error={queue.error} />
      <ApiErrorAlert error={admit.error} />
      <ApiErrorAlert error={deny.error} />
      <ApiErrorAlert error={override.error} />

      <ArrivalAnnouncer count={waiting.length} />

      <section aria-label={t('lobby.console.queueLabel')}>
        <h2>{t('lobby.console.queueHeading', { n: waiting.length })}</h2>
        {queue.isSuccess && waiting.length === 0 ? (
          <p>{t('lobby.console.empty')}</p>
        ) : (
          <ol>
            {waiting.map((arrival, index) => (
              <ArrivalRow
                key={arrival.id}
                arrival={arrival}
                position={index + 1}
                isAssistant={isAssistant}
                onAdmit={() => admit.mutate(arrival.id)}
                onDeny={(reason) =>
                  deny.mutate(
                    reason === '' ? { arrivalId: arrival.id } : { arrivalId: arrival.id, reason },
                  )
                }
                onFlag={(note) => flag.mutate({ arrivalId: arrival.id, note })}
                actionPending={admit.isPending || deny.isPending}
              />
            ))}
          </ol>
        )}
      </section>

      <DecidedSection
        items={items.filter((a) => a.state !== 'WAITING')}
        isAssistant={isAssistant}
        onOverride={(arrivalId, outcome) =>
          override.mutate({ arrivalId, outcome })
        }
        overridePending={override.isPending}
      />
    </main>
  );
}

/** Lock/unlock + host-present controls (US2). Lock disabled until host present. */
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
    <section aria-label={t('lobby.room.label')}>
      {room.locked ? (
        <p role="alert">{t('lobby.room.lockedBanner')}</p>
      ) : null}
      {!room.hostPresent ? (
        <button type="button" onClick={onHostPresent} disabled={hostPresentPending}>
          {t('lobby.room.markPresent')}
        </button>
      ) : null}
      {canLock ? (
        room.locked ? (
          <button type="button" onClick={onUnlock} disabled={lockPending}>
            {t('lobby.room.unlock')}
          </button>
        ) : (
          <button
            type="button"
            onClick={onLock}
            disabled={lockPending || !room.hostPresent}
          >
            {t('lobby.room.lock')}
          </button>
        )
      ) : null}
      {apiErrorCode(lockError) === 'INVALID_LOBBY_STATE' ? (
        <p role="alert">{t('lobby.room.lockBeforeHost')}</p>
      ) : (
        <ApiErrorAlert error={lockError} />
      )}
    </section>
  );
}

/** A polite live region announcing the current waiting count (FR-002). */
function ArrivalAnnouncer({ count }: { count: number }) {
  const { t } = useTranslation();
  const prev = useRef(count);
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (count > prev.current) {
      setMessage(t('lobby.console.newArrival', { n: count }));
    }
    prev.current = count;
  }, [count, t]);
  return (
    <p role="status" aria-live="polite" className="sr-only">
      {message}
    </p>
  );
}

/** A single waiting arrival row with admit/deny + optional assistant flag. */
function ArrivalRow({
  arrival,
  position,
  isAssistant,
  onAdmit,
  onDeny,
  onFlag,
  actionPending,
}: {
  arrival: ArrivalViewDto;
  position: number;
  isAssistant: boolean;
  onAdmit: () => void;
  onDeny: (reason: string) => void;
  onFlag: (note: string) => void;
  actionPending: boolean;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const waitMinutes = Math.floor(arrival.waitingMs / 60000);
  return (
    <li aria-label={arrival.claimedDisplayName}>
      <span>{t('lobby.console.position', { n: position })}</span>{' '}
      <strong>{arrival.claimedDisplayName}</strong>{' '}
      <InviteBadge inviteStatus={arrival.inviteStatus} />{' '}
      <span>{t('lobby.console.waited', { minutes: waitMinutes })}</span>
      {arrival.reasonForVisit !== null && arrival.reasonForVisit !== '' ? (
        <p>{t('lobby.console.reason', { reason: arrival.reasonForVisit })}</p>
      ) : null}
      {/* Host-only intake summary; the assistant projection omits it server-side. */}
      {arrival.intakeSummary != null ? (
        <p>{t('lobby.console.intake', { text: arrival.intakeSummary.text })}</p>
      ) : null}
      {arrival.intakeSummaryRedacted === true ? (
        <p>{t('lobby.console.intakeRedacted')}</p>
      ) : null}
      {arrival.flags.length > 0 ? (
        <ul aria-label={t('lobby.console.flagsLabel')}>
          {arrival.flags.map((f) => (
            <li key={f.id}>{f.note}</li>
          ))}
        </ul>
      ) : null}
      <div>
        <button type="button" onClick={onAdmit} disabled={actionPending}>
          {t('lobby.console.admit')}
        </button>
        <label htmlFor={`deny-reason-${arrival.id}`}>
          {t('lobby.console.denyReason')}
        </label>
        <input
          id={`deny-reason-${arrival.id}`}
          type="text"
          value={reason}
          autoComplete="off"
          onChange={(e) => setReason(e.target.value)}
        />
        <button type="button" onClick={() => onDeny(reason)} disabled={actionPending}>
          {t('lobby.console.deny')}
        </button>
      </div>
      {isAssistant ? (
        <div>
          <label htmlFor={`flag-note-${arrival.id}`}>
            {t('lobby.console.flagLabel')}
          </label>
          <input
            id={`flag-note-${arrival.id}`}
            type="text"
            value={note}
            autoComplete="off"
            onChange={(e) => setNote(e.target.value)}
          />
          <button
            type="button"
            onClick={() => {
              if (note !== '') onFlag(note);
              setNote('');
            }}
          >
            {t('lobby.console.flag')}
          </button>
        </div>
      ) : null}
    </li>
  );
}

/** Recently-decided rows: shows auto vs manual + a host override affordance. */
function DecidedSection({
  items,
  isAssistant,
  onOverride,
  overridePending,
}: {
  items: ArrivalViewDto[];
  isAssistant: boolean;
  onOverride: (arrivalId: string, outcome: 'ADMIT' | 'DENY') => void;
  overridePending: boolean;
}) {
  const { t } = useTranslation();
  if (items.length === 0) return null;
  return (
    <section aria-label={t('lobby.console.decidedLabel')}>
      <h2>{t('lobby.console.decidedHeading')}</h2>
      <ul>
        {items.map((arrival) => (
          <li key={arrival.id} aria-label={arrival.claimedDisplayName}>
            <strong>{arrival.claimedDisplayName}</strong>{' '}
            <span>{t(`lobby.state.${arrival.state}`)}</span>{' '}
            <DecisionLabel arrival={arrival} />
            {/* Host may override an assistant decision (host wins, SC-008). */}
            {!isAssistant &&
            arrival.decision?.kind === 'MANUAL_ASSISTANT' ? (
              <span>
                <button
                  type="button"
                  onClick={() => onOverride(arrival.id, 'ADMIT')}
                  disabled={overridePending}
                >
                  {t('lobby.console.overrideAdmit')}
                </button>
                <button
                  type="button"
                  onClick={() => onOverride(arrival.id, 'DENY')}
                  disabled={overridePending}
                >
                  {t('lobby.console.overrideDeny')}
                </button>
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Labels an admitted/denied row as auto-admitted, re-admitted, or manual. */
function DecisionLabel({ arrival }: { arrival: ArrivalViewDto }) {
  const { t } = useTranslation();
  const kind = arrival.decision?.kind;
  if (kind === 'AUTO_RULE') return <em>{t('lobby.console.autoAdmitted')}</em>;
  if (kind === 'READMISSION') return <em>{t('lobby.console.readmitted')}</em>;
  if (kind === 'MANUAL_ASSISTANT')
    return <em>{t('lobby.console.byAssistant')}</em>;
  if (kind === 'MANUAL_HOST') return <em>{t('lobby.console.byHost')}</em>;
  return null;
}

/** Invite-status badge so the host can scrutinize unknown link-holders (US6). */
function InviteBadge({ inviteStatus }: { inviteStatus: 'INVITED' | 'UNKNOWN' }) {
  const { t } = useTranslation();
  return (
    <span data-invite-status={inviteStatus}>
      {inviteStatus === 'INVITED'
        ? t('lobby.invite.invited')
        : t('lobby.invite.unknown')}
    </span>
  );
}
