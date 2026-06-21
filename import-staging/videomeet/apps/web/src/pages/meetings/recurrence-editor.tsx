import { useTranslation } from 'react-i18next';
import type {
  FieldErrors,
  UseFormRegister,
  UseFormWatch,
} from 'react-hook-form';
import type { CreateMeetingFormValues } from './create';
import { FieldError } from '../../components/api-error-alert';

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;

/**
 * T043 — recurrence editor (US1). FREQ / interval / weekdays / end-by-count-
 * or-date, driven by RHF. The first-occurrence wall-clock picker lives on the
 * create form; this component edits only the rule. Server expands the rule
 * against the stored IANA timezone (DST-correct), never the client.
 */
export function RecurrenceEditor({
  register,
  watch,
  errors,
}: {
  register: UseFormRegister<CreateMeetingFormValues>;
  watch: UseFormWatch<CreateMeetingFormValues>;
  errors: FieldErrors<CreateMeetingFormValues>;
}) {
  const { t } = useTranslation();
  const freq = watch('recurrence.freq');
  const endMode = watch('recurrence.endMode');

  return (
    <fieldset>
      <legend>{t('meetings.recurrence.legend')}</legend>

      <div>
        <label htmlFor="rec-freq">{t('meetings.recurrence.freqLabel')}</label>
        <select id="rec-freq" {...register('recurrence.freq')}>
          <option value="DAILY">{t('meetings.recurrence.freq.DAILY')}</option>
          <option value="WEEKLY">{t('meetings.recurrence.freq.WEEKLY')}</option>
          <option value="MONTHLY">
            {t('meetings.recurrence.freq.MONTHLY')}
          </option>
        </select>
      </div>

      <div>
        <label htmlFor="rec-interval">
          {t('meetings.recurrence.intervalLabel')}
        </label>
        <input
          id="rec-interval"
          type="number"
          min={1}
          {...register('recurrence.interval', { valueAsNumber: true })}
        />
        <span>{t('meetings.recurrence.intervalUnit')}</span>
      </div>

      {freq === 'WEEKLY' ? (
        <fieldset>
          <legend>{t('meetings.recurrence.weekdaysLabel')}</legend>
          {WEEKDAYS.map((day) => (
            <label key={day} htmlFor={`rec-weekday-${day}`}>
              <input
                id={`rec-weekday-${day}`}
                type="checkbox"
                value={day}
                {...register('recurrence.byWeekday')}
              />
              {t(`meetings.recurrence.weekday.${day}`)}
            </label>
          ))}
        </fieldset>
      ) : null}

      <fieldset>
        <legend>{t('meetings.recurrence.endLabel')}</legend>
        <label htmlFor="rec-end-count">
          <input
            id="rec-end-count"
            type="radio"
            value="count"
            {...register('recurrence.endMode')}
          />
          {t('meetings.recurrence.endMode.count')}
        </label>
        <label htmlFor="rec-end-until">
          <input
            id="rec-end-until"
            type="radio"
            value="until"
            {...register('recurrence.endMode')}
          />
          {t('meetings.recurrence.endMode.until')}
        </label>

        {endMode === 'until' ? (
          <div>
            <label htmlFor="rec-until">
              {t('meetings.recurrence.endUntil')}
            </label>
            <input
              id="rec-until"
              type="date"
              {...register('recurrence.until')}
            />
          </div>
        ) : (
          <div>
            <label htmlFor="rec-count">
              {t('meetings.recurrence.endCount')}
            </label>
            <input
              id="rec-count"
              type="number"
              min={1}
              aria-invalid={errors.recurrence?.count !== undefined}
              aria-describedby="rec-count-error"
              {...register('recurrence.count', { valueAsNumber: true })}
            />
            <FieldError
              id="rec-count-error"
              message={errors.recurrence?.count?.message}
            />
          </div>
        )}
      </fieldset>
    </fieldset>
  );
}
