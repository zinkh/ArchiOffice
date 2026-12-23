import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { IconArrowDownLeft, IconArrowUpRight, IconFileSpreadsheet, IconFileTypePdf, IconLoader2, IconMailbox } from '@tabler/icons-react';
import { useCourriers } from '../hooks/useCourriers';
import { useToastWithUndo } from '../hooks/useToastWithUndo';
import { apiFetch } from '../lib/api';
import { FILTRES_COURRIER, filtrerCourriers, jourIso, referenceCourrier, syntheseCourriers, type EtatCourrier, type VueCourrier } from '../lib/courriers';
import { COURRIER_MODES } from '../schemas/courrier.schema';
import { PillTabs } from '../components/ui/PillTabs';
import { Toast } from '../components/ui/Toast';
import { ErrorState, ListSkeleton } from '../components/DataState';
import { EtatCourrierBadge, formatJour } from '../components/courrier/EtatCourrierBadge';
import type { Courrier, Project } from '../types';

const VUES: VueCourrier[] = ['tout', 'entrant', 'sortant', 'recommandes'];
const ETATS: EtatCourrier[] = ['a_deposer', 'attente_ar', 'ar_recu', 'refuse', 'non_reclame', 'attente_decharge', 'decharge_signee', 'reponse_attendue', 'a_traiter', 'en_cours', 'traite'];

