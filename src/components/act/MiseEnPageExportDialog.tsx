// Choix de la mise en page d'un PDF de l'analyse des offres (RAO, PV d'ouverture, synthèse économique) :
// page verticale ou horizontale, avec ou sans saut de page, comme la proposition. Le dernier choix est retenu
// par document (localStorage, jamais indispensable).
import { useCallback, useEffect, useState } from 'react';
import { IconFileDownload, IconX } from '@tabler/icons-react';
import {
  COLONNES, lireMiseEnPage, memoriserMiseEnPage, type DocumentAct, type MiseEnPageAct,
} from '../../lib/actMiseEnPage';
import type { Orientation } from '../../lib/exportOrientation';

export interface DemandeMiseEnPage {
  document: DocumentAct;
  titre: string;
  /** Ce que sépare le saut de page, dit en clair : « chaque lot », « chaque partie »... */
  sautPour: string;
  /** Colonnes proposées (identifiants de `COLONNES`) ; toutes quand elles ne sont pas listées. */
  colonnes?: string[];
  /** Réglages propres au RAO : classement des entreprises consultées, affichage de l'estimation. */
  reglages?: ('classement' | 'estimation')[];
  /** RAO global : propose la version synthétique ou détaillée (PDF ou Word). */
  choixVersion?: boolean;
  action: (miseEnPage: MiseEnPageAct, version: VersionRao) => void | Promise<void>;
}

/** Version du rapport : synthétique (PDF) ou détaillée, avec ses commentaires (PDF ou Word). */
export interface VersionRao { detail: boolean; format: 'pdf' | 'word' }

const BOUTON_PRIMAIRE = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-[var(--tblr-primary)] text-white hover:opacity-90 disabled:opacity-50 pointer-coarse:min-h-11';
const BOUTON = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-zinc-100 dark:bg-zinc-800 text-[var(--tblr-text)] hover:bg-zinc-200 dark:hover:bg-zinc-700 pointer-coarse:min-h-11';

const ORIENTATIONS: { valeur: Orientation; libelle: string; largeur: number; hauteur: number }[] = [
  { valeur: 'portrait', libelle: 'Verticale (portrait)', largeur: 14, hauteur: 20 },
  { valeur: 'paysage', libelle: 'Horizontale (paysage)', largeur: 20, hauteur: 14 },
];

