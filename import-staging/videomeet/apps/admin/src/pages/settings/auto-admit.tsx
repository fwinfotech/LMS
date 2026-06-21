import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import { roleHasPermission, z } from '@repo/shared';
import {
  useActiveMembers,
  useAdminMeetingList,
} from '../../hooks/use-meetings';
import {
  useAutoAdmitRules,
  useCreateAutoAdmitRule,
  useDeleteAutoAdmitRule,
  useGrantPreScreening,
  usePreScreeningGrants,
  useRevokePreScreening,
  type AutoAdmitRuleDto,
} from '../../hooks/use-lobby-policy';
import { formatDateTime } from '../../lib/app-config';
import { ApiErrorAlert, FieldError } from '../../components/api-error-alert';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';

const ROLES = [
  'OWNER',
  'ADMIN',
  'HOST',
  'ASSISTANT',
  'PARTICIPANT',
  'AUDITOR',
] as const;

// At least one match condition must be set; the server enforces this too
// (400 VALIDATION_FAILED) but the client surfaces it before the round-trip.
const ruleSchema = z
  .object({
    matchRole: z.string(),
    matchInviteStatus: z.string(),
    outcome: z.enum(['ADMIT', 'HOLD']),
  })
  .refine((v) => v.matchRole !== '' || v.matchInviteStatus !== '', {
    message: 'at_least_one_match',
    path: ['matchRole'],
  });

type RuleFormValues = z.infer<typeof ruleSchema>;

const grantSchema = z.object({
  meetingId: z.string().min(1, { message: 'required' }),
  assistantAccountId: z.string().min(1, { message: 'required' }),
});

type GrantFormValues = z.infer<typeof grantSchema>;

/**
 * T065/T088 — lobby admission policy administration (US3/US4, R14). Two
 * sections: org-wide auto-admit rules (role / invite-status match → ADMIT|HOLD,
 * with the documented precedence note "lock > HOLD > ADMIT > default-hold"), and
 * meeting-scoped pre-screening grants (let a specific assistant act on a
 * meeting's queue). Mutations require `lobby:policy:manage`; gating here is
 * UI-only — authorization is enforced server-side. Typed 400/403/409 states.
 */