export default function Courriers() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { courriers, loading, loadFailed, reload } = useCourriers();
  const { toast, showToast } = useToastWithUndo();
  const [projects, setProjects] = useState<Project[]>([]);
  const [filtres, setFiltres] = useState(FILTRES_COURRIER);
  const [exporting, setExporting] = useState<'pdf' | 'xlsx' | null>(null);
  const today = jourIso();

  useEffect(() => {
    let actif = true;
    apiFetch<Project[]>('/api/projects')
      .then(p => { if (actif) setProjects(Array.isArray(p) ? p : []); })
      .catch(err => console.error('Affaires indisponibles :', err));
    return () => { actif = false; };
  }, []);

  const nomAffaire = useMemo(() => new Map(projects.map(p => [p.id, p.name])), [projects]);
  const periodes = useMemo(() => {
    const mois = [...new Set(courriers.map(c => c.date_courrier.slice(0, 7)))].sort().reverse();
    return [...new Set(mois.map(m => m.slice(0, 4)))].map(annee => ({ annee, mois: mois.filter(m => m.startsWith(annee)) }));
  }, [courriers]);
  const nomPeriode = (p: string) => (p.length === 4 ? p : new Date(`${p}-01T00:00:00`).toLocaleDateString(i18n.language, { month: 'long', year: 'numeric' }));
  const visibles = useMemo(() => filtrerCourriers(courriers, filtres), [courriers, filtres]);
  const synthese = useMemo(() => syntheseCourriers(courriers, today), [courriers, today]);
  const filtrer = (patch: Partial<typeof filtres>) => setFiltres(f => ({ ...f, ...patch }));
  const correspondant = (c: Courrier) => [c.correspondant_societe, c.correspondant_nom].filter(Boolean).join(', ');

  function libellesFiltres(): string[] {
    return [
      filtres.vue === 'tout' ? '' : t(`courrier_vue_${filtres.vue}`) as string,
      filtres.affaire === 'all' ? '' : `${t('courrier_col_affaire')} : ${nomAffaire.get(filtres.affaire) || ''}`,
      filtres.mode === 'all' ? '' : t(`courrier_mode_${filtres.mode}`) as string,
      filtres.etat === 'all' ? '' : t(`courrier_etat_${filtres.etat}`) as string,
      filtres.periode === 'all' ? '' : nomPeriode(filtres.periode),
      filtres.recherche.trim() ? `« ${filtres.recherche.trim()} »` : '',
    ].filter(Boolean);
  }

  async function exporter(kind: 'pdf' | 'xlsx') {
    if (visibles.length === 0) { showToast(t('courrier_export_empty') as string, 'error'); return; }
    setExporting(kind);
    try {
      const exports = await import('../lib/courriersExport');
      const ctx = { projects, filtres: libellesFiltres(), today };
      if (kind === 'xlsx') await exports.exportCourriersToExcel(visibles, ctx);
      else {
        const { telechargerPdf } = await import('../lib/observationsExport');
        telechargerPdf(await exports.exportCourriersToPDF(visibles, ctx));
      }
    } catch (err) {
      console.error('Export du courrier impossible :', err);
      showToast(t('courrier_export_error') as string, 'error');
    } finally {
      setExporting(null);
    }
  }

  const surveiller = [
    synthese.arAttendus > 0 && `${t('courrier_watch_ar', { count: synthese.arAttendus })}${synthese.arEnRetard ? ` (${t('courrier_watch_late', { count: synthese.arEnRetard })})` : ''}`,
    synthese.retournes > 0 && t('courrier_watch_returned', { count: synthese.retournes }),
    synthese.reponses > 0 && `${t('courrier_watch_reply', { count: synthese.reponses })}${synthese.reponsesEnRetard ? ` (${t('courrier_watch_late', { count: synthese.reponsesEnRetard })})` : ''}`,
  ].filter(Boolean) as string[];

  const SensIcone = ({ c }: { c: Courrier }) => {
    const Icone = c.sens === 'sortant' ? IconArrowUpRight : IconArrowDownLeft;
    return <Icone size={18} className="shrink-0" style={{ color: 'var(--tblr-muted)' }} aria-hidden />;
  };
  const muted = { color: 'var(--tblr-muted)' };
  const selectCls = 'tblr-input !w-[calc(50%-0.25rem)] sm:!w-auto min-w-0';

  return (
    <div className="flex flex-col h-full">
      <div className="p-4 space-y-3" style={{ background: 'var(--tblr-surface)', borderBottom: '1px solid var(--tblr-border)' }}>
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex items-center gap-3 flex-wrap min-w-0">
            <IconMailbox size={22} style={{ color: 'var(--tblr-primary)' }} aria-hidden />
            <h1 className="text-xl font-bold" style={{ color: 'var(--tblr-text)' }}>{t('courrier_title')}</h1>
            <PillTabs ariaLabel={t('courrier_vues') as string} activeId={filtres.vue} onChange={id => filtrer({ vue: id as VueCourrier })}
              tabs={VUES.map(v => ({ id: v, label: t(`courrier_vue_${v}`) as string }))} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-secondary" onClick={() => exporter('pdf')} disabled={exporting !== null || loading}>
              {exporting === 'pdf' ? <IconLoader2 size={16} className="animate-spin" /> : <IconFileTypePdf size={16} />} {t('courrier_export_pdf')}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => exporter('xlsx')} disabled={exporting !== null || loading}>
              {exporting === 'xlsx' ? <IconLoader2 size={16} className="animate-spin" /> : <IconFileSpreadsheet size={16} />} {t('courrier_export_xlsx')}
            </button>
            <Link to="/courrier/nouveau?sens=entrant" className="btn btn-secondary"><IconArrowDownLeft size={16} /> {t('courrier_new_entrant')}</Link>
            <Link to="/courrier/nouveau?sens=sortant" className="btn btn-primary"><IconArrowUpRight size={16} /> {t('courrier_new_sortant')}</Link>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input type="search" value={filtres.recherche} onChange={e => filtrer({ recherche: e.target.value })} placeholder={t('courrier_search') as string} aria-label={t('courrier_search') as string} className="tblr-input w-full sm:!w-80" />
          <select value={filtres.affaire} onChange={e => filtrer({ affaire: e.target.value })} aria-label={t('courrier_col_affaire') as string} className={selectCls}>
            <option value="all">{t('courrier_all_projects')}</option>
            {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <select value={filtres.mode} onChange={e => filtrer({ mode: e.target.value })} aria-label={t('courrier_col_mode') as string} className={selectCls}>
            <option value="all">{t('courrier_all_modes')}</option>
            {COURRIER_MODES.map(m => <option key={m} value={m}>{t(`courrier_mode_${m}`)}</option>)}
          </select>
          <select value={filtres.etat} onChange={e => filtrer({ etat: e.target.value })} aria-label={t('courrier_col_etat') as string} className={selectCls}>
            <option value="all">{t('courrier_all_etats')}</option>
            {ETATS.map(e => <option key={e} value={e}>{t(`courrier_etat_${e}`)}</option>)}
          </select>
          <select value={filtres.periode} onChange={e => filtrer({ periode: e.target.value })} aria-label={t('courrier_all_years') as string} className={selectCls}>
            <option value="all">{t('courrier_all_years')}</option>
            {periodes.map(({ annee, mois }) => (
              <optgroup key={annee} label={annee}>
                <option value={annee}>{t('courrier_whole_year', { annee })}</option>
                {mois.map(m => <option key={m} value={m}>{nomPeriode(m)}</option>)}
              </optgroup>
            ))}
          </select>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 space-y-4" style={{ background: 'var(--tblr-bg)' }}>
        {loading ? <ListSkeleton rows={6} /> : loadFailed ? <ErrorState message={t('courrier_load_error') as string} onRetry={reload} /> : (
          <>
            {surveiller.length > 0 && (
              <div className="rounded-lg border px-4 py-3 flex flex-wrap gap-x-6 gap-y-1 text-sm" style={{ background: 'var(--tblr-surface)', borderColor: 'var(--tblr-border)', color: 'var(--tblr-text)' }}>
                <strong>{t('courrier_watch')}</strong>
                {surveiller.map(s => <span key={s}>{s}</span>)}
              </div>
            )}
            {visibles.length === 0 ? (
              <p className="text-sm text-center py-12" style={muted}>{t(courriers.length === 0 ? 'courrier_empty' : 'courrier_empty_filtered')}</p>
            ) : (
              <>
                <div className="hidden md:block rounded-lg border overflow-x-auto" style={{ background: 'var(--tblr-surface)', borderColor: 'var(--tblr-border)' }}>
                  <table className="tblr-table w-full min-w-[56rem]">
                    <thead><tr>{['numero', 'date', 'objet', 'affaire', 'mode', 'etat'].map(c => <th key={c} scope="col" className="text-left">{t(`courrier_col_${c}`)}</th>)}</tr></thead>
                    <tbody>
                      {visibles.map(c => (
                        <tr key={c.id} className="cursor-pointer align-top" onClick={() => navigate(`/courrier/${c.id}`)}>
                          <td className="whitespace-nowrap">
                            <span className="flex gap-2"><SensIcone c={c} />
                              <span><span className="block font-mono text-[0.8125rem]">{referenceCourrier(c)}</span><span className="block text-xs" style={muted}>{t(`courrier_sens_${c.sens}`)}</span></span>
                            </span>
                          </td>
                          <td className="whitespace-nowrap">{formatJour(c.date_courrier, i18n.language)}</td>
                          <td>
                            <Link to={`/courrier/${c.id}`} onClick={e => e.stopPropagation()} className="font-semibold hover:underline">{c.objet}</Link>
                            <span className="block text-xs" style={muted}>{correspondant(c)}</span>
                          </td>
                          <td>{c.project_id ? nomAffaire.get(c.project_id) || '' : ''}</td>
                          <td>{t(`courrier_mode_${c.mode_envoi}`)}{c.numero_suivi && <span className="block font-mono text-xs" style={muted}>{c.numero_suivi}</span>}</td>
                          <td><EtatCourrierBadge courrier={c} today={today} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <ul className="md:hidden space-y-2">
                  {visibles.map(c => (
                    <li key={c.id}>
                      <Link to={`/courrier/${c.id}`} className="block rounded-lg border p-3 space-y-2" style={{ background: 'var(--tblr-surface)', borderColor: 'var(--tblr-border)', color: 'var(--tblr-text)' }}>
                        <span className="flex items-center gap-2 text-xs" style={muted}><SensIcone c={c} /><span className="font-mono">{referenceCourrier(c)}</span><span>{formatJour(c.date_courrier, i18n.language)}</span></span>
                        <span className="block text-sm font-semibold">{c.objet}</span>
                        <span className="block text-xs" style={muted}>{[correspondant(c), c.project_id ? nomAffaire.get(c.project_id) : '', t(`courrier_mode_${c.mode_envoi}`)].filter(Boolean).join(' · ')}</span>
                        <EtatCourrierBadge courrier={c} today={today} />
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </div>
      <Toast toast={toast} />
    </div>
  );
}
