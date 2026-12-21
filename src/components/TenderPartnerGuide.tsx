import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { checkExclusivity, declarations, recommend, specialtyKey, type Declaration, type Exclusivity, type TrackRecord } from '../../shared/partnerMatch';
import { apiFetch } from '../lib/api';
import type { Contact, Tender, TenderPartnerSolicitation } from '../types';

export function PartnerDeclaration({ solicitation, rule, onSaved }: {
  solicitation: TenderPartnerSolicitation;
  rule: Exclusivity;
  onSaved: (value: Declaration) => void;
}) {
  const { t } = useTranslation();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const value = solicitation.other_team ?? 'unknown';
  const check = checkExclusivity(rule, value);
  async function save(next: Declaration) {
    setSaving(true);
    setFailed(false);
    try {
      await apiFetch(`/api/tender-partner-solicitations/${solicitation.id}`, {
        method: 'PUT', body: JSON.stringify({ other_team: next }),
      });
      onSaved(next);
    } catch { setFailed(true); }
    finally { setSaving(false); }
  }
  return <div className="text-xs mt-2 space-y-1">
    <label>{t('bet_declaration')}
      <select className="tblr-input block max-w-full mt-1" disabled={saving} value={value}
        onChange={event => save(event.target.value as Declaration)}>
        {declarations.map(d => <option key={d} value={d}>{t('bet_' + d)}</option>)}
      </select>
    </label>
    <p aria-live="polite" className={check === 'conflict' ? 'font-bold text-red-600' : 'text-muted'}>{t('bet_' + check)}</p>
    {failed && <p role="alert">{t('award_save_failed')}</p>}
  </div>;
}

export function TenderPartnerGuide({ tender, contacts, members, solicitations, manual, onPick }: {
  tender: Tender;
  contacts: Contact[];
  members: { specialty_name: string; contact_id?: string }[];
  solicitations: TenderPartnerSolicitation[];
  manual: Exclusivity;
  onPick: (specialty_name: string, contact_id: string) => void;
}) {
  const { t } = useTranslation();
  const [history, setHistory] = useState<TrackRecord[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [selected, setSelected] = useState('');
  useEffect(() => {
    let active = true;
    apiFetch<TrackRecord[]>(`/api/tender-partner-solicitations?tender_id=${encodeURIComponent(tender.id)}&view=history`)
      .then(rows => { if (active) { setHistory(rows); setStatus('ready'); } })
      .catch(() => { if (active) setStatus('failed'); });
    return () => { active = false; };
  }, [tender.id]);

  const detected = tender.partner_analysis?.exclusivity;
  const rule = manual ?? detected ?? 'indeterminee';
  const mismatch = manual && detected && detected !== 'indeterminee' && detected !== manual;
  const conflicts = solicitations.filter(s => s.status !== 'decline' && checkExclusivity(rule, s.other_team ?? 'unknown') === 'conflict');
  const specialties = new Map<string, string>();
  for (const label of [...(tender.partner_analysis?.specialties ?? []), ...members.map(m => m.specialty_name), ...solicitations.map(s => s.specialty_name)]) {
    const key = specialtyKey(label);
    if (key && !specialties.has(key)) specialties.set(key, label.trim());
  }
  const assigned = new Set(members.filter(m => m.contact_id).map(m => specialtyKey(m.specialty_name)));
  const keys = [...specialties.keys()];
  const current = specialties.has(selected) ? selected : keys.find(k => !assigned.has(k)) ?? keys[0];
  const name = specialties.get(current) || '';
  const exclusions = [...members, ...solicitations];
  if (rule === 'totale') {
    for (const s of conflicts) exclusions.push({ specialty_name: name, contact_id: s.contact_id });
  }
  const candidates = recommend(name, contacts, history, exclusions);
  return <section className="card rounded-lg border p-4 text-sm space-y-3">
    <div className="flex items-center flex-wrap justify-between gap-2">
      <h3 className="font-semibold">{t('bet_title')}</h3>
      <span>{t('bet_coverage', { n: assigned.size, total: keys.length })}</span>
    </div>
    <p className="text-xs">{t('bet_rule')} · {t('tender_partner_exclusivity_' + rule)}</p>
    {mismatch && <p role="alert" className="font-medium text-amber-700">{t('bet_mismatch')}</p>}
    {!!conflicts.length && <div role="alert" className="rounded border border-red-300 p-3 text-red-600">
      <strong>{t('bet_conflict')}</strong>
      {conflicts.map(sol => {
        const c = contacts.find(item => item.id === sol.contact_id);
        return <p key={sol.id}>{sol.specialty_name} · {c?.company_name || [c?.first_name, c?.last_name].join(' ')}</p>;
      })}
    </div>}
    {!keys.length ? <p>{t('bet_start')}</p> : <>
      <label className="block">{t('bet_specialty')}
        <select className="tblr-input block mt-1 max-w-full" value={current} onChange={event => setSelected(event.target.value)}>
          {keys.map(k => <option key={k} value={k}>{specialties.get(k)} · {t(assigned.has(k) ? 'bet_assigned' : 'bet_needed')}</option>)}
        </select>
      </label>
      <p className="text-xs text-muted">{t('bet_basis')}</p>
      {status === 'failed' && <p role="alert">{t('bet_error')}</p>}
      {status === 'loading' ? <p>{t('award_loading')}</p> : !candidates.length ? <p>{t('bet_empty')}</p> :
        <ul className="divide-y max-h-80 overflow-y-auto">
          {candidates.map(c => <li key={c.id} className="flex flex-wrap gap-2 items-center justify-between py-2">
            <div className="min-w-0">
              <strong className="break-words">{c.label}</strong>
              <p className="text-xs text-muted">{c.total ? t('bet_record', { total: c.total, wins: c.won, buyer: c.buyer, similar: c.similar }) : t('bet_directory')}</p>
            </div>
            <button type="button" className="btn btn-sm" onClick={() => onPick(name, c.id)}>{t('bet_pick')}</button>
          </li>)}
        </ul>}
    </>}
  </section>;
}
