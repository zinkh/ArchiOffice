import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { IconAlertTriangle, IconFileSpreadsheet, IconFileText, IconLoader2, IconPlus, IconSearch } from '@tabler/icons-react';
import { apiFetch } from '../../lib/api';
import { nomComplet, stagiairesApi, type Stagiaire } from '../../lib/stagiairesApi';
import type { Contact } from '../../types';
import type { UserProfile } from '../../services/userService';
import StagiaireFormModal from './StagiaireFormModal';
import { useSettings } from '../../hooks/useSettings';
import { MONO_LABEL, PANEL } from './teamShared';

interface StagiairesProps {
  team: UserProfile[];
}

const euros = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const dateFr = (iso: string) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('fr-FR') : '');
const ALERTE_FIN_JOURS = 30;

const STATUT_TONE: Record<Stagiaire['statut'], string> = {
  prevu: 'var(--tblr-muted)',
  en_cours: 'var(--tblr-success)',
  termine: 'var(--tblr-muted)',
  interrompu: 'var(--tblr-warning)',
};

export default function Stagiaires({ team }: StagiairesProps) {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const [items, setItems] = useState<Stagiaire[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [exportError, setExportError] = useState(false);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Stagiaire | null | undefined>(undefined);

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      // Les contacts ne servent qu'à la saisie : leur échec ne masque pas la liste.
      const [liste, carnet] = await Promise.allSettled([stagiairesApi.lister(), apiFetch<Contact[]>('/api/contacts')]);
      if (liste.status === 'rejected') throw liste.reason;
      setItems(liste.value);
      setContacts(carnet.status === 'fulfilled' && Array.isArray(carnet.value) ? carnet.value : []);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const tuteurs = useMemo(() => new Map(team.map(m => [m.id, m.name])), [team]);

  const visibles = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(s => [nomComplet(s), s.ecole, s.formation, s.mission].some(v => (v || '').toLowerCase().includes(q)));
  }, [items, query]);

  const exporter = async (format: 'pdf' | 'xlsx') => {
    setExportError(false);
    try {
      // Registre complet : le filtre de recherche ne s'applique pas à un document comptable.
      const hr = await import('../../lib/hrExport');
      if (format === 'pdf') await hr.exportRegistreStagiairesPdf(items, settings ?? {});
      else await hr.exportRegistreStagiairesExcel(items, settings ?? {});
    } catch {
      setExportError(true);
    }
  };

  const upsert = (s: Stagiaire) => setItems(prev => (prev.some(p => p.id === s.id) ? prev.map(p => (p.id === s.id ? s : p)) : [s, ...prev]));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-sm">
          <IconSearch size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--tblr-muted)]" aria-hidden="true" />
          <input
            type="search"
            className="tblr-input w-full pl-9"
            placeholder={t('stagiaires_search') as string}
            aria-label={t('stagiaires_search') as string}
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap gap-2">
        {items.length > 0 && (
          <>
            <button type="button" className="btn-secondary inline-flex items-center gap-2 rounded-[var(--tblr-radius)] px-3 py-1.5 text-sm" onClick={() => void exporter('pdf')}>
              <IconFileText size={16} aria-hidden="true" />
              {t('stagiaires_registre_pdf')}
            </button>
            <button type="button" className="btn-secondary inline-flex items-center gap-2 rounded-[var(--tblr-radius)] px-3 py-1.5 text-sm" onClick={() => void exporter('xlsx')}>
              <IconFileSpreadsheet size={16} aria-hidden="true" />
              {t('stagiaires_registre_xlsx')}
            </button>
          </>
        )}
        <button type="button" className="btn-primary inline-flex items-center gap-2 rounded-[var(--tblr-radius)] px-3 py-1.5 text-sm" onClick={() => setEditing(null)}>
          <IconPlus size={16} aria-hidden="true" />
          {t('stagiaires_new')}
        </button>
        </div>
      </div>

      {exportError && <p role="alert" className="text-sm font-medium text-[var(--tblr-danger)]">{t('stagiaires_export_failed')}</p>}

      {loading ? (
        <div className={`${PANEL} flex items-center justify-center gap-2 p-10 text-sm text-[var(--tblr-muted)]`}>
          <IconLoader2 size={18} className="animate-spin" aria-hidden="true" />
        </div>
      ) : error ? (
        <div className={`${PANEL} p-8 text-center`} role="alert">
          <p className="text-sm text-[var(--tblr-danger)]">{t('stagiaires_load_failed')}</p>
          <button type="button" className="btn-secondary mt-3 rounded-[var(--tblr-radius)] px-3 py-1.5 text-sm" onClick={() => void load()}>{t('stagiaires_retry')}</button>
        </div>
      ) : items.length === 0 ? (
        <div className={`${PANEL} p-10 text-center`}>
          <p className="text-base font-semibold text-[var(--tblr-text)]">{t('stagiaires_empty_title')}</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-[var(--tblr-muted)]">{t('stagiaires_empty_text')}</p>
        </div>
      ) : visibles.length === 0 ? (
        <div className={`${PANEL} p-8 text-center text-sm text-[var(--tblr-muted)]`}>{t('stagiaires_no_results')}</div>
      ) : (
        <div className={`${PANEL} overflow-x-auto`}>
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--tblr-border)]">
                {(['name', 'school', 'period', 'tutor', 'status', 'minimum'] as const).map(c => (
                  <th key={c} scope="col" className={`${MONO_LABEL} px-4 py-3 font-normal ${c === 'minimum' ? 'text-right' : ''}`}>{t(`stagiaires_col_${c}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibles.map(s => {
                const finProche = s.statut === 'en_cours' && s.jours_avant_fin >= 0 && s.jours_avant_fin < ALERTE_FIN_JOURS;
                const nbAlertes = s.calcul.alertes.filter(a => a.niveau !== 'info').length;
                return (
                  <tr key={s.id} className="border-b border-[var(--tblr-border)] last:border-0 hover:bg-[var(--tblr-surface-2)]">
                    <td className="px-4 py-3">
                      <button type="button" className="text-left font-medium text-[var(--tblr-text)] hover:underline" onClick={() => setEditing(s)}>
                        {nomComplet(s)}
                      </button>
                      {s.contact_supprime && <span className="ml-2 text-[0.6875rem] text-[var(--tblr-warning)]">{t('stagiaires_contact_deleted')}</span>}
                    </td>
                    <td className="px-4 py-3 text-[var(--tblr-muted)]">{[s.ecole, s.formation].filter(Boolean).join(' · ') || '-'}</td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {dateFr(s.date_debut)} → {dateFr(s.date_fin)}
                      {finProche && <div className="text-[0.75rem] text-[var(--tblr-warning)]">{t('stagiaires_ends_in', { days: s.jours_avant_fin })}</div>}
                    </td>
                    <td className="px-4 py-3 text-[var(--tblr-muted)]">{(s.tuteur_id && tuteurs.get(s.tuteur_id)) || '-'}</td>
                    <td className="px-4 py-3">
                      <span className="tblr-badge" style={{ color: STATUT_TONE[s.statut] }}>{t(`stagiaires_statut_${s.statut}`)}</span>
                      {nbAlertes > 0 && <IconAlertTriangle size={14} role="img" className="ml-2 inline text-[var(--tblr-warning)]" aria-label={t('stagiaires_alerts_count', { count: nbAlertes }) as string} />}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {s.calcul.gratificationDue ? euros.format(s.calcul.minimumTotal) : <span className="text-[var(--tblr-muted)]">{t('stagiaires_not_due')}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <AnimatePresence>
        {editing !== undefined && (
          <StagiaireFormModal
            key={editing?.id || 'new'}
            initial={editing}
            contacts={contacts}
            team={team}
            onClose={() => setEditing(undefined)}
            onSaved={s => { upsert(s); setEditing(undefined); }}
            onDeleted={id => { setItems(prev => prev.filter(p => p.id !== id)); setEditing(undefined); }}
            onContactCreated={c => setContacts(prev => [c, ...prev])}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