export function AutoAdmitPage() {
  const { t } = useTranslation();
  const org = useOrgContext();

  const rules = useAutoAdmitRules(org?.orgId ?? null);
  const createRule = useCreateAutoAdmitRule(org?.orgId ?? null);
  const deleteRule = useDeleteAutoAdmitRule(org?.orgId ?? null);

  const ruleForm = useForm<RuleFormValues>({
    resolver: zodResolver(ruleSchema),
    defaultValues: { matchRole: '', matchInviteStatus: '', outcome: 'ADMIT' },
  });

  if (org === null) return <SignInGate />;

  const canManage = roleHasPermission(org.role, 'lobby:policy:manage');
  const ruleItems = rules.data?.items ?? [];

  return (
    <main>
      <AdminNav />
      <h1>{t('autoAdmit.title')}</h1>
      <p>{t('autoAdmit.precedenceNote')}</p>

      <section aria-label={t('autoAdmit.createTitle')}>
        <h2>{t('autoAdmit.createTitle')}</h2>
        {canManage ? (
          <>
            {createRule.isSuccess ? (
              <p role="status">{t('autoAdmit.created')}</p>
            ) : null}
            <form
              noValidate
              onSubmit={ruleForm.handleSubmit((values) => {
                const body: {
                  matchRole?: (typeof ROLES)[number];
                  matchInviteStatus?: 'INVITED' | 'UNKNOWN';
                  outcome: 'ADMIT' | 'HOLD';
                  enabled: boolean;
                } = { outcome: values.outcome, enabled: true };
                if (values.matchRole !== '')
                  body.matchRole = values.matchRole as (typeof ROLES)[number];
                if (values.matchInviteStatus !== '')
                  body.matchInviteStatus = values.matchInviteStatus as
                    | 'INVITED'
                    | 'UNKNOWN';
                createRule.mutate(body, { onSuccess: () => ruleForm.reset() });
              })}
            >
              <div>
                <label htmlFor="rule-role">{t('autoAdmit.matchRole')}</label>
                <select
                  id="rule-role"
                  aria-invalid={ruleForm.formState.errors.matchRole !== undefined}
                  aria-describedby="rule-role-error"
                  {...ruleForm.register('matchRole')}
                >
                  <option value="">{t('autoAdmit.anyRole')}</option>
                  {ROLES.map((role) => (
                    <option key={role} value={role}>
                      {t(`roles.${role}`)}
                    </option>
                  ))}
                </select>
                <FieldError
                  id="rule-role-error"
                  message={ruleForm.formState.errors.matchRole?.message}
                />
              </div>
              <div>
                <label htmlFor="rule-invite">
                  {t('autoAdmit.matchInvite')}
                </label>
                <select
                  id="rule-invite"
                  {...ruleForm.register('matchInviteStatus')}
                >
                  <option value="">{t('autoAdmit.anyInvite')}</option>
                  <option value="INVITED">{t('lobby.invite.invited')}</option>
                  <option value="UNKNOWN">{t('lobby.invite.unknown')}</option>
                </select>
              </div>
              <div>
                <label htmlFor="rule-outcome">{t('autoAdmit.outcome')}</label>
                <select id="rule-outcome" {...ruleForm.register('outcome')}>
                  <option value="ADMIT">{t('autoAdmit.admit')}</option>
                  <option value="HOLD">{t('autoAdmit.hold')}</option>
                </select>
              </div>
              <ApiErrorAlert error={createRule.error} />
              <button type="submit" disabled={createRule.isPending}>
                {t('autoAdmit.create')}
              </button>
            </form>
          </>
        ) : null}
      </section>

      <section aria-label={t('autoAdmit.listTitle')}>
        <h2>{t('autoAdmit.listTitle')}</h2>
        {rules.isPending ? <p>{t('common.loading')}</p> : null}
        <ApiErrorAlert error={rules.error} />
        <ApiErrorAlert error={deleteRule.error} />
        {rules.isSuccess && ruleItems.length === 0 ? (
          <p>{t('autoAdmit.empty')}</p>
        ) : null}
        {ruleItems.length > 0 ? (
          <ul>
            {ruleItems.map((rule) => (
              <RuleRow
                key={rule.id}
                rule={rule}
                canManage={canManage}
                onDelete={() => deleteRule.mutate(rule.id)}
                deletePending={deleteRule.isPending}
              />
            ))}
          </ul>
        ) : null}
      </section>

      <PreScreeningSection canManage={canManage} orgId={org.orgId} />
    </main>
  );
}

/** A single auto-admit rule with its match summary + delete. */
function RuleRow({
  rule,
  canManage,
  onDelete,
  deletePending,
}: {
  rule: AutoAdmitRuleDto;
  canManage: boolean;
  onDelete: () => void;
  deletePending: boolean;
}) {
  const { t } = useTranslation();
  const role =
    rule.matchRole !== null ? t(`roles.${rule.matchRole}`) : t('autoAdmit.anyRole');
  const invite =
    rule.matchInviteStatus !== null
      ? t(`lobby.invite.${rule.matchInviteStatus === 'INVITED' ? 'invited' : 'unknown'}`)
      : t('autoAdmit.anyInvite');
  const outcome =
    rule.outcome === 'ADMIT' ? t('autoAdmit.admit') : t('autoAdmit.hold');
  return (
    <li>
      <span>
        {t('autoAdmit.ruleSummary', { role, invite, outcome })}
      </span>{' '}
      {canManage ? (
        <button type="button" onClick={onDelete} disabled={deletePending}>
          {t('autoAdmit.delete')}
        </button>
      ) : null}
    </li>
  );
}

