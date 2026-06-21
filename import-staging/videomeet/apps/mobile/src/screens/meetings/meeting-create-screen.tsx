import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation } from '@react-navigation/native';
import { z } from '@repo/shared';
import { useOrgContext } from '../../context/auth-context';
import {
  useCreateMeeting,
  type CreateMeetingRequestDto,
  type CreateMeetingResponseDto,
} from '../../hooks/use-meetings';
import { useSelectableTemplates } from '../../hooks/use-templates';
import { ApiErrorText, FieldErrorText } from '../../components/api-error-text';
import { defaultTimezone, wallClockToUtcIso } from '../../lib/app-config';
import {
  meetingTypeLabel,
  requiredStepLabel,
  verticalLabel,
  verticalJoinLabel,
} from '../../lib/labels';
import type { MeetingsStackParamList } from '../../navigation/types';

/**
 * Feature 002 — create-meeting form (instant / scheduled / recurring) via
 * RHF + Zod, timezone-aware. One discriminated form covers all three types with
 * a default viewer timezone, a wall-clock start, and a minimal recurrence
 * (freq / interval / count). Scheduling truth is server-authoritative — the
 * form only sends the typed request and renders the returned shareable links.
 * Mirrors apps/web's MeetingCreatePage (batch-A subset). WCAG: labelled
 * controls, announced errors.
 */
const createSchema = z
  .object({
    type: z.enum(['INSTANT', 'SCHEDULED', 'RECURRING']),
    title: z.string().min(1, { message: 'required' }),
    templateId: z.string().optional(),
    durationMinutes: z
      .number({ message: 'invalid' })
      .int()
      .positive({ message: 'duration_positive' }),
    timezone: z.string().min(1, { message: 'required' }),
    startsAt: z.string().optional(),
    firstStartLocal: z.string().optional(),
    freq: z.enum(['DAILY', 'WEEKLY', 'MONTHLY']),
    interval: z.number().int().positive(),
    count: z.number().int().positive(),
  })
  .refine(
    (value) =>
      value.type !== 'SCHEDULED' ||
      (value.startsAt !== undefined && value.startsAt !== ''),
    { path: ['startsAt'], message: 'required' },
  )
  .refine(
    (value) =>
      value.type !== 'RECURRING' ||
      (value.firstStartLocal !== undefined && value.firstStartLocal !== ''),
    { path: ['firstStartLocal'], message: 'required' },
  );

type CreateMeetingFormValues = z.infer<typeof createSchema>;

const MEETING_TYPES = ['INSTANT', 'SCHEDULED', 'RECURRING'] as const;
const FREQS = ['DAILY', 'WEEKLY', 'MONTHLY'] as const;

type Nav = NativeStackNavigationProp<MeetingsStackParamList, 'MeetingCreate'>;

