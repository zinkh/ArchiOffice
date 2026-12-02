// « Offres reçues hors plateforme » (phase Offres du module ACT) : documents PDF ou contenu d'un dossier ZIP
// transmis par une entreprise par e-mail, clé USB ou courrier numérisé. Même présentation que les dépôts du
// portail, mais ces pièces ne passent par aucun lien personnel : elles sont rangées dans les documents de
// l'affaire et simplement référencées dans la consultation (`offres_recues_fichiers`, jsonb).
//
// Lecture : une ligne de synthèse par entreprise, barre de filtres, anciennes versions repliées, pièces
// administratives marquées d'un coup. Toute la logique de tri est dans `src/lib/offresHorsPlateformeSynthese.ts`.
import { useState } from 'react';
import { IconCheck, IconChevronDown, IconDownload, IconEye, IconFileText, IconInbox, IconLayoutList, IconSparkles, IconTrash } from '@tabler/icons-react';
import VueCompacteParLot from './VueCompacteParLot';
import { grouperParLot } from '../../lib/depotsParLot';
import { cn } from '../../lib/utils';
import { openSignedUrl, resolveSignedUrl } from '../../lib/signedStorageUrl';
import ApercuDocumentDialog, { octetsDepuisUrl } from '../ApercuDocumentDialog';
import { estLisible, formatOctets, marquerOffreRecue, type OffreFichierRecu } from '../../lib/offresRecues';
import {
  FILTRE_OFFRES_VIDE, cleEntrepriseOffre, estAFaire, estPieceAdministrative, filtreOffresActif, filtrerOffres, libelleActionOffres,
  pieceMarquableOffre, replierVersionsOffres, syntheseOffres, type FiltreOffres,
} from '../../lib/offresHorsPlateformeSynthese';
import { appliquerSaisie, type ConsultationApplicable } from '../../lib/consultationDepotApply';
import { formaterDate } from '../../lib/depotAffichage';
import { useConfirmDialog } from '../ui/ConfirmDialog';
import { AnalyseMontantsDialog, libelleLot, type LotLibelle } from './DepotIntegration';

interface Props {
  projectId: string;
  offres: OffreFichierRecu[];
  lots: LotLibelle[];
  /** Consultation courante : la lecture des montants y pose l'offre de base du lot choisi. */
  consultation: ConsultationApplicable;
  onChangeConsultation: (next: any) => void;
  onMarquer: (id: string, statut: OffreFichierRecu['statut']) => void;
  /** Marque plusieurs pièces en UNE seule mise à jour de la consultation. */
  onMarquerPlusieurs?: (ids: string[], statut: OffreFichierRecu['statut']) => void;
  onRetirer: (id: string) => void;
}

const BOUTON = 'inline-flex items-center gap-1 px-2 py-1 rounded-md text-[0.6875rem] font-bold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 disabled:opacity-50';
const BOUTON_PRIMAIRE = 'inline-flex items-center gap-1 px-2 py-1 rounded-md text-[0.6875rem] font-bold bg-[var(--tblr-primary)] text-white hover:opacity-90 disabled:opacity-50';
const SELECT = 'px-2 py-1 rounded-md text-[0.6875rem] font-semibold bg-[var(--tblr-surface)] border border-[var(--tblr-border)]';

/** Bascule la présence d'une valeur dans un ensemble, sans toucher à l'original. */
const bascule = <T,>(ensemble: ReadonlySet<T>, valeur: T): Set<T> => {
  const suivant = new Set(ensemble);
  if (suivant.has(valeur)) suivant.delete(valeur); else suivant.add(valeur);
  return suivant;
};

