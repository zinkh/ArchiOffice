import * as React from 'react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '../lib/api';
import type { TenderActivityNote } from '../types';

export function ActivityNotes({ tenderId }: { tenderId: string }) {
  const { t } = useTranslation();
  const [activityNotes, setActivityNotes] = useState<TenderActivityNote[]>([]);
  const [newActivityNote, setNewActivityNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [result, setResult] = useState<'saved' | 'error' | null>(null);

  useEffect(() => {
    let active = true;
    apiFetch<TenderActivityNote[]>(`/api/tender-activity-notes?tender_id=${tenderId}`)
      .then(rows => {
        // Une création peut se terminer avant la lecture initiale.
        if (active) setActivityNotes(current => [
          ...current, ...rows.filter(row => !current.some(note => note.id === row.id)),
        ]);
      })
      .catch(() => { if (active) setLoadFailed(true); });
    return () => { active = false; };
  }, [tenderId]);

  async function addActivityNote() {
    const content = newActivityNote.trim();
    if (saving || !content) return;
    setSaving(true);
    setResult(null);
    try {
      const created = await apiFetch<TenderActivityNote>('/api/tender-activity-notes', {
        method: 'POST', body: JSON.stringify({ tender_id: tenderId, content }),
      });
      setActivityNotes(prev => [created, ...prev.filter(note => note.id !== created.id)]);
      setNewActivityNote('');
      setResult('saved');
    } catch {
      setResult('error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="card border rounded-lg p-5 space-y-3 h-fit">
      <h3 className="text-sm font-bold" style={{ color: 'var(--tblr-text)' }}>{t('tender_detail_activity_notes')}</h3>
      <div className="space-y-2">
        <textarea
          rows={2}
          placeholder={t('tender_detail_activity_note_placeholder')}
          className="tblr-input w-full text-sm"
          disabled={saving}
          value={newActivityNote}
          onChange={e => { setNewActivityNote(e.target.value); setResult(null); }}
        />
        <button type="button" disabled={saving || !newActivityNote.trim()} onClick={addActivityNote}
          className="btn btn-primary w-full disabled:opacity-50">
          {t(saving ? 'activity_saving' : 'tender_detail_add_note')}
        </button>
        {result === 'saved' && <p role="status" className="text-sm text-green-700">{t('activity_saved')}</p>}
        {result === 'error' && <p role="alert" className="text-sm text-red-600">{t('award_save_failed')}</p>}
        {loadFailed && <p role="alert">{t('activity_load_error')}</p>}
      </div>
      <div className="space-y-3 max-h-96 overflow-y-auto pt-2 border-t" style={{ borderColor: 'var(--tblr-border)' }}>
        {activityNotes.map(note => (
          <div key={note.id} className="text-sm">
            <p className="whitespace-pre-wrap break-words" style={{ color: 'var(--tblr-text)' }}>{note.content}</p>
            <p className="text-[0.6875rem] mt-0.5" style={{ color: 'var(--tblr-muted)' }}>{note.author_name} · {new Date(note.created_at).toLocaleString('fr-FR')}</p>
          </div>
        ))}
        {!loadFailed && activityNotes.length === 0 && <p className="text-xs italic" style={{ color: 'var(--tblr-muted)' }}>{t('tender_detail_no_activity_notes')}</p>}
      </div>
    </div>
  );
}