function Dialogue({ demande, onClose }: { demande: DemandeMiseEnPage; onClose: () => void }) {
  const [version, setVersion] = useState<VersionRao>({ detail: false, format: 'pdf' });
  // La version détaillée a sa propre mise en page retenue (vertical par défaut, un lot par page).
  const documentCourant: DocumentAct = demande.choixVersion && version.detail ? 'rao_detaille' : demande.document;
  const [choix, setChoix] = useState<MiseEnPageAct>(() => lireMiseEnPage(demande.document));
  const changerVersion = (suite: VersionRao) => {
    const doc: DocumentAct = demande.choixVersion && suite.detail ? 'rao_detaille' : demande.document;
    if (doc !== documentCourant) setChoix(lireMiseEnPage(doc));
    setVersion(suite);
  };
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  // Un RAO de lot n'a ni liste des entreprises consultées ni synthèse : on ne propose que ses colonnes.
  const colonnesProposees = COLONNES[documentCourant].filter(c => !demande.colonnes || demande.colonnes.includes(c.id));

  useEffect(() => {
    const surTouche = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', surTouche);
    return () => window.removeEventListener('keydown', surTouche);
  }, [onClose]);

  const generer = async () => {
    setEnCours(true);
    setErreur(null);
    try {
      memoriserMiseEnPage(documentCourant, choix);
      await demande.action(choix, version);
      onClose();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'Le document n\'a pas pu être généré.');
      setEnCours(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="mise-en-page-titre"
        className="rounded-xl shadow-xl w-full max-w-sm max-h-[88dvh] overflow-y-auto"
        style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}
        onClick={e => e.stopPropagation()}>
        <div className="p-4 flex justify-between items-start gap-3" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
          <div>
            <h3 id="mise-en-page-titre" className="text-base font-bold" style={{ color: 'var(--tblr-text)' }}>{demande.titre}</h3>
            <p className="text-[0.6875rem] mt-0.5" style={{ color: 'var(--tblr-muted)' }}>Mise en page du document PDF.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fermer" style={{ color: 'var(--tblr-muted)' }}><IconX size={18} /></button>
        </div>

        <div className="p-4 space-y-4 text-sm" style={{ color: 'var(--tblr-text)' }}>
          {demande.choixVersion && (
            <fieldset className="space-y-2">
              <legend className="text-[0.6875rem] font-bold uppercase" style={{ color: 'var(--tblr-muted)' }}>Version du rapport</legend>
              <div className="grid grid-cols-2 gap-2">
                {([[false, 'Synthétique', 'Tableaux : consultées, réponses, notes, synthèse.'], [true, 'Détaillée', 'Commentaires sur chaque offre, notes par critère, propositions.']] as const).map(([detail, titre, aide]) => {
                  const actif = version.detail === detail;
                  return (
                    <label key={titre} className="flex flex-col gap-1 p-3 rounded-lg cursor-pointer text-xs"
                      style={actif
                        ? { background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)', border: '1px solid var(--tblr-primary)' }
                        : { border: '1px solid var(--tblr-border)', color: 'var(--tblr-muted)' }}>
                      <input type="radio" name="version-rao" className="sr-only" checked={actif}
                        onChange={() => changerVersion({ ...version, detail })} />
                      <span className="font-bold">{titre}</span>
                      <span>{aide}</span>
                    </label>
                  );
                })}
              </div>
              {version.detail && (
                <div className="space-y-1">
                  <label htmlFor="format-rao" className="text-[0.6875rem] font-bold uppercase" style={{ color: 'var(--tblr-muted)' }}>Format</label>
                  <select id="format-rao" className="tblr-input w-full text-sm" value={version.format}
                    onChange={e => setVersion(v => ({ ...v, format: e.target.value === 'word' ? 'word' : 'pdf' }))}>
                    <option value="pdf">PDF</option>
                    <option value="word">Word (modifiable)</option>
                  </select>
                  <p className="text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}>
                    Les commentaires et les notes se saisissent dans l'analyse de chaque offre (bouton « Notes et avis »).
                  </p>
                </div>
              )}
            </fieldset>
          )}
          <fieldset className="space-y-2">
            <legend className="text-[0.6875rem] font-bold uppercase" style={{ color: 'var(--tblr-muted)' }}>Orientation de la page</legend>
            <div className="grid grid-cols-2 gap-2">
              {ORIENTATIONS.map(o => {
                const actif = choix.orientation === o.valeur;
                return (
                  <label key={o.valeur}
                    className="flex flex-col items-center gap-2 p-3 rounded-lg cursor-pointer text-xs font-medium text-center"
                    style={actif
                      ? { background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)', border: '1px solid var(--tblr-primary)' }
                      : { border: '1px solid var(--tblr-border)', color: 'var(--tblr-muted)' }}>
                    <input type="radio" name="orientation-pdf" className="sr-only" checked={actif}
                      onChange={() => setChoix(c => ({ ...c, orientation: o.valeur }))} />
                    <span aria-hidden="true" className="block rounded-[2px]"
                      style={{ width: o.largeur * 1.5, height: o.hauteur * 1.5, border: '2px solid currentColor' }} />
                    {o.libelle}
                  </label>
                );
              })}
            </div>
          </fieldset>

          <label className="flex items-start justify-between gap-3 p-2 rounded-lg cursor-pointer" style={{ border: '1px solid var(--tblr-border)' }}>
            <span className="text-xs">
              Saut de page avant {demande.sautPour}
              <span className="block text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}>
                {choix.sautsDePage ? 'Chaque partie commence sur une page neuve.' : 'Les parties s\'enchaînent sur la même page.'}
              </span>
            </span>
            <input type="checkbox" className="w-4 h-4 mt-0.5" checked={choix.sautsDePage}
              onChange={e => setChoix(c => ({ ...c, sautsDePage: e.target.checked }))} />
          </label>

          {demande.reglages?.includes('classement') && !(demande.choixVersion && version.detail) && (
            <div className="space-y-1">
              <label htmlFor="classement-consultes" className="text-[0.6875rem] font-bold uppercase" style={{ color: 'var(--tblr-muted)' }}>
                Classement des entreprises consultées
              </label>
              <select id="classement-consultes" className="tblr-input w-full text-sm" value={choix.classementConsultes}
                onChange={e => setChoix(m => ({ ...m, classementConsultes: e.target.value === 'lot' ? 'lot' : 'nom' }))}>
                <option value="nom">Par nom</option>
                <option value="lot">Par lot</option>
              </select>
              {choix.classementConsultes === 'lot' && (
                <p className="text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}>Une entreprise consultée sur plusieurs lots figure sous chacun.</p>
              )}
            </div>
          )}

          {demande.reglages?.includes('estimation') && (
            <label className="flex items-start justify-between gap-3 p-2 rounded-lg cursor-pointer" style={{ border: '1px solid var(--tblr-border)' }}>
              <span className="text-xs">
                Afficher l'estimation
                <span className="block text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}>
                  Estimation du lot, écart de chaque offre et du montant retenu à l'estimation.
                </span>
              </span>
              <input type="checkbox" className="w-4 h-4 mt-0.5" checked={choix.afficherEstimation}
                onChange={e => setChoix(m => ({ ...m, afficherEstimation: e.target.checked }))} />
            </label>
          )}

          {colonnesProposees.length > 0 && (
            <fieldset className="space-y-1.5">
              <legend className="text-[0.6875rem] font-bold uppercase" style={{ color: 'var(--tblr-muted)' }}>Colonnes affichées</legend>
              <p className="text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}>
                Décochez une colonne pour ne pas l'imprimer. Le lot, l'entreprise et le montant de base restent toujours.
              </p>
              <div className="grid grid-cols-1 gap-1">
                {colonnesProposees.map(c => (
                  <label key={c.id} className="flex items-center gap-2 text-xs cursor-pointer">
                    <input type="checkbox" className="w-4 h-4" checked={!choix.colonnesMasquees.includes(c.id)}
                      onChange={e => setChoix(m => ({
                        ...m,
                        colonnesMasquees: e.target.checked ? m.colonnesMasquees.filter(id => id !== c.id) : [...m.colonnesMasquees, c.id],
                      }))} />
                    {c.libelle}
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {erreur && <p role="alert" className="text-xs text-red-700 dark:text-red-300">{erreur}</p>}
        </div>

        <div className="p-4 flex justify-end gap-2" style={{ borderTop: '1px solid var(--tblr-border)' }}>
          <button type="button" className={BOUTON} onClick={onClose}>Annuler</button>
          <button type="button" className={BOUTON_PRIMAIRE} disabled={enCours} onClick={generer}>
            <IconFileDownload size={14} /> {enCours ? 'Génération...' : version.detail && version.format === 'word' ? 'Générer le Word' : 'Générer le PDF'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** `demander({...})` ouvre la fenêtre ; `dialogue` se pose une fois dans le rendu du composant. */
export function useMiseEnPageExport() {
  const [demande, setDemande] = useState<DemandeMiseEnPage | null>(null);
  const demander = useCallback((d: DemandeMiseEnPage) => setDemande(d), []);
  const fermer = useCallback(() => setDemande(null), []);
  const dialogue = demande ? <Dialogue demande={demande} onClose={fermer} /> : null;
  return { demander, dialogue };
}