/** Meeting-scoped pre-screening grant management (US4). */
function PreScreeningSection({
  canManage,
  orgId,
}: {
  canManage: boolean;
  orgId: string;
}) {
  const { t, i18n } = useTranslation();
  const [meetingId, setMeetingId] = useState('');
  const meetings = useAdminMeetingList(orgId, '');
  const members = useActiveMembers(orgId);
  const grants = usePreScreeningGrants(orgId, meetingId);
  const grant = useGrantPreScreening(orgId, meetingId);
  const revoke = useRevokePreScreening(orgId, meetingId);

  const grantForm = useForm<GrantFormValues>({
    resolver: zodResolver(grantSchema),
    values: { meetingId, assistantAccountId: '' },
  });

  const meetingItems =
    meetings.data?.pages.flatMap((page) => page.items) ?? [];
  const memberItems = members.data?.pages.flatMap((page) => page.items) ?? [];
  const assistants = memberItems.filter((m) => m.role === 'ASSISTANT');
  const nameOf = (accountId: string): string =>
    memberItems.find((m) => m.accountId === accountId)?.displayName ??
    accountId;
  const grantItems = grants.data?.items ?? [];

  return (
    <section aria-label={t('prescreen.title')}>
      <h2>{t('prescreen.title')}</h2>
      <p>{t('prescreen.intro')}</p>

      <div>
        <label htmlFor="prescreen-meeting">{t('prescreen.meeting')}</label>
        <select
          id="prescreen-meeting"
          value={meetingId}
          onChange={(e) => {
            setMeetingId(e.target.value);
            grantForm.reset({
              meetingId: e.target.value,
              assistantAccountId: '',
            });
          }}
        >
          <option value="">{t('prescreen.chooseMeeting')}</option>
          {meetingItems.map((m) => (
            <option key={m.id} value={m.id}>
              {m.title}
            </option>
          ))}
        </select>
      </div>

      {meetingId !== '' ? (
        <>
          {canManage ? (
            <form
              noValidate
              onSubmit={grantForm.handleSubmit((values) => {
                grant.mutate(values.assistantAccountId, {
                  onSuccess: () =>
                    grantForm.reset({ meetingId, assistantAccountId: '' }),
                });
              })}
            >
              <div>
                <label htmlFor="prescreen-assistant">
                  {t('prescreen.assistant')}
                </label>
                <select
                  id="prescreen-assistant"
                  aria-invalid={
                    grantForm.formState.errors.assistantAccountId !== undefined
                  }
                  aria-describedby="prescreen-assistant-error"
                  {...grantForm.register('assistantAccountId')}
                >
                  <option value="">{t('prescreen.chooseAssistant')}</option>
                  {assistants.map((m) => (
                    <option key={m.accountId} value={m.accountId}>
                      {m.displayName}
                    </option>
                  ))}
                </select>
                <FieldError
                  id="prescreen-assistant-error"
                  message={
                    grantForm.formState.errors.assistantAccountId?.message
                  }
                />
              </div>
              {grant.isSuccess ? (
                <p role="status">{t('prescreen.granted')}</p>
              ) : null}
              <ApiErrorAlert error={grant.error} />
              <button type="submit" disabled={grant.isPending}>
                {t('prescreen.grant')}
              </button>
            </form>
          ) : null}

          {grants.isPending ? <p>{t('common.loading')}</p> : null}
          <ApiErrorAlert error={grants.error} />
          <ApiErrorAlert error={revoke.error} />
          {revoke.isSuccess ? (
            <p role="status">{t('prescreen.revoked')}</p>
          ) : null}
          {grants.isSuccess && grantItems.length === 0 ? (
            <p>{t('prescreen.empty')}</p>
          ) : null}
          {grantItems.length > 0 ? (
            <ul>
              {grantItems.map((g) => (
                <li key={g.id}>
                  <span>{nameOf(g.assistantAccountId)}</span>{' '}
                  <span>{formatDateTime(g.createdAt, i18n.language)}</span>{' '}
                  {canManage && g.revokedAt === null ? (
                    <button
                      type="button"
                      onClick={() => revoke.mutate(g.id)}
                      disabled={revoke.isPending}
                    >
                      {t('prescreen.revoke')}
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
