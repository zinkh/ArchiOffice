import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { dceTopics, type DceReview } from '../../shared/dceReview';

export function DceReviewPanel({ review }: { review: DceReview }) {
  const { t, i18n } = useTranslation();
  const [missing, setMissing] = useState(false);
  function goToAttachment(id: string) {
    const target = document.getElementById('tender-document-' + id);
    setMissing(!target);
    target?.focus();
  }
  return <section className="space-y-3 border-y py-4 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="font-semibold">{t('dce_review_title')}</h4>
      <time dateTime={review.analyzedAt} className="text-xs text-muted">
        {new Date(review.analyzedAt).toLocaleString(i18n.language)}
      </time>
    </div>
    <p className="text-xs text-muted">{t('dce_review_help')}</p>
    {!!review.unread.length && <p className="text-amber-700 break-words">{t('dce_unread')} · {review.unread.join(', ')}</p>}
    {!!review.partial.length && <p className="text-amber-700 break-words">{t('dce_partial')} · {review.partial.join(', ')}</p>}
    {!!review.unverified && <p>{t('dce_rejected')} · {review.unverified}</p>}
    {missing && <p role="alert">{t('dce_missing')}</p>}
    {!review.findings.length && <p>{t('dce_none')}</p>}
    {dceTopics.map(topic => {
      const rows = review.findings.filter(item => item.topic === topic);
      if (!rows.length) return null;
      return <details key={topic} className="rounded-lg border p-3" open={topic === 'deadline' || topic === 'visit'}>
        <summary className="cursor-pointer font-medium">{t('dce_topic_' + topic)} · {rows.length}</summary>
        {rows.map((row, i) => <div key={i} className="mt-3 border-l-2 pl-3 break-words">
          <blockquote>« {row.excerpt} »</blockquote>
          <button type="button" className="mt-1 text-left text-xs text-blue-600 underline"
            onClick={() => goToAttachment(row.documentId)}>{row.document}{row.page && ` · p. ${row.page}`}</button>
        </div>)}
      </details>;
    })}
  </section>;
}
