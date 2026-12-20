// Éditeur d'un modèle de facture : réglages à gauche, aperçu du vrai PDF à droite.
// L'enregistrement cite la révision lue : si quelqu'un a modifié le modèle entre-temps,
// le serveur refuse (409 DOC_STALE) et l'écran propose de recharger, sans rien écraser.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { IconArrowDown, IconArrowLeft, IconArrowUp, IconDeviceFloppy, IconLoader2 } from '@tabler/icons-react';
import type { AgencySettings } from '../../lib/proposalExport';
import {
  COLONNES_FACTURE_OBLIGATOIRES, LIBELLES_BASE_MODELE, LIBELLES_COLONNE_FACTURE, normaliserConfig,
  type BlocsFacture, type ConfigFacture, type DocumentModel, type StyleTableauModele,
} from '../../lib/documentModels';
import { LIBELLES_STYLE_TABLEAU } from '../../lib/documentTheme';
import { construireFacturePdf, factureExemple } from '../../lib/invoicePdf';
import { loadLogoDataUrl, type LogoImage } from '../../lib/pdfLetterhead';
import { listerModeles, modifierModele } from '../../lib/documentModelsApi';
import { PdfPreviewFrame } from './PdfPreviewFrame';

const etiquette = 'block text-[0.6875rem] font-semibold uppercase tracking-wider mb-1';
const couleurEtiquette = { color: 'var(--tblr-muted)' };

const LIBELLES_BLOCS: Record<keyof BlocsFacture, string> = {
  emetteur: 'Bloc émetteur sous l’en-tête',
  referenceAffaire: 'Référence de l’affaire',
  avancementPhases: 'Avancement par phase (acomptes)',
  coordonneesBancaires: 'Coordonnées bancaires (IBAN, BIC)',
  totalEnLettres: 'Total TTC en toutes lettres',
  syntheseTaxes: 'Synthèse des taxes (disposition épurée)',
  expedierA: '« Expédier à » (disposition épurée)',
  detailAffaire: 'Nom et adresse de l’affaire sous la première ligne (disposition épurée)',
};

interface DocumentModelEditorProps {
  modele: DocumentModel;
  settings: AgencySettings;
  onFermer: () => void;
  onEnregistre: (modele: DocumentModel) => void;
}

