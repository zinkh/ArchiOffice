// Fiche VISA éditable : en-tête (réception, visa, observations) et lignes de documents. Plusieurs
// lignes se saisissent d'un coup (ajout ou collage d'une liste), un état s'applique à une sélection,
// un nouvel indice crée une nouvelle ligne (l'ancienne reste dans l'historique), un fichier se
// rattache à chaque ligne. Rien n'est écrit avant « Enregistrer », sauf les actions sur une ligne
// déjà enregistrée (nouvel indice, suppression).
import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconFileTypePdf, IconFileSpreadsheet, IconPaperclip, IconPlus, IconTrash, IconCopyPlus, IconListCheck } from '@tabler/icons-react';
import { ResourceAttachments } from '../ResourceAttachments';
import { CircuitSuivi } from '../validation/CircuitSuivi';
import { useConfirmDialog } from '../ui/ConfirmDialog';
import { EtatSelect, Fenetre, libelleLot } from './visaUi';
import { visaSuiviApi, type FicheVisa, type LigneVisa } from '../../lib/visaSuiviApi';
import { TYPE_LIBELLES, VISA_TYPES, indiceSuivantVisa, normaliserIndice, type VisaDocType, type VisaEtat } from '../../lib/visaSuivi';
import { VisaCheckDialog } from '@zinkh/archioffice-agents/client';
import { exportFicheVisaToExcel, exportFicheVisaToPDF } from '../../lib/visaExport';
import type { AgencySettings } from '../../lib/proposalExport';

interface Ligne {
  cle: string;
  id?: string;
  type: VisaDocType;
  designation: string;
  emetteur: string;
  indice: string;
  date_document: string;
  date_reception: string;
  nb_exemplaires: string;
  etat: VisaEtat;
  observations: string;
  modifiee: boolean;
}

const depuisLigne = (l: LigneVisa): Ligne => ({
  cle: l.id, id: l.id, type: l.type, designation: l.designation, emetteur: l.emetteur ?? '', indice: l.indice ?? '',
  date_document: l.date_document ?? '', date_reception: l.date_reception ?? '',
  nb_exemplaires: l.nb_exemplaires === null || l.nb_exemplaires === undefined ? '' : String(l.nb_exemplaires),
  etat: l.etat, observations: l.observations ?? '', modifiee: false,
});

let compteur = 0;
const vierge = (recu: string, type: VisaDocType = 'dossier_technique', designation = ''): Ligne => ({
  cle: `n${++compteur}`, type, designation, emetteur: '', indice: '', date_document: '', date_reception: recu,
  nb_exemplaires: '', etat: 'en_attente', observations: '', modifiee: true,
});

const corps = (l: Ligne) => ({
  type: l.type, designation: l.designation.trim(), emetteur: l.emetteur.trim() || null, indice: normaliserIndice(l.indice),
  date_document: l.date_document || null, date_reception: l.date_reception || null,
  nb_exemplaires: l.nb_exemplaires === '' ? null : Number(l.nb_exemplaires), etat: l.etat, observations: l.observations.trim() || null,
});

interface Props {
  projectId: string;
  projectName: string;
  fiche: FicheVisa;
  lot?: { id: string; lot_number: string; lot_title: string };
  settings: AgencySettings | null;
  /** Aide au visa : module d'agents installé et fonction ouverte à ce cabinet. */
  aideVisa?: boolean;
  onClose: () => void;
  /** Recharge les fiches de l'affaire ; l'éditeur reçoit ensuite la fiche à jour. */
  onChanged: () => Promise<void>;
  notifier: (message: string, type?: 'success' | 'error') => void;
}