export default function OffresHorsPlateformePanel({ projectId, offres, lots, consultation, onChangeConsultation, onMarquer, onMarquerPlusieurs, onRetirer }: Props) {
  const [erreur, setErreur] = useState<string | null>(null);
  const [analyse, setAnalyse] = useState<OffreFichierRecu | null>(null);
  const [apercuId, setApercuId] = useState<string | null>(null);
  // Comme pour les dépôts du portail : ce qui est traité se masque, seul le reste à faire s'affiche.
  const [afficherTraites, setAfficherTraites] = useState(false);
  const [filtre, setFiltre] = useState<FiltreOffres>(FILTRE_OFFRES_VIDE);
  // Entreprises dont le détail est déplié, anciennes versions dépliées (par identifiant de la dernière) et sélection.
  const [depliees, setDepliees] = useState<ReadonlySet<string>>(new Set());
  const [versionsDepliees, setVersionsDepliees] = useState<ReadonlySet<string>>(new Set());
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  // Vue compacte : les pièces rangées lot par lot (automatiquement), une ligne chacune.
  const [vueParLot, setVueParLot] = useState(false);
  const { confirm, dialog } = useConfirmDialog();
  if (offres.length === 0) return null;

  const aTraiter = offres.filter(estAFaire).length;
  const nbTraites = offres.length - aTraiter;

  // ── Lecture : filtres, entreprises, versions ──────────────────────────────────────────────────────────
  const tousGroupes = Object.values(offres.reduce<Record<string, { id: string; nom: string }>>((acc, o) => {
    acc[cleEntrepriseOffre(o)] ??= { id: cleEntrepriseOffre(o), nom: o.entreprise_nom };
    return acc;
  }, {})).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
  const lotsDesOffres = lots.filter(l => offres.some(o => o.lots_ids.includes(l.id)));

  const groupes = Object.values(filtrerOffres(offres, filtre).reduce<Record<string, { id: string; nom: string; lignes: OffreFichierRecu[] }>>((acc, o) => {
    (acc[cleEntrepriseOffre(o)] ??= { id: cleEntrepriseOffre(o), nom: o.entreprise_nom, lignes: [] }).lignes.push(o);
    return acc;
  }, {})).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));

  const estDeplie = (id: string) => depliees.has(id) || filtre.entrepriseId === id;
  const lignesVisibles = (lignes: OffreFichierRecu[]) => (afficherTraites ? lignes : lignes.filter(estAFaire));
  const repliDe = (lignes: OffreFichierRecu[]) => replierVersionsOffres(lignesVisibles(lignes));

  // Aperçu : pièces dans l'ordre de l'écran, pour passer de l'une à l'autre sans fermer la fenêtre.
  const groupesParLot = vueParLot
    ? grouperParLot(groupes.flatMap(g => repliDe(g.lignes).visibles), lots, o => ({ nom: o.chemin || o.nom, lots_ids: o.lots_ids }))
    : [];
  const pieces = vueParLot
    ? groupesParLot.flatMap(g => g.lignes.map(l => l.piece))
    : groupes.filter(g => estDeplie(g.id)).flatMap(g => repliDe(g.lignes).visibles);
  const offreApercu = apercuId ? offres.find(o => o.id === apercuId) ?? null : null;
  const rang = offreApercu ? pieces.findIndex(p => p.id === offreApercu.id) : -1;
  const marquerDepuisApercu = (o: OffreFichierRecu) => {
    const i = pieces.findIndex(p => p.id === o.id);
    const voisin = (pieces[i + 1] ?? pieces[i - 1])?.id ?? null;
    onMarquer(o.id, 'traite');
    setApercuId(voisin);
  };

  const ouvrir = async (o: OffreFichierRecu) => {
    setErreur(null);
    try { await openSignedUrl(o.file_url); } catch (e: any) { setErreur(e?.message || "Le document n'a pas pu être ouvert."); }
  };

  const retirer = async (o: OffreFichierRecu) => {
    const ok = await confirm({
      title: `Retirer « ${o.nom} » de la consultation ?`,
      message: "Le document reste dans les documents de l'affaire ; seul son rattachement à cette consultation est supprimé.",
      confirmLabel: 'Retirer', cancelLabel: 'Annuler', tone: 'danger',
    });
    if (ok) onRetirer(o.id);
  };

  // ── Marquage groupé ───────────────────────────────────────────────────────────────────────────────────
  const marquerGroupe = async (g: { nom: string }, ids: string[]) => {
    if (!ids.length) return;
    const ok = await confirm({
      title: `Marquer ${ids.length} pièce${ids.length > 1 ? 's' : ''} de ${g.nom} comme traitée${ids.length > 1 ? 's' : ''} ?`,
      message: "Aucune lecture n'est faite : les documents restent dans les documents de l'affaire.",
      confirmLabel: 'Marquer comme traité', cancelLabel: 'Annuler',
    });
    if (!ok) return;
    if (onMarquerPlusieurs) onMarquerPlusieurs(ids, 'traite'); else ids.forEach(id => onMarquer(id, 'traite'));
    setSelection(prec => { const suivant = new Set(prec); ids.forEach(id => suivant.delete(id)); return suivant; });
  };

  const marquerAdministratives = (g: { id: string; nom: string }) =>
    marquerGroupe(g, offres.filter(o => cleEntrepriseOffre(o) === g.id && pieceMarquableOffre(o)).map(o => o.id));

  const marquerSelection = (g: { nom: string; lignes: OffreFichierRecu[] }) =>
    marquerGroupe(g, g.lignes.filter(o => selection.has(o.id) && estAFaire(o)).map(o => o.id));

  const cocherAdministratives = (g: { lignes: OffreFichierRecu[] }) =>
    setSelection(prec => new Set([...prec, ...g.lignes.filter(pieceMarquableOffre).map(o => o.id)]));

  const effacerSelection = (g: { lignes: OffreFichierRecu[] }) =>
    setSelection(prec => { const suivant = new Set(prec); g.lignes.forEach(o => suivant.delete(o.id)); return suivant; });

  // ── Rendu ──────────────────────────────────────────────────────────────────────────────────────────────
  const ligneOffre = (o: OffreFichierRecu) => (
    <li key={o.id} className={cn('rounded-md border border-[var(--tblr-border)] p-2.5 text-xs', o.statut === 'traite' && 'opacity-70')}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {estAFaire(o) && (
          <input
            type="checkbox" checked={selection.has(o.id)} onChange={() => setSelection(prec => bascule(prec, o.id))}
            aria-label={`Sélectionner ${o.nom} de ${o.entreprise_nom}`}
          />
        )}
        <span className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 font-semibold">Hors plateforme</span>
        <span style={{ color: 'var(--tblr-muted)' }}>
          {o.lots_ids.length === 0 ? 'Tous lots' : o.lots_ids.map(id => libelleLot(lots, id)).join(', ')}
        </span>
        <span style={{ color: 'var(--tblr-muted)' }}>{formaterDate(o.recu_le)}</span>
        <span className={cn('px-1.5 py-0.5 rounded font-bold', o.statut === 'recu'
          ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300'
          : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300')}>
          {o.statut === 'recu' ? 'Reçu' : 'Traité'}
        </span>
      </div>
      <p className="mt-1.5 break-words flex items-start gap-1.5">
        <IconFileText size={13} className="mt-0.5 shrink-0" />
        <span>
          <strong>{o.chemin || o.nom}</strong>
          <span style={{ color: 'var(--tblr-muted)' }}> · {formatOctets(o.taille)}{o.archive ? ` · dans ${o.archive}` : ''}</span>
        </span>
      </p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <button type="button" className={BOUTON} onClick={() => setApercuId(o.id)} title="Voir le contenu du fichier sans le télécharger"><IconEye size={12} /> Aperçu</button>
        <button type="button" className={BOUTON} onClick={() => void ouvrir(o)}><IconDownload size={12} /> Ouvrir</button>
        {estLisible(o.nom) && (
          <button type="button" className={BOUTON} onClick={() => setAnalyse(o)}><IconSparkles size={12} /> Lire les montants</button>
        )}
        {o.statut === 'recu'
          ? <button type="button" className={BOUTON} onClick={() => onMarquer(o.id, 'traite')}><IconCheck size={12} /> Marquer comme traité</button>
          : <button type="button" className={BOUTON} onClick={() => onMarquer(o.id, 'recu')}>Remettre à traiter</button>}
        <button type="button" className={BOUTON} onClick={() => void retirer(o)}><IconTrash size={12} /> Retirer</button>
      </div>
    </li>
  );

  const detailEntreprise = (g: { id: string; nom: string; lignes: OffreFichierRecu[] }) => {
    const { visibles, anterieures } = repliDe(g.lignes);
    const nbMarquables = g.lignes.filter(pieceMarquableOffre).length;
    const nbSelectionnees = g.lignes.filter(o => selection.has(o.id) && estAFaire(o)).length;
    return (
      <div className="mt-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {nbMarquables > 0 && nbSelectionnees === 0 && (
            <button type="button" className={BOUTON} onClick={() => cocherAdministratives(g)}>Cocher les pièces administratives</button>
          )}
          {nbSelectionnees > 0 && (
            <>
              <button type="button" className={BOUTON_PRIMAIRE} onClick={() => void marquerSelection(g)}>
                <IconCheck size={12} /> Marquer {nbSelectionnees} comme traitée{nbSelectionnees > 1 ? 's' : ''}
              </button>
              <button type="button" className={BOUTON} onClick={() => effacerSelection(g)}>Effacer la sélection</button>
            </>
          )}
        </div>
        {visibles.length === 0 && (
          <p className="mt-1 flex items-center gap-1.5 text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}>
            <IconCheck size={12} /> {g.lignes.length} pièce{g.lignes.length > 1 ? 's' : ''} traitée{g.lignes.length > 1 ? 's' : ''}
          </p>
        )}
        <ul className="mt-2 space-y-2">
          {visibles.map(o => {
            const anciennes = anterieures.get(o.id) ?? [];
            const ouvertes = versionsDepliees.has(o.id);
            return (
              <div key={o.id}>
                {ligneOffre(o)}
                {anciennes.length > 0 && (
                  <div className="mt-1 ml-3">
                    <button
                      type="button" className="inline-flex items-center gap-1 text-[0.6875rem] font-semibold" style={{ color: 'var(--tblr-muted)' }}
                      aria-expanded={ouvertes} onClick={() => setVersionsDepliees(prec => bascule(prec, o.id))}
                    >
                      <IconChevronDown size={12} className={cn('transition-transform', !ouvertes && '-rotate-90')} />
                      {anciennes.length} version{anciennes.length > 1 ? 's' : ''} précédente{anciennes.length > 1 ? 's' : ''}
                    </button>
                    {ouvertes && <ul className="mt-1 space-y-2">{anciennes.map(ligneOffre)}</ul>}
                  </div>
                )}
              </div>
            );
          })}
        </ul>
      </div>
    );
  };

  const syntheseDe = (g: { id: string; nom: string }) => {
    // Le bilan porte sur TOUTES les pièces de l'entreprise, pas sur ce que les filtres laissent voir.
    const s = syntheseOffres(offres.filter(o => cleEntrepriseOffre(o) === g.id));
    const deplie = estDeplie(g.id);
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <button type="button" aria-expanded={deplie} className="flex items-center gap-1.5 text-left" onClick={() => setDepliees(prec => bascule(prec, g.id))}>
          <IconChevronDown size={14} className={cn('shrink-0 transition-transform', !deplie && '-rotate-90')} />
          <span className="text-sm font-bold" style={{ color: 'var(--tblr-text)' }}>{g.nom}</span>
        </button>
        {s.aTraiter > 0
          ? <span className="px-1.5 py-0.5 rounded text-[0.6875rem] font-bold bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">{s.aTraiter} à traiter</span>
          : <span className="inline-flex items-center gap-1 text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}><IconCheck size={12} /> Tout est traité</span>}
        {s.aTraiter > 0 && <span className="text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}>{libelleActionOffres(s.action)}</span>}
        {s.action.type === 'administratives' && (
          <button type="button" className={BOUTON_PRIMAIRE} onClick={() => void marquerAdministratives(g)}>
            <IconCheck size={12} /> Tout marquer comme traité
          </button>
        )}
        {s.action.type === 'offres' && !deplie && (
          <button type="button" className={BOUTON} onClick={() => setDepliees(prec => new Set(prec).add(g.id))}>Voir le détail</button>
        )}
      </div>
    );
  };

  return (
    <section
      className="rounded-lg overflow-hidden"
      style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}
      aria-label="Offres reçues hors plateforme"
    >
      <div className="p-4 flex flex-wrap items-start justify-between gap-3" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
        <div>
          <h3 className="text-sm font-bold uppercase tracking-wider flex items-center gap-2" style={{ color: 'var(--tblr-text)' }}>
            <IconInbox size={15} /> Offres reçues hors plateforme
            {aTraiter > 0 && <span className="px-2 py-0.5 rounded-full text-[0.6875rem] bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">{aTraiter} à traiter</span>}
          </h3>
          <p className="text-[0.6875rem] mt-1" style={{ color: 'var(--tblr-muted)' }}>
            Documents transmis par e-mail, clé USB ou courrier, rangés dans les documents de l'affaire.
          </p>
        </div>
        {nbTraites > 0 && (
          <button type="button" className={BOUTON} aria-pressed={afficherTraites} onClick={() => setAfficherTraites(v => !v)}>
            {afficherTraites ? 'Masquer les traités' : `Afficher les ${nbTraites} traités`}
          </button>
        )}
      </div>

      <div className="px-4 py-2.5 flex flex-wrap items-center gap-2" style={{ borderBottom: '1px solid var(--tblr-border)' }} role="group" aria-label="Filtres des offres reçues">
        <button type="button" className={filtre.aTraiter ? BOUTON_PRIMAIRE : BOUTON} aria-pressed={filtre.aTraiter} onClick={() => setFiltre(f => ({ ...f, aTraiter: !f.aTraiter }))}>
          À traiter{aTraiter > 0 ? ` (${aTraiter})` : ''}
        </button>
        {lotsDesOffres.length > 0 && (
          <select className={SELECT} aria-label="Filtrer par lot" value={filtre.lotId} onChange={e => setFiltre(f => ({ ...f, lotId: e.target.value }))}>
            <option value="">Tous les lots</option>
            {lotsDesOffres.map(l => <option key={l.id} value={l.id}>Lot {l.lot_number} : {l.lot_title}</option>)}
          </select>
        )}
        {tousGroupes.length > 1 && (
          <select className={SELECT} aria-label="Filtrer par entreprise" value={filtre.entrepriseId} onChange={e => setFiltre(f => ({ ...f, entrepriseId: e.target.value }))}>
            <option value="">Toutes les entreprises</option>
            {tousGroupes.map(g => <option key={g.id} value={g.id}>{g.nom}</option>)}
          </select>
        )}
        {filtreOffresActif(filtre) && <button type="button" className={BOUTON} onClick={() => setFiltre(FILTRE_OFFRES_VIDE)}>Réinitialiser</button>}
        <button
          type="button" className={vueParLot ? BOUTON_PRIMAIRE : BOUTON} aria-pressed={vueParLot} onClick={() => setVueParLot(v => !v)}
          title="Range les pièces lot par lot d’après le nom du fichier ou le lot de l’entreprise"
        >
          <IconLayoutList size={13} /> Vue compacte par lot
        </button>
        {groupes.length > 1 && !vueParLot && (
          <button
            type="button" className={cn(BOUTON, 'ml-auto')}
            onClick={() => setDepliees(prec => (groupes.every(g => prec.has(g.id)) ? new Set() : new Set(groupes.map(g => g.id))))}
          >
            {groupes.every(g => depliees.has(g.id)) ? 'Tout replier' : 'Tout déplier'}
          </button>
        )}
      </div>

      {erreur && <p role="alert" className="px-4 py-2 text-xs text-red-600 dark:text-red-400">{erreur}</p>}
      {groupes.length === 0 ? (
        <p className="px-4 py-4 text-xs italic" style={{ color: 'var(--tblr-muted)' }}>Aucune pièce ne correspond à ces filtres.</p>
      ) : vueParLot ? (
        <VueCompacteParLot
          groupes={groupesParLot} cle={o => o.id}
          ligne={o => (
            <>
              <strong className="min-w-[9rem]">{o.entreprise_nom}</strong>
              <span className="min-w-0 flex-1 truncate">{o.chemin || o.nom}</span>
              <span style={{ color: 'var(--tblr-muted)' }}>{formaterDate(o.recu_le)}</span>
              <span className={cn('px-1.5 py-0.5 rounded font-bold', o.statut === 'recu' ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300' : 'bg-zinc-100 dark:bg-zinc-800')}>
                {o.statut === 'recu' ? 'À traiter' : 'Traité'}
              </span>
              <button type="button" className={BOUTON} onClick={() => setApercuId(o.id)}><IconEye size={12} /> Traiter</button>
            </>
          )}
        />
      ) : (
        <div className="divide-y divide-[var(--tblr-border)]">
          {groupes.map(g => (
            <div key={g.id} className="px-4 py-3">
              {syntheseDe(g)}
              {estDeplie(g.id) && detailEntreprise(g)}
            </div>
          ))}
        </div>
      )}
      {analyse && (
        <AnalyseMontantsDialog
          depot={{ id: analyse.id, file_name: analyse.chemin || analyse.nom, lot_id: analyse.lots_ids[0] ?? null }}
          urlAnalyse={`/api/projects/${projectId}/offres-recues/${analyse.document_id}/analyser`}
          lots={lots} lotsOuverts={analyse.lots_ids}
          onClose={() => setAnalyse(null)}
          onUtiliser={async (montant, lotId) => {
            const o = analyse;
            if (!o.entreprise_id || !consultation.entreprises.some(e => e.id === o.entreprise_id)) {
              setErreur("Cette entreprise ne figure pas dans la consultation : ajoutez-la d'abord au tableau « Entreprises consultées ».");
              setAnalyse(null);
              return;
            }
            // Une suggestion confirmée d'un clic : même effet que « Utiliser comme offre de base » d'une remise du portail.
            const suivante = appliquerSaisie(consultation, {
              id: o.id, entreprise_id: o.entreprise_id, lot_id: lotId, received_at: o.recu_le,
              payload: { montant_base: montant, lignes: [] },
            }, { genererId: () => crypto.randomUUID() });
            onChangeConsultation(marquerOffreRecue(suivante as any, o.id, 'traite'));
            setAnalyse(null);
          }}
        />
      )}
      {offreApercu && (
        <ApercuDocumentDialog
          key={offreApercu.id}
          nom={offreApercu.nom} titre={offreApercu.entreprise_nom}
          sousTitre={`${offreApercu.chemin || ''}${offreApercu.archive ? ` · dans ${offreApercu.archive}` : ''} · reçu le ${formaterDate(offreApercu.recu_le)}`.replace(/^ · /, '')}
          charger={async () => octetsDepuisUrl(await resolveSignedUrl(offreApercu.file_url))}
          onOuvrir={() => void ouvrir(offreApercu)}
          onClose={() => setApercuId(null)}
          actions={(
            <>
              {estLisible(offreApercu.nom) && (
                <button type="button" className={BOUTON} onClick={() => { setApercuId(null); setAnalyse(offreApercu); }}><IconSparkles size={12} /> Lire les montants</button>
              )}
              {offreApercu.statut === 'recu' && (
                <button type="button" className={BOUTON} onClick={() => marquerDepuisApercu(offreApercu)}>
                  <IconCheck size={12} /> Marquer comme traité{estPieceAdministrative(offreApercu) ? ' (pièce administrative)' : ''}
                </button>
              )}
            </>
          )}
          navigation={rang >= 0 ? {
            position: `${rang + 1} / ${pieces.length}`,
            precedent: rang > 0 ? () => setApercuId(pieces[rang - 1].id) : undefined,
            suivant: rang < pieces.length - 1 ? () => setApercuId(pieces[rang + 1].id) : undefined,
          } : undefined}
        />
      )}
      {dialog}
    </section>
  );
}
