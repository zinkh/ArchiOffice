// Prévisionnel d'honoraires : ce que l'agence doit facturer et encaisser, mois par mois, calculé depuis
// le planning et la répartition par mission de chaque affaire. Un échéancier saisi ou importé (classeur
// « Planning des règlements d'honoraires ») remplace le calcul de son affaire.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconFileImport, IconPlus, IconTrash } from '@tabler/icons-react';
import { apiFetch } from '../lib/api';
import {
  agregerParMois, estEnRetard, totauxParAffaire, STATUTS_ECHEANCE, type AffaireLue, type StatutEcheance,
} from '../lib/honorairesPlanning';
import {
  apercuImport, creerEcheance, lirePrevisionnel, listerEcheances, modifierEcheance, supprimerEcheance, validerImport,
  type ApercuImport, type EcheanceHonoraires, type ProjetResume,
} from '../lib/honorairesApi';
import { lireClasseurHonorairesFichier } from '../lib/honorairesImportXlsx';
import { echeancesDesAffaires, type AffairePrevue } from '../lib/previsionnelMissions';
import PlanningsACompleter from '../components/honoraires/PlanningsACompleter';
import HonorairesParMois from '../components/charts/HonorairesParMois';
import { useConfirmDialog } from '../components/ui/ConfirmDialog';