export function VisaFicheEditor({ projectId, projectName, fiche, lot, settings, aideVisa = false, onClose, onChanged, notifier }: Props) {
  const { t } = useTranslation();
  const [lignes, setLignes] = useState<Ligne[]>(() => fiche.lignes.map(depuisLigne));
  const [entete, setEntete] = useState({ date_reception: fiche.date_reception ?? '', date_visa: fiche.date_visa ?? '', comments: fiche.comments ?? '' });
  const [enteteModifie, setEnteteModifie] = useState(false);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [etatLot, setEtatLot] = useState<VisaEtat | ''>('');
  const [pjOuverte, setPjOuverte] = useState<string | null>(null);
  const [aide, setAide] = useState<string | null>(null);
  const [collage, setCollage] = useState('');
  const [occupe, setOccupe] = useState(false);
  const { confirm, dialog: confirmDialog } = useConfirmDialog();

  // La fiche relue après une écriture remplace les lignes affichées.
  useEffect(() => {
    setLignes(fiche.lignes.map(depuisLigne));
    setEntete({ date_reception: fiche.date_reception ?? '', date_visa: fiche.date_visa ?? '', comments: fiche.comments ?? '' });
    setEnteteModifie(false);
    setSelection(new Set());
  }, [fiche]);

  const modifie = enteteModifie || lignes.some(l => l.modifiee);
  const lotTxt = useMemo(() => libelleLot(lot, t('visasuivi_sans_lot')), [lot, t]);

  const maj = (cle: string, patch: Partial<Ligne>) =>
    setLignes(prev => prev.map(l => (l.cle === cle ? { ...l, ...patch, modifiee: true } : l)));

  const executer = async (action: () => Promise<void>, succes?: string) => {
    setOccupe(true);
    try { await action(); if (succes) notifier(succes); }
    catch (e: any) { notifier(e?.message || t('visasuivi_erreur'), 'error'); }
    finally { setOccupe(false); }
  };

  const enregistrer = () => executer(async () => {
    if (enteteModifie) {
      await visaSuiviApi.majFiche(projectId, fiche.id, {
        date_reception: entete.date_reception || null, date_visa: entete.date_visa || null, comments: entete.comments,
      } as any);
    }
    const nouvelles = lignes.filter(l => !l.id && l.designation.trim());
    for (const l of lignes.filter(x => x.id && x.modifiee)) {
      if (!l.designation.trim()) throw new Error(t('visasuivi_designation_requise'));
      await visaSuiviApi.majLigne(projectId, l.id!, corps(l) as any);
    }
    if (nouvelles.length) await visaSuiviApi.ajouterLignes(projectId, fiche.id, nouvelles.map(corps) as any);
    await onChanged();
  }, t('visasuivi_enregistre'));

  const appliquerEtat = () => {
    if (!etatLot || selection.size === 0) return;
    setLignes(prev => prev.map(l => (selection.has(l.cle) ? { ...l, etat: etatLot, modifiee: true } : l)));
  };

  const coller = () => {
    const noms = collage.split('\n').map(s => s.trim()).filter(Boolean);
    if (!noms.length) return;
    setLignes(prev => [...prev, ...noms.map(n => vierge(entete.date_reception, 'dossier_technique', n))]);
    setCollage('');
  };

  const nouvelIndice = (l: Ligne) => executer(async () => {
    await visaSuiviApi.nouvelIndice(projectId, l.id!, { indice: indiceSuivantVisa(l.indice) });
    await onChanged();
  }, t('visasuivi_indice_cree'));

  const supprimer = async (l: Ligne) => {
    if (!l.id) { setLignes(prev => prev.filter(x => x.cle !== l.cle)); return; }
    const ok = await confirm({ title: t('visasuivi_confirm_suppr_ligne'), confirmLabel: t('visasuivi_supprimer'), cancelLabel: t('visasuivi_fermer'), tone: 'danger' });
    if (!ok) return;
    void executer(async () => { await visaSuiviApi.supprimerLigne(projectId, l.id!); await onChanged(); });
  };

  const bascule = (cle: string) => setSelection(prev => { const n = new Set(prev); if (n.has(cle)) n.delete(cle); else n.add(cle); return n; });

  const exporter = (format: 'pdf' | 'xlsx') => {
    if (!settings) return;
    void executer(async () => {
      if (format === 'pdf') await exportFicheVisaToPDF(fiche, lot, settings, projectName);
      else await exportFicheVisaToExcel(fiche, lot, settings, projectName);
    });
  };

  const ligneAidee = lignes.find(l => l.cle === aide);
  const titre = `${t('visasuivi_fiche')}${fiche.numero_envoi ? ` n° ${fiche.numero_envoi}` : ''} · ${lotTxt} · ${fiche.entreprise_nom || t('visasuivi_entreprise_inconnue')}`;
  const champ = 'tblr-input text-xs w-full';

  return (
    <Fenetre titre={titre} onClose={onClose} large>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
        <label className="text-xs font-semibold text-[var(--tblr-muted)]">{t('visasuivi_reception')}
          <input type="date" className={`${champ} mt-1`} value={entete.date_reception} onChange={e => { setEntete(p => ({ ...p, date_reception: e.target.value })); setEnteteModifie(true); }} />
        </label>
        <label className="text-xs font-semibold text-[var(--tblr-muted)]">{t('visasuivi_date_visa')}
          <input type="date" className={`${champ} mt-1`} value={entete.date_visa} onChange={e => { setEntete(p => ({ ...p, date_visa: e.target.value })); setEnteteModifie(true); }} />
        </label>
        <label className="text-xs font-semibold text-[var(--tblr-muted)]">{t('visasuivi_observations')}
          <input type="text" className={`${champ} mt-1`} value={entete.comments} onChange={e => { setEntete(p => ({ ...p, comments: e.target.value })); setEnteteModifie(true); }} />
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-3">
        <button type="button" className="btn btn-secondary" onClick={() => setLignes(prev => [...prev, vierge(entete.date_reception)])}><IconPlus size={14} />{t('visasuivi_ajouter_ligne')}</button>
        <div className="flex items-center gap-2 ml-auto">
          <EtatSelect value={etatLot} onChange={setEtatLot} label={t('visasuivi_etat_selection')} vide={t('visasuivi_etat_selection')} />
          <button type="button" className="btn btn-secondary" disabled={!etatLot || selection.size === 0 || occupe} onClick={appliquerEtat}>{t('visasuivi_appliquer', { count: selection.size })}</button>
        </div>
      </div>

      <div className="overflow-x-auto" style={{ border: '1px solid var(--tblr-border)', borderRadius: 8 }}>
        <table className="tblr-table min-w-[84rem] w-full text-xs">
          <thead>
            <tr>
              <th className="w-8"><span className="sr-only">{t('visasuivi_selection')}</span></th>
              <th className="min-w-32">{t('visasuivi_col_type')}</th><th className="min-w-48">{t('visasuivi_col_designation')}</th><th>{t('visasuivi_col_emetteur')}</th>
              <th className="min-w-16">{t('visasuivi_col_indice')}</th><th>{t('visasuivi_col_date_doc')}</th><th>{t('visasuivi_col_date_recep')}</th>
              <th className="w-14">{t('visasuivi_col_ex')}</th><th className="min-w-32">{t('visasuivi_col_etat')}</th><th className="min-w-64">{t('visasuivi_col_obs')}</th><th><span className="sr-only">{t('visasuivi_actions')}</span></th>
            </tr>
          </thead>
          <tbody>
            {lignes.length === 0 && <tr><td colSpan={11} className="text-center text-[var(--tblr-muted)] py-4">{t('visasuivi_aucune_ligne')}</td></tr>}
            {lignes.map(l => (
              <React.Fragment key={l.cle}>
                <tr>
                  <td><input type="checkbox" aria-label={t('visasuivi_selection')} checked={selection.has(l.cle)} onChange={() => bascule(l.cle)} /></td>
                  <td><select aria-label={t('visasuivi_col_type')} className={champ} value={l.type} onChange={e => maj(l.cle, { type: e.target.value as VisaDocType })}>{VISA_TYPES.map(x => <option key={x} value={x}>{TYPE_LIBELLES[x]}</option>)}</select></td>
                  <td><input aria-label={t('visasuivi_col_designation')} className={champ} value={l.designation} onChange={e => maj(l.cle, { designation: e.target.value })} /></td>
                  <td><input aria-label={t('visasuivi_col_emetteur')} className={champ} value={l.emetteur} onChange={e => maj(l.cle, { emetteur: e.target.value })} /></td>
                  <td><input aria-label={t('visasuivi_col_indice')} className={champ} value={l.indice} onChange={e => maj(l.cle, { indice: e.target.value })} /></td>
                  <td><input type="date" aria-label={t('visasuivi_col_date_doc')} className={champ} value={l.date_document} onChange={e => maj(l.cle, { date_document: e.target.value })} /></td>
                  <td><input type="date" aria-label={t('visasuivi_col_date_recep')} className={champ} value={l.date_reception} onChange={e => maj(l.cle, { date_reception: e.target.value })} /></td>
                  <td><input type="number" min={0} aria-label={t('visasuivi_col_ex')} className={champ} value={l.nb_exemplaires} onChange={e => maj(l.cle, { nb_exemplaires: e.target.value })} /></td>
                  <td><EtatSelect value={l.etat} onChange={v => v && maj(l.cle, { etat: v })} label={t('visasuivi_col_etat')} /></td>
                  <td><textarea aria-label={t('visasuivi_col_obs')} className={champ} rows={Math.min(6, Math.max(1, l.observations.split('\n').reduce((n, x) => n + Math.max(1, Math.ceil(x.length / 38)), 0)))} value={l.observations} onChange={e => maj(l.cle, { observations: e.target.value })} /></td>
                  <td className="whitespace-nowrap">
                    {l.id && <button type="button" className="btn btn-ghost" title={t('visasuivi_pj')} aria-label={t('visasuivi_pj')} onClick={() => setPjOuverte(pjOuverte === l.id ? null : l.id!)}><IconPaperclip size={14} /></button>}
                    {l.id && aideVisa && <button type="button" className="btn btn-ghost" title={t('visasuivi_aide')} aria-label={t('visasuivi_aide')} onClick={() => setAide(l.cle)}><IconListCheck size={14} /></button>}
                    {l.id && <button type="button" className="btn btn-ghost" title={t('visasuivi_nouvel_indice')} aria-label={t('visasuivi_nouvel_indice')} disabled={occupe || l.modifiee} onClick={() => nouvelIndice(l)}><IconCopyPlus size={14} /></button>}
                    <button type="button" className="btn btn-ghost" title={t('visasuivi_supprimer')} aria-label={t('visasuivi_supprimer')} onClick={() => supprimer(l)}><IconTrash size={14} /></button>
                  </td>
                </tr>
                {l.id && pjOuverte === l.id && (
                  <tr><td colSpan={11} className="p-3"><ResourceAttachments resourceType="visa_documents" resourceId={l.id} /></td></tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>

      <details className="mt-3">
        <summary className="text-xs font-semibold text-[var(--tblr-muted)] cursor-pointer">{t('visasuivi_coller_liste')}</summary>
        <textarea className="tblr-input text-xs w-full mt-2" rows={4} placeholder={t('visasuivi_coller_placeholder')} value={collage} onChange={e => setCollage(e.target.value)} />
        <button type="button" className="btn btn-secondary mt-2" disabled={!collage.trim()} onClick={coller}>{t('visasuivi_coller_ajouter')}</button>
      </details>

      <div className="flex flex-wrap items-center gap-2 mt-5">
        <button type="button" className="btn btn-secondary" disabled={!settings} onClick={() => exporter('pdf')}><IconFileTypePdf size={14} />{t('visasuivi_pdf')}</button>
        <button type="button" className="btn btn-secondary" disabled={!settings} onClick={() => exporter('xlsx')}><IconFileSpreadsheet size={14} />{t('visasuivi_excel')}</button>
        <div className="ml-auto flex gap-2">
          <button type="button" className="btn btn-ghost" onClick={onClose}>{t('visasuivi_fermer')}</button>
          <button type="button" className="btn btn-primary disabled:opacity-60" disabled={!modifie || occupe} onClick={enregistrer}>{t('visasuivi_enregistrer')}</button>
        </div>
      </div>
      <CircuitSuivi projectId={projectId} domaine="visa" objetId={fiche.id} notifier={notifier} onChange={() => { void onChanged(); }} />
      {ligneAidee?.id && <VisaCheckDialog projectId={projectId} lineId={ligneAidee.id} canEdit observations={ligneAidee.observations} etat={ligneAidee.etat}
        onUse={v => { maj(ligneAidee.cle, v); setAide(null); }} onClose={() => setAide(null)} />}
      {confirmDialog}
    </Fenetre>
  );
}
