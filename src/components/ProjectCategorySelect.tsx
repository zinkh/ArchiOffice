import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { awardCategories, awardCategory } from '../../shared/awardCategories';
import { apiFetch } from '../lib/api';

type Props = {
  value?: string | null;
  onChange: (value: string) => void;
  endpoint?: string;
  title?: string | null;
};

export function ProjectCategorySelect({ value, onChange, endpoint, title }: Props) {
  const { t } = useTranslation();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  async function change(next: string) {
    if (!endpoint) return onChange(next);
    setSaving(true);
    setFailed(false);
    try {
      await apiFetch(endpoint, { method: 'PUT', body: JSON.stringify({ category: next || null }) });
      onChange(next);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }
  return (
    <label className="block text-sm">
      {t('award_category')}
      <select className="tblr-input block mt-1 max-w-full" value={value || ''} disabled={saving}
        onChange={event => change(event.target.value)}>
        <option value="">{endpoint
          ? t('award_auto', { category: t(`award_cat_${awardCategory(title)}`) })
          : t('tender_detail_reference_filter_category_all')}</option>
        {awardCategories.map(key => <option key={key} value={key}>{t(`award_cat_${key}`)}</option>)}
      </select>
      {failed && <span role="alert" className="text-red-600">{t('award_save_failed')}</span>}
    </label>
  );
}
