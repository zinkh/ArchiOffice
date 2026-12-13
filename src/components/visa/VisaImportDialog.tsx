// Import du tableau Excel « Suivi VISA » : lecture du classeur dans le navigateur, aperçu fourni par
// le serveur (rien n'est écrit), choix du lot ou de l'entreprise quand le rapprochement est ambigu,
// politique des lignes sans date de réception, puis écriture. Un second import ne crée aucun doublon.
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconUpload } from '@tabler/icons-react';
import { Fenetre } from './visaUi';
import { visaSuiviApi } from '../../lib/visaSuiviApi';
import { lireClasseurVisa } from '../../lib/visaImportXlsx';
import type { FeuilleImportee } from '../../lib/visaImportParser';
import { dateFr } from '../../lib/visaSuivi';

type Politique = 'fiche_sans_date' | 'precedente' | 'ignorer';
interface Choix { lot_id?: string; contact_id?: string; ignorer?: boolean }

interface Props {
  projectId: string;
  onClose: () => void;
  onImported: () => Promise<void>;
  notifier: (message: string, type?: 'success' | 'error') => void;
}

export function VisaImportDialog({ projectId, onClose, onImported, notifier }: Props) {
  const { t } = useTranslation();
  const entree = useRef<HTMLInputElement>(null);
  const [feuilles, setFeuilles] = useState<FeuilleImportee[]>([]);
  const [politique, setPolitique] = useState<Politique>('fiche_sans_date');
  const [choix, setChoix] = useState<Record<string, Choix>>({});
  const [apercu, setApercu] = useState<any | null>(null);
  const [bilan, setBilan] = useState<any | null>(null);
  const [occupe, setOccupe] = useState(false);

  useEffect(() => {
    if (feuilles.length === 0) return;
    let annule = false;
    setOccupe(true);
    visaSuiviApi.apercuImport(projectId, { feuilles, sans_date: politique, choix })
      .then(r => { if (!annule) setApercu(r); })
      .catch((e: any) => notifier(e?.message || t('visasuivi_erreur'), 'error'))
      .finally(() => { if (!annule) setOccupe(false); });
    return () => { annule = true; };
  }, [projectId, feuilles, politique, choix, notifier, t]);

  const lire = async (fichier: File | undefined) => {
    if (!fichier) return;
    setBilan(null); setApercu(null); setChoix({});
    setOccupe(true);
    try { setFeuilles(await lireClasseurVisa(fichier)); }
    catch { notifier(t('visasuivi_import_illisible'), 'error'); setOccupe(false); }
  };

  const importer = async () => {
    setOccupe(true);
    try {
      const r = await visaSuiviApi.importer(projectId, { feuilles, sans_date: politique, choix });
      setBilan(r);
      await onImported();
    } catch (e: any) { notifier(e?.message || t('visasuivi_erreur'), 'error'); }
    finally { setOccupe(false); }
  };

  const fixer = (nom: string, patch: Choix) => setChoix(prev => ({ ...prev, [nom]: { ...prev[nom], ...patch } }));
  const pretes = (apercu?.feuilles ?? []).filter((f: any) => f.prete);
  const nbLignes = pretes.reduce((n: number, f: any) => n + f.fiches.reduce((m: number, x: any) => m + x.nb_nouvelles, 0), 0);

  return (
    <Fenetre titre={t('visasuivi_import_titre')} onClose={onClose} large>
      <p className="text-xs text-[var(--tblr-muted)] mb-3">{t('visasuivi_import_aide')}</p>
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <input ref={entree} type="file" accept=".xlsx,.xls" className="hidden" onChange={e => { void lire(e.target.files?.[0]); e.target.value = ''; }} />
        <button type="button" className="btn btn-secondary" onClick={() => entree.current?.click()}><IconUpload size={14} />{t('visasuivi_import_choisir')}</button>
        <label className="text-xs font-semibold text-[var(--tblr-muted)] flex items-center gap-2">{t('visasuivi_import_sans_date')}
          <select className="tblr-input text-xs" value={politique} onChange={e => setPolitique(e.target.value as Politique)}>
            <option value="fiche_sans_date">{t('visasuivi_pol_fiche')}</option>
            <option value="precedente">{t('visasuivi_pol_precedente')}</option>
            <option value="ignorer">{t('visasuivi_pol_ignorer')}</option>
          </select>
        </label>
      </div>

      {bilan && (
        <div role="status" className="card p-3 mb-4 text-xs text-[var(--tblr-text)]">
          <p className="font-bold mb-1">{t('visasuivi_import_termine')}</p>
          <p>{t('visasuivi_import_bilan', { fiches: bilan.fiches_creees, lignes: bilan.lignes_creees, existantes: bilan.lignes_deja_importees, afournir: bilan.a_fournir_crees })}</p>
          {(bilan.feuilles ?? []).filter((f: any) => !f.importee).map((f: any) => <p key={f.nom} className="text-[var(--tblr-muted)]">{f.nom} : {f.raison}</p>)}
        </div>
      )}

      {apercu && !bilan && (
        <>
          <div className="overflow-x-auto" style={{ border: '1px solid var(--tblr-border)', borderRadius: 8 }} aria-busy={occupe}>
            <table className="tblr-table w-full text-xs min-w-[48rem]">
              <thead><tr>
                <th>{t('visasuivi_import_feuille')}</th><th>{t('visasuivi_filtre_lot')}</th><th>{t('visasuivi_filtre_entreprise')}</th><th>{t('visasuivi_import_fiches')}</th><th>{t('visasuivi_import_ignorer')}</th>
              </tr></thead>
              <tbody>
                {apercu.feuilles.map((f: any) => (
                  <React.Fragment key={f.nom}>
                    <tr>
                      <td className="font-semibold">{f.nom}</td>
                      {f.ignoree ? <td colSpan={3} className="text-[var(--tblr-muted)]">{f.ignoree}</td> : (<>
                        <td>
                          {f.lot.statut === 'ok' && !choix[f.nom]?.lot_id ? <span>{f.lot.numeros.join(', ')} {f.lot.titre ?? ''}</span> : (
                            <select aria-label={t('visasuivi_import_choisir_lot')} className="tblr-input text-xs" value={choix[f.nom]?.lot_id ?? f.lot.lot_id ?? ''} onChange={e => fixer(f.nom, { lot_id: e.target.value || undefined })}>
                              <option value="">{t('visasuivi_import_choisir_lot')}</option>
                              {f.lot.candidats.map((l: any) => <option key={l.id} value={l.id}>{l.numero} {l.titre}</option>)}
                            </select>
                          )}
                        </td>
                        <td>
                          {f.entreprise.statut === 'ambigu' ? (
                            <select aria-label={t('visasuivi_import_choisir_entreprise')} className="tblr-input text-xs" value={choix[f.nom]?.contact_id ?? ''} onChange={e => fixer(f.nom, { contact_id: e.target.value || undefined })}>
                              <option value="">{t('visasuivi_import_choisir_entreprise')}</option>
                              {f.entreprise.candidats.map((c: any) => <option key={c.id} value={c.id}>{c.nom}</option>)}
                            </select>
                          ) : (
                            <span>{f.entreprise.nom ?? t('visasuivi_import_entreprise_absente')}{f.entreprise.statut === 'non_rapproche' ? ` (${t('visasuivi_import_non_rapproche')})` : ''}</span>
                          )}
                        </td>
                        <td>{f.fiches.map((x: any) => `${x.date ? dateFr(x.date) : t('visasuivi_sans_date')} : ${x.nb_nouvelles}/${x.nb_lignes}`).join(' · ')}</td>
                      </>)}
                      <td className="text-center">{!f.ignoree && <input type="checkbox" aria-label={t('visasuivi_import_ignorer')} checked={!!choix[f.nom]?.ignorer} onChange={e => fixer(f.nom, { ignorer: e.target.checked })} />}</td>
                    </tr>
                    {!f.ignoree && f.a_valider.length > 0 && (
                      <tr><td /><td colSpan={4} className="text-[var(--tblr-muted)]">
                        <details><summary className="cursor-pointer">{t('visasuivi_import_a_valider', { count: f.a_valider.length })}</summary>
                          <ul className="list-disc pl-5 mt-1">
                            {f.a_valider.slice(0, 40).map((a: any) => <li key={a.ligne}>{t('visasuivi_import_ligne', { ligne: a.ligne })} {a.designation} ({a.drapeaux.join(', ') || t('visasuivi_pol_precedente')})</li>)}
                          </ul>
                        </details>
                      </td></tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center gap-3 mt-4">
            <span className="text-xs text-[var(--tblr-muted)]">{t('visasuivi_import_resume', { feuilles: pretes.length, lignes: nbLignes })}</span>
            <button type="button" className="btn btn-primary ml-auto disabled:opacity-60" disabled={occupe || pretes.length === 0} onClick={importer}>{t('visasuivi_import_lancer')}</button>
          </div>
        </>
      )}
    </Fenetre>
  );
}
