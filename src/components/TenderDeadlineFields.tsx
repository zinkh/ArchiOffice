import { useTranslation } from 'react-i18next';
import { deadlineParts } from '../lib/tenderDeadline';

export function TenderDeadlineFields({ value, onChange, requireTime = false }: {
  value: string;
  onChange: (value: string) => void;
  requireTime?: boolean;
}) {
  const { t } = useTranslation();
  const { date, time } = deadlineParts(value);
  const fields = { className: 'min-w-0 w-full px-2 py-1.5 rounded-lg text-sm', style: {
    background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)',
  } };
  return (
    <div className="flex flex-wrap gap-2">
      <input {...fields} className={fields.className + ' flex-[2_1_9rem]'} type="date" required
        aria-label={t('tender_detail_stat_date_limite')} value={date}
        onChange={e => onChange(e.target.value && time ? e.target.value + 'T' + time : e.target.value)} />
      <input {...fields} className={fields.className + ' flex-[1_1_6rem]'} type="time" required={requireTime}
        aria-label={t('tender_deadline_time')} value={time} disabled={!date}
        onChange={e => onChange(e.target.value ? date + 'T' + e.target.value : date)} />
    </div>
  );
}