export function DocumentModelEditor({ modele, settings, onFermer, onEnregistre }: DocumentModelEditorProps) {
  const [nom, setNom] = useState(modele.nom);
  const [config, setConfig] = useState<ConfigFacture>(() => normaliserConfig('facture', modele.base, modele.config));
  const [revision, setRevision] = useState(modele.revision);
  const [apercuAcompte, setApercuAcompte] = useState(false);
  const [logo, setLogo] = useState<LogoImage | null>(null);
  const [etat, setEtat] = useState<{ enregistrement: boolean; erreur: string | null; conflit: boolean; ok: boolean }>(
    { enregistrement: false, erreur: null, conflit: false, ok: false },
  );

  useEffect(() => {
    let annule = false;
    loadLogoDataUrl(typeof settings.logoUrl === 'string' ? settings.logoUrl : undefined).then(l => { if (!annule) setLogo(l); });
    return () => { annule = true; };
  }, [settings.logoUrl]);

  // Chaque changement passe par la normalisation : l'écran montre exactement ce que le serveur enregistrera.
  const maj = (partiel: Partial<ConfigFacture>) => setConfig(prec => normaliserConfig('facture', modele.base, { ...prec, ...partiel }));
  const majBloc = (cle: keyof BlocsFacture, valeur: boolean) => maj({ blocs: { ...config.blocs, [cle]: valeur } });
  const majColonne = (index: number, partiel: Partial<ConfigFacture['colonnes'][number]>) =>
    maj({ colonnes: config.colonnes.map((c, i) => (i === index ? { ...c, ...partiel } : c)) });
  const deplacer = (index: number, sens: -1 | 1) => {
    const cible = index + sens;
    if (cible < 0 || cible >= config.colonnes.length) return;
    const suite = [...config.colonnes];
    [suite[index], suite[cible]] = [suite[cible], suite[index]];
    maj({ colonnes: suite });
  };

  const construire = useCallback(
    () => construireFacturePdf(factureExemple(settings, apercuAcompte ? 'acompte' : 'standard'), settings, normaliserConfig('facture', modele.base, config), { logo }),
    [settings, config, logo, apercuAcompte, modele.base],
  );
  const cleApercu = useMemo(() => JSON.stringify([config, apercuAcompte, !!logo]), [config, apercuAcompte, logo]);

  const enregistrer = async () => {
    setEtat({ enregistrement: true, erreur: null, conflit: false, ok: false });
    try {
      const enregistre = await modifierModele(modele.id, { nom, config: normaliserConfig('facture', modele.base, config), revision });
      setConfig(enregistre.config);
      setRevision(enregistre.revision);
      setEtat({ enregistrement: false, erreur: null, conflit: false, ok: true });
      onEnregistre(enregistre);
    } catch (e) {
      const err = e as { status?: number; message?: string };
      setEtat({
        enregistrement: false,
        erreur: err.status === 409 ? 'Ce modèle a été modifié entre-temps par une autre personne. Vos réglages ne sont pas enregistrés.' : err.message || 'Enregistrement impossible.',
        conflit: err.status === 409,
        ok: false,
      });
    }
  };

  // Conflit : relit la version enregistrée (les réglages en cours sont abandonnés, à la demande de la personne).
  const recharger = async () => {
    try {
      const courant = (await listerModeles('facture')).find(m => m.id === modele.id);
      if (!courant) { setEtat({ enregistrement: false, erreur: 'Ce modèle a été supprimé entre-temps.', conflit: false, ok: false }); return; }
      setNom(courant.nom);
      setConfig(normaliserConfig('facture', courant.base, courant.config));
      setRevision(courant.revision);
      setEtat({ enregistrement: false, erreur: null, conflit: false, ok: false });
    } catch (e) {
      setEtat(prec => ({ ...prec, erreur: (e as { message?: string }).message || 'Relecture impossible.' }));
    }
  };

  return (
    <div className="card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <button type="button" className="btn btn-ghost" onClick={onFermer} aria-label="Retour à la galerie">
            <IconArrowLeft size={16} />
          </button>
          <div className="min-w-0">
            <h2 className="text-base font-bold truncate" style={{ color: 'var(--tblr-text)' }}>Modifier le modèle</h2>
            <p className="text-xs" style={couleurEtiquette}>Base {LIBELLES_BASE_MODELE[modele.base]} · facture</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {etat.ok && <span className="text-xs" style={{ color: 'var(--tblr-success)' }}>Modèle enregistré</span>}
          <button type="button" className="btn btn-secondary" onClick={onFermer}>Fermer</button>
          <button type="button" className="btn btn-primary" onClick={enregistrer} disabled={etat.enregistrement}>
            {etat.enregistrement ? <IconLoader2 size={16} className="animate-spin" /> : <IconDeviceFloppy size={16} />} Enregistrer
          </button>
        </div>
      </div>

      {etat.erreur && (
        <div role="alert" className="flex flex-wrap items-center gap-3 p-3 text-sm" style={{ border: '1px solid var(--tblr-border)', borderRadius: 4, color: 'var(--tblr-danger)' }}>
          <span>{etat.erreur}</span>
          {etat.conflit && <button type="button" className="btn btn-secondary" onClick={recharger}>Recharger sa version</button>}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] gap-5">
        <div className="space-y-5">
          <section className="space-y-3">
            <div>
              <label className={etiquette} style={couleurEtiquette} htmlFor="modele-nom">Nom du modèle</label>
              <input id="modele-nom" className="tblr-input w-full" value={nom} maxLength={80} onChange={e => setNom(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={etiquette} style={couleurEtiquette} htmlFor="modele-titre">Titre</label>
                <input id="modele-titre" className="tblr-input w-full" value={config.titre} maxLength={60}
                  onChange={e => setConfig(prec => ({ ...prec, titre: e.target.value }))} onBlur={() => maj({})} />
              </div>
              <div>
                <label className={etiquette} style={couleurEtiquette} htmlFor="modele-titre-acompte">Titre d’un acompte</label>
                <input id="modele-titre-acompte" className="tblr-input w-full" value={config.titreAcompte} maxLength={60}
                  onChange={e => setConfig(prec => ({ ...prec, titreAcompte: e.target.value }))} onBlur={() => maj({})} />
              </div>
            </div>
          </section>

          <section className="space-y-3">
            <h3 className={etiquette} style={couleurEtiquette}>Mise en page</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={etiquette} style={couleurEtiquette} htmlFor="modele-disposition">Disposition</label>
                <select id="modele-disposition" className="tblr-input w-full" value={config.disposition}
                  onChange={e => maj({ disposition: e.target.value as ConfigFacture['disposition'] })}>
                  <option value="bandeau">En-tête du cabinet</option>
                  <option value="epure">Épurée (titre et solde en tête)</option>
                </select>
              </div>
              <div className="flex items-end">
                <label className="flex items-center gap-2 text-sm pb-2" style={{ color: 'var(--tblr-text)' }}>
                  <input type="checkbox" checked={config.montantLigneTtc} disabled={config.disposition !== 'epure'}
                    onChange={e => maj({ montantLigneTtc: e.target.checked })} />
                  Montant des lignes en TTC
                </label>
              </div>
              <div>
                <label className={etiquette} style={couleurEtiquette} htmlFor="modele-tableau">Tableau</label>
                <select id="modele-tableau" className="tblr-input w-full" value={config.styleTableau}
                  onChange={e => maj({ styleTableau: e.target.value as StyleTableauModele })}>
                  <option value="theme">Comme l’apparence du cabinet</option>
                  {(Object.keys(LIBELLES_STYLE_TABLEAU) as (keyof typeof LIBELLES_STYLE_TABLEAU)[]).map(k => (
                    <option key={k} value={k}>{LIBELLES_STYLE_TABLEAU[k]}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={etiquette} style={couleurEtiquette} htmlFor="modele-densite">Densité</label>
                <select id="modele-densite" className="tblr-input w-full" value={config.densite}
                  onChange={e => maj({ densite: e.target.value as ConfigFacture['densite'] })}>
                  <option value="normale">Aérée</option>
                  <option value="compacte">Compacte</option>
                </select>
              </div>
              <div>
                <label className={etiquette} style={couleurEtiquette} htmlFor="modele-destinataire">Destinataire</label>
                <select id="modele-destinataire" className="tblr-input w-full" value={config.destinataire}
                  onChange={e => maj({ destinataire: e.target.value as ConfigFacture['destinataire'] })}>
                  <option value="gauche">À gauche</option>
                  <option value="droite">À droite</option>
                </select>
              </div>
              <div>
                <label className={etiquette} style={couleurEtiquette} htmlFor="modele-accent">Couleur d’accent</label>
                <div className="flex items-center gap-2">
                  <input id="modele-accent" type="color" className="h-9 w-12 p-0.5 cursor-pointer"
                    style={{ border: '1px solid var(--tblr-border)', borderRadius: 4, background: 'var(--tblr-surface)' }}
                    value={config.couleurAccent ?? '#3C3C3C'} onChange={e => maj({ couleurAccent: e.target.value })} />
                  {config.couleurAccent
                    ? <button type="button" className="btn btn-ghost text-xs" onClick={() => maj({ couleurAccent: null })}>Celle du cabinet</button>
                    : <span className="text-xs" style={couleurEtiquette}>Celle du cabinet</span>}
                </div>
              </div>
            </div>
          </section>

          <section className="space-y-2">
            <h3 className={etiquette} style={couleurEtiquette}>Colonnes du tableau</h3>
            <ul className="space-y-1.5">
              {config.colonnes.map((c, i) => {
                const obligatoire = COLONNES_FACTURE_OBLIGATOIRES.includes(c.id);
                return (
                  <li key={c.id} className="flex items-center gap-2">
                    <input type="checkbox" checked={c.visible} disabled={obligatoire}
                      aria-label={`Afficher la colonne ${LIBELLES_COLONNE_FACTURE[c.id]}`}
                      title={obligatoire ? 'Mention obligatoire sur une facture' : undefined}
                      onChange={e => majColonne(i, { visible: e.target.checked })} />
                    <input className="tblr-input flex-1 min-w-0" value={c.libelle} maxLength={30}
                      aria-label={`Intitulé de la colonne ${LIBELLES_COLONNE_FACTURE[c.id]}`}
                      onChange={e => setConfig(prec => ({ ...prec, colonnes: prec.colonnes.map((col, j) => (j === i ? { ...col, libelle: e.target.value } : col)) }))}
                      onBlur={() => maj({})} />
                    <button type="button" className="btn btn-ghost px-1.5" onClick={() => deplacer(i, -1)} disabled={i === 0} aria-label="Monter la colonne"><IconArrowUp size={14} /></button>
                    <button type="button" className="btn btn-ghost px-1.5" onClick={() => deplacer(i, 1)} disabled={i === config.colonnes.length - 1} aria-label="Descendre la colonne"><IconArrowDown size={14} /></button>
                  </li>
                );
              })}
            </ul>
            <p className="text-xs" style={couleurEtiquette}>Désignation, quantité, prix unitaire et total HT sont des mentions obligatoires : toujours imprimées.</p>
          </section>

          <section className="space-y-2">
            <h3 className={etiquette} style={couleurEtiquette}>Blocs</h3>
            {(Object.keys(LIBELLES_BLOCS) as (keyof BlocsFacture)[]).map(cle => (
              <label key={cle} className="flex items-center gap-2 text-sm" style={{ color: 'var(--tblr-text)' }}>
                <input type="checkbox" checked={config.blocs[cle]} onChange={e => majBloc(cle, e.target.checked)} />
                {LIBELLES_BLOCS[cle]}
              </label>
            ))}
          </section>

          <section className="space-y-3">
            <h3 className={etiquette} style={couleurEtiquette}>Textes</h3>
            <div>
              <label className={etiquette} style={couleurEtiquette} htmlFor="modele-notes">Note sous les totaux</label>
              <textarea id="modele-notes" className="tblr-input w-full" rows={2} maxLength={1000} value={config.notes}
                placeholder="Merci de votre confiance." onChange={e => setConfig(prec => ({ ...prec, notes: e.target.value }))} onBlur={() => maj({})} />
            </div>
            {config.disposition === 'epure' && (
              <>
                <div>
                  <label className={etiquette} style={couleurEtiquette} htmlFor="modele-mentions">Mentions sous le sous-total</label>
                  <textarea id="modele-mentions" className="tblr-input w-full" rows={2} maxLength={1000} value={config.mentions}
                    placeholder="TVA exigible d’après les encaissements" onChange={e => setConfig(prec => ({ ...prec, mentions: e.target.value }))} onBlur={() => maj({})} />
                </div>
                <div>
                  <label className={etiquette} style={couleurEtiquette} htmlFor="modele-banque">Coordonnées bancaires, lignes ajoutées</label>
                  <textarea id="modele-banque" className="tblr-input w-full" rows={2} maxLength={1000} value={config.texteBancaire}
                    placeholder={'Titulaire du compte : …\nDomiciliation : …'} onChange={e => setConfig(prec => ({ ...prec, texteBancaire: e.target.value }))} onBlur={() => maj({})} />
                  <p className="text-xs mt-1" style={couleurEtiquette}>Imprimées sous l’IBAN et le BIC du cabinet.</p>
                </div>
              </>
            )}
            <div>
              <label className={etiquette} style={couleurEtiquette} htmlFor="modele-conditions">Conditions de paiement</label>
              <textarea id="modele-conditions" className="tblr-input w-full" rows={4} maxLength={1000} value={config.conditions}
                onChange={e => setConfig(prec => ({ ...prec, conditions: e.target.value }))} onBlur={() => maj({})} />
              <p className="text-xs mt-1" style={couleurEtiquette}>Obligatoires : vidées, elles reprennent la mention des pénalités de retard et de l’indemnité de 40 €.</p>
            </div>
            <div>
              <label className={etiquette} style={couleurEtiquette} htmlFor="modele-pied">Pied de page</label>
              <input id="modele-pied" className="tblr-input w-full" maxLength={300} value={config.piedDePageTexte}
                placeholder={config.disposition === 'epure' ? 'Vide : nom du cabinet et TVA intracommunautaire' : 'Vide : coordonnées du cabinet'} onChange={e => setConfig(prec => ({ ...prec, piedDePageTexte: e.target.value }))} onBlur={() => maj({})} />
              <p className="text-xs mt-1" style={couleurEtiquette}>La pagination P1|2 en bas à droite et l’en-tête du cabinet ne se règlent pas.</p>
            </div>
          </section>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className={etiquette} style={couleurEtiquette}>Aperçu (facture d’exemple)</h3>
            <label className="flex items-center gap-2 text-xs" style={couleurEtiquette}>
              <input type="checkbox" checked={apercuAcompte} onChange={e => setApercuAcompte(e.target.checked)} /> Facture d’acompte
            </label>
          </div>
          <PdfPreviewFrame construire={construire} cle={cleApercu} titre="Aperçu du modèle de facture" className="h-[70dvh] min-h-[28rem]" />
        </div>
      </div>
    </div>
  );
}