const euros = (n: number) => `${n.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 0 })} €`;
const moisCourant = () => new Date().toISOString().slice(0, 7);
const ajouterMois = (m: string, n: number) => {
  const [a, mo] = m.split('-').map(Number);
  const d = new Date(Date.UTC(a, mo - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};
const libelleMois = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('fr-FR', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const nomAffaire = (p?: ProjetResume) => (p ? [p.project_code || p.reference, p.name].filter(Boolean).join(' ') : '');

const COULEURS: Record<StatutEcheance, string> = { paye: 'var(--tblr-success)', facture: 'var(--tblr-warning)', prevu: 'var(--tblr-primary)' };

export default function HonorairesPrevisionnel() {
  const { t } = useTranslation();
  const { confirm, dialog } = useConfirmDialog();
  const [debut, setDebut] = useState(() => ajouterMois(moisCourant(), -2));
  const [fin, setFin] = useState(() => ajouterMois(moisCourant(), 11));
  const [echeances, setEcheances] = useState<EcheanceHonoraires[]>([]);
  const [prevues, setPrevues] = useState<AffairePrevue[]>([]);
  const [projets, setProjets] = useState<ProjetResume[]>([]);
  const [tousProjets, setTousProjets] = useState<ProjetResume[]>([]);
  const [erreur, setErreur] = useState<string | null>(null);
  const [charge, setCharge] = useState(false);
  const [import_, setImport] = useState<{ affaires: AffaireLue[]; apercu: ApercuImport; choix: Record<string, string | null> } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [nouvelle, setNouvelle] = useState({ project_id: '', mois: moisCourant(), montant: '', statut: 'prevu' as StatutEcheance, libelle: '' });
  const fichier = useRef<HTMLInputElement>(null);

  const charger = useCallback(async () => {
    setErreur(null);
    try {
      const [saisies, calcul] = await Promise.all([listerEcheances(debut, fin), lirePrevisionnel()]);
      setEcheances(saisies.echeances);
      setPrevues(calcul.affaires);
      setProjets([...saisies.projets, ...calcul.projets]);
      setCharge(true);
    } catch (e: any) {
      setCharge(false);
      setErreur(e?.message || t('honoraires_erreur_lecture', "Impossible de lire l'échéancier."));
    }
  }, [debut, fin, t]);

  useEffect(() => { charger(); }, [charger]);
  useEffect(() => {
    apiFetch<any[]>('/api/projects').then(l => setTousProjets((l || []).map(p => ({ id: p.id, name: p.name, project_code: p.project_code ?? null, reference: p.reference ?? null })))).catch(() => {});
  }, []);

  const parId = useMemo(() => new Map([...tousProjets, ...projets].map(p => [p.id, p])), [tousProjets, projets]);
  const nomDe = useCallback((id: string) => nomAffaire(parId.get(id)) || id, [parId]);
  const synthese = useMemo(
    () => echeancesDesAffaires(prevues).filter(e => e.date_prevue.slice(0, 7) >= debut && e.date_prevue.slice(0, 7) <= fin),
    [prevues, debut, fin],
  );
  const mois = useMemo(() => agregerParMois(synthese, debut, fin), [synthese, debut, fin]);
  const affaires = useMemo(() => totauxParAffaire(synthese), [synthese]);
  const aujourdhui = new Date().toISOString().slice(0, 10);
  const total = (s?: StatutEcheance) => synthese.filter(e => !s || e.statut === s).reduce((a, e) => a + e.montant_ht, 0);
  const retard = synthese.filter(e => estEnRetard(e, aujourdhui)).reduce((a, e) => a + e.montant_ht, 0);

  const choisirFichier = async (f: File | undefined) => {
    if (!f) return;
    setMessage(null);
    try {
      const lues = await lireClasseurHonorairesFichier(f);
      if (!lues.length) { setMessage(t('honoraires_import_vide', "Aucune échéance trouvée dans ce classeur (ligne « Euro » attendue sous chaque affaire).")); return; }
      const apercu = await apercuImport(lues);
      const choix: Record<string, string | null> = {};
      apercu.affaires.forEach((a, i) => { choix[String(i)] = a.project_id; });
      setImport({ affaires: lues, apercu, choix });
    } catch (e: any) { setMessage(e?.message || t('honoraires_import_echec', 'Lecture du classeur impossible.')); }
    finally { if (fichier.current) fichier.current.value = ''; }
  };

  const validerLImport = async () => {
    if (!import_) return;
    try {
      const r = await validerImport(import_.affaires, import_.choix);
      setImport(null);
      setMessage(`${r.crees} échéance(s) importée(s), ${r.dejaPresentes} déjà présente(s)${r.ignorees.length ? `, ${r.ignorees.length} affaire(s) ignorée(s)` : ''}.`);
      await charger();
    } catch (e: any) { setMessage(e?.message || t('honoraires_import_echec', "L'import a échoué.")); }
  };

  const ajouter = async () => {
    try {
      await creerEcheance({ project_id: nouvelle.project_id, date_prevue: nouvelle.mois, montant_ht: nouvelle.montant as any, statut: nouvelle.statut, libelle: nouvelle.libelle || null });
      setNouvelle(n => ({ ...n, montant: '', libelle: '' }));
      await charger();
    } catch (e: any) { setMessage(e?.message || t('honoraires_ajout_echec', "Ajout impossible.")); }
  };

  const changerStatut = async (e: EcheanceHonoraires, statut: StatutEcheance) => {
    try { await modifierEcheance(e.id, { statut }); await charger(); }
    catch (err: any) { setMessage(err?.message || t('honoraires_maj_echec', 'Modification impossible.')); }
  };

  const retirer = async (e: EcheanceHonoraires) => {
    const ok = await confirm({ title: t('honoraires_confirm_suppr', 'Supprimer cette échéance ?'), message: `${nomAffaire(parId.get(e.project_id))} · ${libelleMois(e.date_prevue.slice(0, 7))} · ${euros(Number(e.montant_ht))}`, confirmLabel: t('supprimer', 'Supprimer'), cancelLabel: t('annuler', 'Annuler'), tone: 'danger' });
    if (!ok) return;
    try { await supprimerEcheance(e.id); await charger(); }
    catch (err: any) { setMessage(err?.message || t('honoraires_suppr_echec', 'Suppression impossible.')); }
  };

  const libStatut: Record<StatutEcheance, string> = {
    prevu: t('honoraires_statut_prevu', 'À facturer'), facture: t('honoraires_statut_facture', 'Facturé'), paye: t('honoraires_statut_paye', 'Encaissé'),
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold" style={{ color: 'var(--tblr-text)' }}>{t('honoraires_previsionnel', "Prévisionnel d'honoraires")}</h1>
          <p style={{ color: 'var(--tblr-muted)' }}>{t('honoraires_sous_titre')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('honoraires_du', 'Du')}
            <input type="month" className="tblr-input ml-2" value={debut} max={fin} onChange={e => e.target.value && setDebut(e.target.value)} />
          </label>
          <label className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('honoraires_au', 'au')}
            <input type="month" className="tblr-input ml-2" value={fin} min={debut} onChange={e => e.target.value && setFin(e.target.value)} />
          </label>
          <input ref={fichier} type="file" accept=".xlsx,.xlsm,.xls" className="hidden" onChange={e => choisirFichier(e.target.files?.[0])} />
          <button className="btn btn-secondary" onClick={() => fichier.current?.click()}><IconFileImport size={16} /> {t('honoraires_importer', 'Importer un classeur')}</button>
        </div>
      </div>

      {message && <div className="card" role="status">{message}</div>}
      {erreur && (
        <div className="card" role="alert">
          <p>{erreur}</p>
          <button className="btn btn-secondary mt-2" onClick={charger}>{t('reessayer', 'Réessayer')}</button>
        </div>
      )}

      {charge && (<>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            [t('honoraires_total_periode', 'Total de la période'), total()],
            [t('honoraires_a_facturer', 'À facturer'), total('prevu')],
            [t('honoraires_facture_non_paye', 'Facturé, non encaissé'), total('facture')],
            [t('honoraires_en_retard', 'En retard'), retard],
          ].map(([lib, val]) => (
            <div key={String(lib)} className="card">
              <div className="subheader">{lib as string}</div>
              <div className="text-2xl font-semibold" style={{ color: 'var(--tblr-text)' }}>{euros(val as number)}</div>
            </div>
          ))}
        </div>

        <HonorairesParMois lignes={mois} affaires={prevues} nomAffaire={nomDe} moisCourant={aujourdhui.slice(0, 7)} libelles={libStatut} couleurs={COULEURS} libelleMois={libelleMois} formatMontant={euros} />

        <PlanningsACompleter affaires={prevues} nomAffaire={nomDe} formatMontant={euros} />

        <div className="card overflow-x-auto">
          <div className="subheader mb-2">{t('honoraires_par_affaire', 'Par affaire')}</div>
          <table className="w-full text-sm">
            <thead><tr style={{ background: 'var(--tblr-surface-2)' }}>
              <th className="p-2 text-left">{t('honoraires_affaire', 'Affaire')}</th>
              {STATUTS_ECHEANCE.map(s => <th key={s} className="p-2 text-right">{libStatut[s]}</th>)}
              <th className="p-2 text-right">{t('honoraires_total', 'Total')}</th>
            </tr></thead>
            <tbody>
              {affaires.map(a => (
                <tr key={a.project_id} style={{ borderTop: '1px solid var(--tblr-border)' }}>
                  <td className="p-2">{nomDe(a.project_id)}</td>
                  <td className="p-2 text-right">{euros(a.prevu)}</td><td className="p-2 text-right">{euros(a.facture)}</td><td className="p-2 text-right">{euros(a.paye)}</td>
                  <td className="p-2 text-right font-semibold">{euros(a.total)}</td>
                </tr>
              ))}
              {!affaires.length && <tr><td className="p-3" colSpan={5} style={{ color: 'var(--tblr-muted)' }}>{t('honoraires_aucune')}</td></tr>}
            </tbody>
          </table>
        </div>

        <div className="card overflow-x-auto">
          <div className="subheader">{t('honoraires_echeances')}</div>
          <p className="mb-2 text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('honoraires_echeances_aide')}</p>
          <div className="mb-3 flex flex-wrap items-end gap-2">
            <select className="tblr-input" value={nouvelle.project_id} onChange={e => setNouvelle(n => ({ ...n, project_id: e.target.value }))} aria-label={t('honoraires_affaire', 'Affaire')}>
              <option value="">{t('honoraires_choisir_affaire', 'Choisir une affaire')}</option>
              {tousProjets.map(p => <option key={p.id} value={p.id}>{nomAffaire(p)}</option>)}
            </select>
            <input type="month" className="tblr-input" value={nouvelle.mois} onChange={e => setNouvelle(n => ({ ...n, mois: e.target.value }))} aria-label={t('honoraires_mois', 'Mois')} />
            <input className="tblr-input" inputMode="decimal" placeholder={t('honoraires_montant_ht', 'Montant HT')} value={nouvelle.montant} onChange={e => setNouvelle(n => ({ ...n, montant: e.target.value }))} />
            <input className="tblr-input" placeholder={t('honoraires_libelle', 'Libellé (mission, note n°)')} value={nouvelle.libelle} onChange={e => setNouvelle(n => ({ ...n, libelle: e.target.value }))} />
            <select className="tblr-input" value={nouvelle.statut} onChange={e => setNouvelle(n => ({ ...n, statut: e.target.value as StatutEcheance }))} aria-label={t('honoraires_statut', 'Statut')}>
              {STATUTS_ECHEANCE.map(s => <option key={s} value={s}>{libStatut[s]}</option>)}
            </select>
            <button className="btn btn-primary" disabled={!nouvelle.project_id || !nouvelle.montant} onClick={ajouter}><IconPlus size={16} /> {t('ajouter', 'Ajouter')}</button>
          </div>
          <table className="w-full text-sm">
            <thead><tr style={{ background: 'var(--tblr-surface-2)' }}>
              <th className="p-2 text-left">{t('honoraires_mois', 'Mois')}</th><th className="p-2 text-left">{t('honoraires_affaire', 'Affaire')}</th>
              <th className="p-2 text-left">{t('honoraires_libelle_court', 'Libellé')}</th><th className="p-2 text-right">{t('honoraires_montant_ht', 'Montant HT')}</th>
              <th className="p-2 text-left">{t('honoraires_statut', 'Statut')}</th><th />
            </tr></thead>
            <tbody>
              {echeances.map(e => (
                <tr key={e.id} style={{ borderTop: '1px solid var(--tblr-border)' }}>
                  <td className="p-2">{libelleMois(e.date_prevue.slice(0, 7))}</td>
                  <td className="p-2">{nomDe(e.project_id)}</td>
                  <td className="p-2">{[e.mission, e.libelle, e.numero_note && `F${e.numero_note}`].filter(Boolean).join(' · ')}</td>
                  <td className="p-2 text-right">{euros(Number(e.montant_ht))}</td>
                  <td className="p-2">
                    <select className="tblr-input" value={e.statut} onChange={ev => changerStatut(e, ev.target.value as StatutEcheance)} style={estEnRetard({ date_prevue: e.date_prevue, statut: e.statut }, aujourdhui) ? { borderColor: 'var(--tblr-danger)' } : undefined}>
                      {STATUTS_ECHEANCE.map(s => <option key={s} value={s}>{libStatut[s]}</option>)}
                    </select>
                  </td>
                  <td className="p-2 text-right"><button className="btn btn-ghost" onClick={() => retirer(e)} aria-label={t('supprimer', 'Supprimer')}><IconTrash size={16} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>)}

      {import_ && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.4)' }} role="dialog" aria-modal="true">
          <div className="card max-h-[85vh] w-full max-w-3xl overflow-auto" style={{ borderRadius: 8 }}>
            <h2 className="mb-1 text-lg font-semibold">{t('honoraires_import_titre', 'Importer le classeur')}</h2>
            <p className="mb-3" style={{ color: 'var(--tblr-muted)' }}>{t('honoraires_import_aide', "Vérifiez l'affaire correspondante. Une affaire laissée sur « Ignorer » n'est pas importée. Un second import ne crée aucun doublon.")}</p>
            <table className="w-full text-sm">
              <thead><tr style={{ background: 'var(--tblr-surface-2)' }}><th className="p-2 text-left">{t('honoraires_dans_classeur', 'Dans le classeur')}</th><th className="p-2 text-right">{t('honoraires_nb', 'Lignes')}</th><th className="p-2 text-right">{t('honoraires_total', 'Total')}</th><th className="p-2 text-left">{t('honoraires_affaire_archi', 'Affaire ArchiOffice')}</th></tr></thead>
              <tbody>
                {import_.apercu.affaires.map((a, i) => (
                  <tr key={i} style={{ borderTop: '1px solid var(--tblr-border)' }}>
                    <td className="p-2">{a.code} {a.nom}</td><td className="p-2 text-right">{a.nb}</td><td className="p-2 text-right">{euros(a.total)}</td>
                    <td className="p-2">
                      <select className="tblr-input w-full" value={import_.choix[String(i)] ?? ''} onChange={e => setImport(s => s && ({ ...s, choix: { ...s.choix, [String(i)]: e.target.value || null } }))}>
                        <option value="">{t('honoraires_ignorer', 'Ignorer')}</option>
                        {import_.apercu.projets.map(p => <option key={p.id} value={p.id}>{nomAffaire(p)}</option>)}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-4 flex justify-end gap-2">
              <button className="btn btn-secondary" onClick={() => setImport(null)}>{t('annuler', 'Annuler')}</button>
              <button className="btn btn-primary" onClick={validerLImport}>{t('honoraires_importer_bouton', 'Importer')}</button>
            </div>
          </div>
        </div>
      )}
      {dialog}
    </div>
  );
}