export function MeetingCreateScreen() {
  const { t } = useTranslation();
  const navigation = useNavigation<Nav>();
  const org = useOrgContext();
  const create = useCreateMeeting(org?.orgId ?? null);
  const templates = useSelectableTemplates(org?.orgId ?? null);

  const {
    control,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm<CreateMeetingFormValues>({
    resolver: zodResolver(createSchema),
    defaultValues: {
      type: 'SCHEDULED',
      title: '',
      templateId: '',
      durationMinutes: 30,
      timezone: defaultTimezone(),
      startsAt: '',
      firstStartLocal: '',
      freq: 'WEEKLY',
      interval: 1,
      count: 8,
    },
  });

  const type = watch('type');

  function toBody(values: CreateMeetingFormValues): CreateMeetingRequestDto {
    const base: CreateMeetingRequestDto = {
      type: values.type,
      title: values.title,
      durationMinutes: values.durationMinutes,
      timezone: values.timezone,
    };
    if (values.templateId !== undefined && values.templateId !== '') {
      base.templateId = values.templateId;
    }
    if (values.type === 'SCHEDULED' && values.startsAt) {
      const iso = wallClockToUtcIso(values.startsAt, values.timezone);
      if (iso !== null) base.startsAt = iso;
    }
    if (values.type === 'RECURRING') {
      if (values.firstStartLocal) base.firstStartLocal = values.firstStartLocal;
      base.recurrence = {
        freq: values.freq,
        interval: values.interval,
        count: values.count,
      };
    }
    return base;
  }

  const onSubmit = handleSubmit((values) => create.mutate(toBody(values)));

  if (create.data !== undefined) {
    return (
      <CreatedPanel
        result={create.data}
        onView={(meetingId) =>
          navigation.navigate('MeetingDetail', { meetingId })
        }
      />
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('meetings.create.title')}
      </Text>

      <Text style={styles.label}>{t('meetings.create.typeLabel')}</Text>
      <Controller
        control={control}
        name="type"
        render={({ field: { onChange, value } }) => (
          <View style={styles.chips}>
            {MEETING_TYPES.map((option) => {
              const selected = value === option;
              return (
                <Pressable
                  key={option}
                  style={[styles.chip, selected ? styles.chipSelected : null]}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => onChange(option)}
                >
                  <Text
                    style={selected ? styles.chipTextSelected : styles.chipText}
                  >
                    {meetingTypeLabel(t, option)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
      />

      <Text style={styles.label}>{t('meetings.create.titleLabel')}</Text>
      <Controller
        control={control}
        name="title"
        render={({ field: { onChange, onBlur, value } }) => (
          <TextInput
            style={styles.input}
            accessibilityLabel={t('meetings.create.titleLabel')}
            value={value}
            onBlur={onBlur}
            onChangeText={onChange}
          />
        )}
      />
      <FieldErrorText message={errors.title?.message} />

      <Text style={styles.label}>{t('meetings.create.templateLabel')}</Text>
      <Text style={styles.hint}>{t('templates.picker.hint')}</Text>
      {templates.isPending ? (
        <Text accessibilityRole="text">{t('templates.picker.loading')}</Text>
      ) : null}
      <ApiErrorText error={templates.error} />
      {templates.isSuccess && (templates.data?.length ?? 0) === 0 ? (
        <Text accessibilityRole="text">{t('templates.picker.empty')}</Text>
      ) : null}
      {templates.data !== undefined && templates.data.length > 0 ? (
        <Controller
          control={control}
          name="templateId"
          render={({ field: { onChange, value } }) => {
            const selected = templates.data.find((tpl) => tpl.id === value);
            return (
              <>
                <View style={styles.chips}>
                  <Pressable
                    style={[
                      styles.chip,
                      value === '' || value === undefined
                        ? styles.chipSelected
                        : null,
                    ]}
                    accessibilityRole="button"
                    accessibilityState={{
                      selected: value === '' || value === undefined,
                    }}
                    onPress={() => onChange('')}
                  >
                    <Text
                      style={
                        value === '' || value === undefined
                          ? styles.chipTextSelected
                          : styles.chipText
                      }
                    >
                      {t('templates.picker.none')}
                    </Text>
                  </Pressable>
                  {templates.data.map((tpl) => {
                    const isSelected = value === tpl.id;
                    return (
                      <Pressable
                        key={tpl.id}
                        style={[
                          styles.chip,
                          isSelected ? styles.chipSelected : null,
                        ]}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isSelected }}
                        onPress={() => onChange(tpl.id)}
                      >
                        <Text
                          style={
                            isSelected ? styles.chipTextSelected : styles.chipText
                          }
                        >
                          {`${verticalLabel(t, tpl.vertical)} — ${tpl.name}`}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                {selected !== undefined ? (
                  <View style={styles.stepsBox}>
                    <Text style={styles.stepsLabel}>
                      {t('templates.picker.requiredStepsLabel')}
                    </Text>
                    {selected.requiredSteps.length === 0 ? (
                      <Text style={styles.stepsValue}>
                        {t('templates.picker.requiredStepsNone')}
                      </Text>
                    ) : (
                      <Text style={styles.stepsValue}>
                        {selected.requiredSteps
                          .map((step) => requiredStepLabel(t, step))
                          .join(' · ')}
                      </Text>
                    )}
                    <Text style={styles.stepsLabel}>
                      {t('templates.picker.joinCtaPreviewLabel')}
                    </Text>
                    <Text style={styles.stepsValue}>
                      {verticalJoinLabel(t, selected.vertical)}
                    </Text>
                  </View>
                ) : null}
              </>
            );
          }}
        />
      ) : null}

      <Text style={styles.label}>{t('meetings.create.durationLabel')}</Text>
      <Controller
        control={control}
        name="durationMinutes"
        render={({ field: { onChange, onBlur, value } }) => (
          <TextInput
            style={styles.input}
            accessibilityLabel={t('meetings.create.durationLabel')}
            keyboardType="number-pad"
            value={String(value)}
            onBlur={onBlur}
            onChangeText={(text) => onChange(Number(text.replace(/[^0-9]/g, '')))}
          />
        )}
      />
      <FieldErrorText message={errors.durationMinutes?.message} />

      <Text style={styles.label}>{t('meetings.create.timezoneLabel')}</Text>
      <Controller
        control={control}
        name="timezone"
        render={({ field: { onChange, onBlur, value } }) => (
          <TextInput
            style={styles.input}
            accessibilityLabel={t('meetings.create.timezoneLabel')}
            autoCapitalize="none"
            autoCorrect={false}
            value={value}
            onBlur={onBlur}
            onChangeText={onChange}
          />
        )}
      />
      <FieldErrorText message={errors.timezone?.message} />

      {type === 'SCHEDULED' ? (
        <>
          <Text style={styles.label}>{t('meetings.create.startLabel')}</Text>
          <Controller
            control={control}
            name="startsAt"
            render={({ field: { onChange, onBlur, value } }) => (
              <TextInput
                style={styles.input}
                accessibilityLabel={t('meetings.create.startLabel')}
                placeholder="2026-06-20T16:00"
                autoCapitalize="none"
                autoCorrect={false}
                value={value ?? ''}
                onBlur={onBlur}
                onChangeText={onChange}
              />
            )}
          />
          <FieldErrorText message={errors.startsAt?.message} />
        </>
      ) : null}

      {type === 'RECURRING' ? (
        <>
          <Text style={styles.label}>{t('meetings.create.firstStartLabel')}</Text>
          <Controller
            control={control}
            name="firstStartLocal"
            render={({ field: { onChange, onBlur, value } }) => (
              <TextInput
                style={styles.input}
                accessibilityLabel={t('meetings.create.firstStartLabel')}
                placeholder="2026-06-20T16:00"
                autoCapitalize="none"
                autoCorrect={false}
                value={value ?? ''}
                onBlur={onBlur}
                onChangeText={onChange}
              />
            )}
          />
          <FieldErrorText message={errors.firstStartLocal?.message} />

          <Text style={styles.label}>{t('meetings.create.freqLabel')}</Text>
          <Controller
            control={control}
            name="freq"
            render={({ field: { onChange, value } }) => (
              <View style={styles.chips}>
                {FREQS.map((option) => {
                  const selected = value === option;
                  return (
                    <Pressable
                      key={option}
                      style={[
                        styles.chip,
                        selected ? styles.chipSelected : null,
                      ]}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => onChange(option)}
                    >
                      <Text
                        style={
                          selected ? styles.chipTextSelected : styles.chipText
                        }
                      >
                        {freqLabel(t, option)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
          />

          <Text style={styles.label}>{t('meetings.create.countLabel')}</Text>
          <Controller
            control={control}
            name="count"
            render={({ field: { onChange, onBlur, value } }) => (
              <TextInput
                style={styles.input}
                accessibilityLabel={t('meetings.create.countLabel')}
                keyboardType="number-pad"
                value={String(value)}
                onBlur={onBlur}
                onChangeText={(text) =>
                  onChange(Number(text.replace(/[^0-9]/g, '')))
                }
              />
            )}
          />
        </>
      ) : null}

      <ApiErrorText error={create.error} />

      <Pressable
        style={styles.button}
        accessibilityRole="button"
        accessibilityState={{ disabled: create.isPending }}
        disabled={create.isPending}
        onPress={onSubmit}
      >
        <Text style={styles.buttonText}>
          {type === 'INSTANT'
            ? t('meetings.create.submitInstant')
            : t('meetings.create.submit')}
        </Text>
      </Pressable>
    </ScrollView>
  );
}

/** Localized recurrence-frequency label (kept local to the form). */
function freqLabel(t: TFunction, freq: (typeof FREQS)[number]): string {
  switch (freq) {
    case 'DAILY':
      return t('meetings.freq.DAILY');
    case 'WEEKLY':
      return t('meetings.freq.WEEKLY');
    case 'MONTHLY':
      return t('meetings.freq.MONTHLY');
  }
}

function CreatedPanel({
  result,
  onView,
}: {
  result: CreateMeetingResponseDto;
  onView: (meetingId: string) => void;
}) {
  const { t } = useTranslation();
  const host = result.joinLinks.find((link) => link.role === 'HOST');
  const participant = result.joinLinks.find(
    (link) => link.role === 'PARTICIPANT',
  );
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.status} accessibilityRole="text">
        {t('meetings.create.created')}
      </Text>
      <Text style={styles.title} accessibilityRole="header">
        {t('meetings.create.linksTitle')}
      </Text>
      <Text style={styles.intro}>{t('meetings.create.linksIntro')}</Text>

      {host?.url != null ? (
        <>
          <Text style={styles.label}>{t('meetings.create.hostLink')}</Text>
          <Text selectable style={styles.linkValue}>
            {host.url}
          </Text>
        </>
      ) : null}
      {participant?.url != null ? (
        <>
          <Text style={styles.label}>
            {t('meetings.create.participantLink')}
          </Text>
          <Text selectable style={styles.linkValue}>
            {participant.url}
          </Text>
        </>
      ) : null}

      <Pressable
        style={styles.button}
        accessibilityRole="button"
        onPress={() => onView(result.meeting.id)}
      >
        <Text style={styles.buttonText}>{t('meetings.create.viewMeeting')}</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 24,
    gap: 4,
  },
  title: {
    fontSize: 22,
    fontWeight: '600',
  },
  intro: {
    fontSize: 14,
    color: '#444',
    marginVertical: 6,
  },
  hint: {
    fontSize: 13,
    color: '#444',
    marginTop: 2,
    marginBottom: 4,
  },
  stepsBox: {
    marginTop: 8,
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 10,
    gap: 2,
  },
  stepsLabel: {
    fontSize: 13,
    fontWeight: '500',
    color: '#444',
  },
  stepsValue: {
    fontSize: 14,
  },
  label: {
    fontSize: 13,
    fontWeight: '500',
    marginTop: 10,
    color: '#444',
  },
  value: {
    fontSize: 16,
  },
  linkValue: {
    fontSize: 14,
    color: '#1f6feb',
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
    fontSize: 16,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  chip: {
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 16,
    paddingVertical: 6,
    paddingHorizontal: 14,
  },
  chipSelected: {
    backgroundColor: '#1f6feb',
  },
  chipText: {
    color: '#1f6feb',
    fontSize: 14,
  },
  chipTextSelected: {
    color: '#ffffff',
    fontSize: 14,
  },
  status: {
    fontSize: 15,
    marginBottom: 8,
  },
  button: {
    marginTop: 20,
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
