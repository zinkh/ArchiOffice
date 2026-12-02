// « Dépôts des entreprises » (phase Offres du module ACT) : la zone d'attente où
// arrivent les remises faites depuis les liens personnels. Rien n'est jamais
// appliqué aux offres sans geste explicite : saisie en ligne (aperçu puis
// intégration), bordereau (import du DPGF / BPU), acte d'engagement (lecture du
// formulaire), fichier (montants probables en suggestion) ou simple ouverture.
//
// Lecture : une ligne de synthèse par entreprise (à traiter, hors délai, prochaine action), détail sur demande,
// barre de filtres, anciennes versions repliées sous la dernière, pièces administratives marquées d'un coup.
// Toute la logique de tri est dans `src/lib/depotsSynthese.ts`.
import { useState } from 'react';
import {
  IconAlertTriangle, IconCheck, IconChevronDown, IconDownload, IconEdit, IconEye, IconFileText, IconLoader2, IconLock, IconSettings,
  IconLayoutList, IconSparkles, IconTableImport, IconUpload, IconX,
} from '@tabler/icons-react';
import VueCompacteParLot from './VueCompacteParLot';
import { grouperParLot } from '../../lib/depotsParLot';
import { cn } from '../../lib/utils';
import ApercuDocumentDialog, { octetsDepuisUrl } from '../ApercuDocumentDialog';
import { useConfirmDialog } from '../ui/ConfirmDialog';
import type { DepotRecu, useConsultationDepot } from '../../hooks/useConsultationDepot';
import {
  DEPOT_KIND_LABELS, DEPOT_STATUT_LABELS, DEPOT_TABLEURS, extensionDe, formatOctets, type DepotStatut,
} from '../../lib/consultationDepot';
import { appliquerSaisie, type ConsultationApplicable } from '../../lib/consultationDepotApply';
import type { ResultatImport } from '../../lib/actEngagementApply';
import { euros, formaterDate, formaterDateHeure } from '../../lib/depotAffichage';
import {
  FILTRE_VIDE, filtrerDepots, filtreActif, libelleAction, pieceMarquable, replierVersions, syntheseEntreprise, type FiltreDepots,
} from '../../lib/depotsSynthese';
import {
  ActeLecteur, AnalyseMontantsDialog, BordereauImporter, SaisieApercuDialog,
  libelleLot, type LotLibelle,
} from './DepotIntegration';

type Depot = ReturnType<typeof useConsultationDepot>;

interface Props {
  projectId: string;
  depot: Depot;
  lots: LotLibelle[];
  contacts: Array<{ id: string; siret?: string; company_name?: string; first_name?: string; last_name?: string }>;
  consultation: ConsultationApplicable;
  onChangeConsultation: (next: any) => void;
  onImporterActe: (res: ResultatImport) => void;
  onOpenSettings: () => void;
  /** Ouvre la saisie poste par poste de l'entreprise sur ce lot (le détail de son offre). */
  onSaisirDetail?: (entrepriseId: string, lotId: string) => void;
}

const BOUTON = 'inline-flex items-center gap-1 px-2 py-1 rounded-md text-[0.6875rem] font-bold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 disabled:opacity-50';
const BOUTON_PRIMAIRE = 'inline-flex items-center gap-1 px-2 py-1 rounded-md text-[0.6875rem] font-bold bg-[var(--tblr-primary)] text-white hover:opacity-90 disabled:opacity-50';
const SELECT = 'px-2 py-1 rounded-md text-[0.6875rem] font-semibold bg-[var(--tblr-surface)] border border-[var(--tblr-border)]';

const PILL_STATUT: Record<DepotStatut, string> = {
  recu: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300',
  integre: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300',
  rejete: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300',
  retire: 'bg-zinc-200 text-zinc-600 dark:bg-zinc-700 dark:text-zinc-300',
};

type Dialogue =
  | { type: 'saisie'; depot: DepotRecu }
  | { type: 'analyse'; depot: DepotRecu }
  | { type: 'bordereau'; depot: DepotRecu; fichier: File }
  | { type: 'acte'; depot: DepotRecu; fichier: File };

/** Bascule la présence d'une valeur dans un ensemble, sans toucher à l'original. */
const bascule = <T,>(ensemble: ReadonlySet<T>, valeur: T): Set<T> => {
  const suivant = new Set(ensemble);
  if (suivant.has(valeur)) suivant.delete(valeur); else suivant.add(valeur);
  return suivant;
};

export default function DepotsRecusPanel({ projectId, depot, lots, contacts, consultation, onChangeConsultation, onImporterActe, onOpenSettings, onSaisirDetail }: Props) {
  const { eligibilite, depots, scelle, deadlineAt, loading, aTraiter } = depot;
  const [ouvert, setOuvert] = useState(true);
  // Les remises traitées (intégrées, rejetées, retirées) se masquent au fur et à mesure : seul ce qui reste à faire s'affiche.
  const [afficherTraites, setAfficherTraites] = useState(false);
  const [filtre, setFiltre] = useState<FiltreDepots>(FILTRE_VIDE);
  // Entreprises dont le détail est déplié, anciennes versions dépliées (par identifiant de la dernière version) et sélection.
  const [depliees, setDepliees] = useState<ReadonlySet<string>>(new Set());
  const [versionsDepliees, setVersionsDepliees] = useState<ReadonlySet<string>>(new Set());
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  // Vue compacte : les pièces rangées lot par lot (automatiquement), une ligne chacune.
  const [vueParLot, setVueParLot] = useState(false);
  const [dialogue, setDialogue] = useState<Dialogue | null>(null);
  // Aperçu d'une pièce (identifiant de la remise) : on peut y passer d'une pièce à l'autre et la traiter sur place.
  const [apercuId, setApercuId] = useState<string | null>(null);
  const [occupe, setOccupe] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const { confirm, dialog: dialogueConfirmation } = useConfirmDialog();

  if (loading) return null;

  // Hors éligibilité et sans rien de reçu : une ligne qui dit pourquoi, sans bruit.
  if (!eligibilite?.eligible && depots.length === 0) {
    return (
      <div className="rounded-lg px-4 py-3 text-xs flex items-start gap-2" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-muted)' }}>
        <IconUpload size={14} className="mt-0.5 shrink-0" />
        <span><strong style={{ color: 'var(--tblr-text)' }}>Dépôt en ligne des offres.</strong> {eligibilite?.message || 'Indisponible.'}</span>
      </div>
    );
  }

  const geste = async (id: string, action: () => Promise<void>) => {
    setOccupe(id); setErreur(null);
    try { await action(); } catch (e: any) { setErreur(e?.message || 'Le geste a échoué.'); } finally { setOccupe(null); }
  };

  const lotsOuvertsDe = (d: DepotRecu) => consultation.entreprises.find(e => e.id === d.entreprise_id)?.lots_ids ?? [];
  const entrepriseDe = (d: DepotRecu) => consultation.entreprises.find(e => e.id === d.entreprise_id);

  const comme = (d: DepotRecu) => ({
    id: d.id, entreprise_id: d.entreprise_id, lot_id: d.lot_id, received_at: d.received_at,
    payload: d.payload!, entreprise_nom: d.entreprise_nom,
  });

  const confirmerRejet = (d: DepotRecu) => confirm({
    title: `Rejeter la remise de ${d.entreprise_nom} ?`,
    message: 'Elle ne sera plus proposée à l’intégration. Le fichier reste sur l’espace de stockage du cabinet.',
    confirmLabel: 'Rejeter', cancelLabel: 'Annuler', tone: 'danger',
  });

  const rejeter = (d: DepotRecu) => geste(d.id, async () => {
    if (await confirmerRejet(d)) await depot.marquer(d.id, 'rejeter');
  });

  const preparerFichier = (d: DepotRecu, type: 'bordereau' | 'acte') => geste(d.id, async () => {
    setDialogue({ type, depot: d, fichier: await depot.telecharger(d) });
  });

  // ── Lecture : filtres, entreprises, versions ──────────────────────────────────────────────────────────
  const tousGroupes = Object.values(depots.reduce<Record<string, { id: string; nom: string }>>((acc, d) => {
    acc[d.entreprise_id] ??= { id: d.entreprise_id, nom: d.entreprise_nom };
    return acc;
  }, {})).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
  const lotsDesDepots = lots.filter(l => depots.some(d => d.lot_id === l.id));
  const nbHorsDelai = depots.filter(d => d.hors_delai && d.status === 'recu').length;

  const groupes = Object.values(filtrerDepots(depots, filtre).reduce<Record<string, { id: string; nom: string; lignes: DepotRecu[] }>>((acc, d) => {
    (acc[d.entreprise_id] ??= { id: d.entreprise_id, nom: d.entreprise_nom, lignes: [] }).lignes.push(d);
    return acc;
  }, {})).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));

  const nbTraites = depots.filter(d => d.status !== 'recu').length;
  const lignesVisibles = (lignes: DepotRecu[]) => (afficherTraites ? lignes : lignes.filter(d => d.status === 'recu'));
  const estDeplie = (id: string) => depliees.has(id) || filtre.entrepriseId === id;

  /** Les remises d'une entreprise telles qu'affichées : traitées masquées au besoin, anciennes versions repliées. */
  const repliDe = (lignes: DepotRecu[]) => replierVersions(lignesVisibles(lignes));

  // Aperçu : les pièces qui peuvent s'ouvrir, dans l'ordre de l'écran (entreprise par entreprise). Un pli scellé
  // n'a ni nom ni contenu pour le cabinet, et une saisie en ligne a déjà son propre aperçu d'intégration.
  const apercuPossible = (d: DepotRecu) => !!d.file_name && d.kind !== 'saisie' && !d.scelle;
  const groupesParLot = vueParLot
    ? grouperParLot(groupes.flatMap(g => repliDe(g.lignes).visibles), lots, d => ({ lot_id: d.lot_id, nom: d.file_name, lots_ids: lotsOuvertsDe(d) }))
    : [];
  const piecesApercu = vueParLot
    ? groupesParLot.flatMap(g => g.lignes.map(l => l.piece).filter(apercuPossible))
    : groupes.filter(g => estDeplie(g.id)).flatMap(g => repliDe(g.lignes).visibles.filter(apercuPossible));
  const depotApercu = apercuId ? depots.find(d => d.id === apercuId) ?? null : null;
  const rangApercu = depotApercu ? piecesApercu.findIndex(p => p.id === depotApercu.id) : -1;

  /** La pièce à montrer après avoir traité celle-ci : la suivante, à défaut la précédente. */
  const voisinDe = (id: string) => {
    const i = piecesApercu.findIndex(p => p.id === id);
    return (piecesApercu[i + 1] ?? piecesApercu[i - 1])?.id ?? null;
  };

  const traiterDepuisApercu = async (d: DepotRecu, gesteType: 'integrer' | 'rejeter') => {
    if (gesteType === 'rejeter' && !(await confirmerRejet(d))) return;
    const voisin = voisinDe(d.id);
    setOccupe(d.id); setErreur(null);
    try { await depot.marquer(d.id, gesteType); setApercuId(voisin); }
    catch (e: any) { setErreur(e?.message || 'Le geste a échoué.'); }
    finally { setOccupe(null); }
  };

  /** Ferme l'aperçu puis ouvre l'import voulu : deux fenêtres ne se superposent pas. */
  const depuisApercu = (action: () => void) => { setApercuId(null); action(); };

  // ── Marquage groupé des pièces administratives ────────────────────────────────────────────────────────
  /** Marque d'un coup ces pièces (une seule relecture) et dit combien ont échoué. Seules les marquables partent. */
  const marquerGroupe = (cle: string, ids: string[]) => geste(cle, async () => {
    const marquables = new Set(depots.filter(pieceMarquable).map(d => d.id));
    const aMarquer = ids.filter(id => marquables.has(id));
    if (!aMarquer.length) return;
    const { echecs } = await depot.marquerPlusieurs(aMarquer, 'integrer');
    setSelection(prec => { const suivant = new Set(prec); aMarquer.forEach(id => { if (!echecs.includes(id)) suivant.delete(id); }); return suivant; });
    if (echecs.length) setErreur(`${echecs.length} pièce${echecs.length > 1 ? 's n’ont' : ' n’a'} pas pu être marquée${echecs.length > 1 ? 's' : ''} comme traitée${echecs.length > 1 ? 's' : ''}. Réessayez.`);
  });

  const confirmerMarquage = (g: { nom: string }, ids: string[]) => confirm({
    title: `Marquer ${ids.length} pièce${ids.length > 1 ? 's' : ''} de ${g.nom} comme traitée${ids.length > 1 ? 's' : ''} ?`,
    message: 'Aucune intégration : ces pièces administratives n’entrent dans aucune offre. Les fichiers restent sur l’espace de stockage du cabinet.',
    confirmLabel: 'Marquer comme traité', cancelLabel: 'Annuler',
  });

  const marquerAdministratives = async (g: { id: string; nom: string }) => {
    const ids = depots.filter(d => d.entreprise_id === g.id && pieceMarquable(d)).map(d => d.id);
    if (ids.length && await confirmerMarquage(g, ids)) await marquerGroupe(g.id, ids);
  };

  const marquerSelection = async (g: { id: string; nom: string; lignes: DepotRecu[] }) => {
    const ids = g.lignes.filter(d => selection.has(d.id) && pieceMarquable(d)).map(d => d.id);
    if (ids.length && await confirmerMarquage(g, ids)) await marquerGroupe(g.id, ids);
  };

  const cocherAdministratives = (g: { lignes: DepotRecu[] }) =>
    setSelection(prec => new Set([...prec, ...g.lignes.filter(pieceMarquable).map(d => d.id)]));

  const effacerSelection = (g: { lignes: DepotRecu[] }) =>
    setSelection(prec => { const suivant = new Set(prec); g.lignes.forEach(d => suivant.delete(d.id)); return suivant; });

  // ── Rendu ──────────────────────────────────────────────────────────────────────────────────────────────
  const actionsApercu = (d: DepotRecu) => {
    if (d.status !== 'recu') return <span className="text-[0.6875rem] mr-auto" style={{ color: 'var(--tblr-muted)' }}>{DEPOT_STATUT_LABELS[d.status]}</span>;
    const tableur = d.file_name ? (DEPOT_TABLEURS as string[]).includes(extensionDe(d.file_name)) : false;
    return (
      <>
        {d.kind === 'bordereau' && tableur && (
          <button type="button" className={BOUTON_PRIMAIRE} disabled={occupe === d.id} onClick={() => depuisApercu(() => void preparerFichier(d, 'bordereau'))}>
            <IconTableImport size={12} /> Importer le bordereau
          </button>
        )}
        {d.kind === 'acte' && (
          <button type="button" className={BOUTON_PRIMAIRE} disabled={occupe === d.id} onClick={() => depuisApercu(() => void preparerFichier(d, 'acte'))}>
            <IconFileText size={12} /> Lire l’acte d’engagement
          </button>
        )}
        {d.kind !== 'bordereau' && (
          <button type="button" className={BOUTON} onClick={() => depuisApercu(() => setDialogue({ type: 'analyse', depot: d }))}>
            <IconSparkles size={12} /> Lire les montants
          </button>
        )}
        {d.kind === 'fichier' && (
          <button type="button" className={BOUTON} disabled={occupe === d.id} onClick={() => void traiterDepuisApercu(d, 'integrer')}>
            <IconCheck size={12} /> Marquer comme traité
          </button>
        )}
        <button type="button" className={BOUTON} disabled={occupe === d.id} onClick={() => void traiterDepuisApercu(d, 'rejeter')}>
          <IconX size={12} /> Rejeter
        </button>
      </>
    );
  };

  const resume = (d: DepotRecu) => {
    if (d.scelle) return <span className="inline-flex items-center gap-1.5 italic"><IconLock size={12} /> Pli scellé : contenu masqué</span>;
    if (d.kind === 'saisie' && d.payload) {
      return <>Offre saisie en ligne : <strong>{euros(d.payload.montant_base)}</strong> HT{d.payload.lignes.length ? `, ${d.payload.lignes.length} option(s) ou variante(s)` : ''}</>;
    }
    return <><strong>{d.file_name}</strong>{d.size_bytes ? <span style={{ color: 'var(--tblr-muted)' }}> · {formatOctets(d.size_bytes)}</span> : null}</>;
  };

  /** Une remise : en-tête, résumé et gestes. Une version repliée puis dépliée garde les mêmes gestes (aperçu, ouverture). */
  const ligneDepot = (d: DepotRecu) => {
    const traitable = d.status === 'recu' && !d.scelle;
    const tableur = d.file_name ? (DEPOT_TABLEURS as string[]).includes(extensionDe(d.file_name)) : false;
    const lisible = !!d.file_name && d.kind !== 'saisie';
    return (
      <li key={d.id} className={cn('rounded-md border border-[var(--tblr-border)] p-2.5 text-xs', d.status !== 'recu' && 'opacity-70')}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {pieceMarquable(d) && (
            <input
              type="checkbox" checked={selection.has(d.id)} onChange={() => setSelection(prec => bascule(prec, d.id))}
              aria-label={`Sélectionner ${d.file_name || 'la pièce'} de ${d.entreprise_nom}`}
            />
          )}
          <span className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 font-semibold">{DEPOT_KIND_LABELS[d.kind]}</span>
          <span style={{ color: 'var(--tblr-muted)' }}>{libelleLot(lots, d.lot_id)}</span>
          <span style={{ color: 'var(--tblr-muted)' }}>v{d.version} · {formaterDate(d.received_at)}</span>
          {d.hors_delai && <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-bold bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300"><IconAlertTriangle size={11} /> Hors délai</span>}
          <span className={cn('px-1.5 py-0.5 rounded font-bold', PILL_STATUT[d.status])}>{DEPOT_STATUT_LABELS[d.status]}</span>
        </div>
        <p className="mt-1.5 break-words">{resume(d)}</p>
        {d.note && !d.scelle && <p className="mt-1" style={{ color: 'var(--tblr-muted)' }}>Note : {d.note}</p>}

        {traitable && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {d.kind === 'saisie' && (
              <button type="button" className={BOUTON_PRIMAIRE} disabled={occupe === d.id} onClick={() => setDialogue({ type: 'saisie', depot: d })}>
                <IconCheck size={12} /> Aperçu et intégration
              </button>
            )}
            {d.kind === 'bordereau' && tableur && (
              <button type="button" className={BOUTON_PRIMAIRE} disabled={occupe === d.id} onClick={() => preparerFichier(d, 'bordereau')}>
                {occupe === d.id ? <IconLoader2 size={12} className="animate-spin" /> : <IconTableImport size={12} />} Importer le bordereau
              </button>
            )}
            {d.kind === 'acte' && (
              <button type="button" className={BOUTON_PRIMAIRE} disabled={occupe === d.id} onClick={() => preparerFichier(d, 'acte')}>
                {occupe === d.id ? <IconLoader2 size={12} className="animate-spin" /> : <IconFileText size={12} />} Lire l’acte d’engagement
              </button>
            )}
            {lisible && apercuPossible(d) && (
              <button type="button" className={BOUTON} onClick={() => setApercuId(d.id)} title="Voir le contenu du fichier sans le télécharger">
                <IconEye size={12} /> Aperçu
              </button>
            )}
            {lisible && (
              <button type="button" className={BOUTON} disabled={occupe === d.id} onClick={() => geste(d.id, () => depot.ouvrir(d.id))}>
                <IconDownload size={12} /> Ouvrir
              </button>
            )}
            {lisible && d.kind !== 'bordereau' && (
              <button type="button" className={BOUTON} onClick={() => setDialogue({ type: 'analyse', depot: d })}>
                <IconSparkles size={12} /> Lire les montants
              </button>
            )}
            {d.kind === 'fichier' && (
              <button type="button" className={BOUTON} disabled={occupe === d.id} onClick={() => geste(d.id, () => depot.marquer(d.id, 'integrer'))}>
                <IconCheck size={12} /> Marquer comme traité
              </button>
            )}
            <button type="button" className={BOUTON} disabled={occupe === d.id} onClick={() => rejeter(d)}>
              <IconX size={12} /> Rejeter
            </button>
          </div>
        )}
        {d.status !== 'recu' && !d.scelle && lisible && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {apercuPossible(d) && <button type="button" className={BOUTON} onClick={() => setApercuId(d.id)}><IconEye size={12} /> Aperçu</button>}
            <button type="button" className={BOUTON} disabled={occupe === d.id} onClick={() => geste(d.id, () => depot.ouvrir(d.id))}><IconDownload size={12} /> Ouvrir</button>
          </div>
        )}
      </li>
    );
  };

  /** Détail d'une entreprise : saisie du détail par lot, pièces, anciennes versions repliées. */
  const detailEntreprise = (g: { id: string; nom: string; lignes: DepotRecu[] }) => {
    const { visibles, anterieures } = repliDe(g.lignes);
    const nbMarquables = g.lignes.filter(pieceMarquable).length;
    const nbSelectionnees = g.lignes.filter(d => selection.has(d.id) && pieceMarquable(d)).length;
    return (
      <div className="mt-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {onSaisirDetail && [...new Set(g.lignes.map(d => d.lot_id).filter((x): x is string => !!x))].map(lotId => (
            <button
              key={lotId} type="button" className={BOUTON} onClick={() => onSaisirDetail(g.id, lotId)}
              title={`Saisir le détail de l’offre de ${g.nom} sur ce lot, poste par poste`}
            >
              <IconEdit size={12} /> Saisir le détail{g.lignes.some(d => d.lot_id && d.lot_id !== lotId) ? ` (${libelleLot(lots, lotId)})` : ''}
            </button>
          ))}
          {nbMarquables > 1 && nbSelectionnees === 0 && (
            <button type="button" className={BOUTON} onClick={() => cocherAdministratives(g)}>Cocher les pièces administratives</button>
          )}
          {nbSelectionnees > 0 && (
            <>
              <button type="button" className={BOUTON_PRIMAIRE} disabled={occupe === g.id} onClick={() => void marquerSelection(g)}>
                <IconCheck size={12} /> Marquer {nbSelectionnees} comme traitée{nbSelectionnees > 1 ? 's' : ''}
              </button>
              <button type="button" className={BOUTON} onClick={() => effacerSelection(g)}>Effacer la sélection</button>
            </>
          )}
        </div>
        {visibles.length === 0 && (
          <p className="mt-1 flex items-center gap-1.5 text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}>
            <IconCheck size={12} /> {g.lignes.length} remise{g.lignes.length > 1 ? 's' : ''} traitée{g.lignes.length > 1 ? 's' : ''}
          </p>
        )}
        <ul className="mt-2 space-y-2">
          {visibles.map(d => {
            const anciennes = anterieures.get(d.id) ?? [];
            const ouvertes = versionsDepliees.has(d.id);
            return (
              <div key={d.id}>
                {ligneDepot(d)}
                {anciennes.length > 0 && (
                  <div className="mt-1 ml-3">
                    <button
                      type="button" className="inline-flex items-center gap-1 text-[0.6875rem] font-semibold" style={{ color: 'var(--tblr-muted)' }}
                      aria-expanded={ouvertes} onClick={() => setVersionsDepliees(prec => bascule(prec, d.id))}
                    >
                      <IconChevronDown size={12} className={cn('transition-transform', !ouvertes && '-rotate-90')} />
                      {anciennes.length} version{anciennes.length > 1 ? 's' : ''} précédente{anciennes.length > 1 ? 's' : ''}
                    </button>
                    {ouvertes && <ul className="mt-1 space-y-2">{anciennes.map(ligneDepot)}</ul>}
                  </div>
                )}
              </div>
            );
          })}
        </ul>
      </div>
    );
  };

  /** La ligne de synthèse d'une entreprise : où elle en est et ce qu'il y a à faire ensuite. */
  const syntheseDe = (g: { id: string; nom: string; lignes: DepotRecu[] }) => {
    // Le bilan porte sur TOUTES les remises de l'entreprise, pas sur ce que les filtres laissent voir.
    const s = syntheseEntreprise(depots.filter(d => d.entreprise_id === g.id));
    const deplie = estDeplie(g.id);
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <button
          type="button" aria-expanded={deplie} className="flex items-center gap-1.5 text-left"
          onClick={() => setDepliees(prec => bascule(prec, g.id))}
        >
          <IconChevronDown size={14} className={cn('shrink-0 transition-transform', !deplie && '-rotate-90')} />
          <span className="text-sm font-bold" style={{ color: 'var(--tblr-text)' }}>{g.nom}</span>
        </button>
        {s.aTraiter > 0
          ? <span className="px-1.5 py-0.5 rounded text-[0.6875rem] font-bold bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">{s.aTraiter} à traiter</span>
          : <span className="inline-flex items-center gap-1 text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}><IconCheck size={12} /> Tout est traité</span>}
        {s.horsDelai > 0 && (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[0.6875rem] font-bold bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300">
            <IconAlertTriangle size={11} /> {s.horsDelai} hors délai
          </span>
        )}
        {s.aTraiter > 0 && <span className="text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}>{libelleAction(s.action)}</span>}
        {s.action.type === 'administratives' && (
          <button type="button" className={BOUTON_PRIMAIRE} disabled={occupe === g.id} onClick={() => void marquerAdministratives(g)}>
            {occupe === g.id ? <IconLoader2 size={12} className="animate-spin" /> : <IconCheck size={12} />} Tout marquer comme traité
          </button>
        )}
        {s.action.type !== 'administratives' && s.action.type !== 'rien' && s.action.type !== 'scelle' && !deplie && (
          <button type="button" className={BOUTON} onClick={() => setDepliees(prec => new Set(prec).add(g.id))}>Voir le détail</button>
        )}
      </div>
    );
  };

  return (
    <section
      className="rounded-lg overflow-hidden"
      style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}
      aria-label="Dépôts des entreprises"
    >
      <div className="p-4 flex flex-wrap items-start justify-between gap-3" style={ouvert ? { borderBottom: '1px solid var(--tblr-border)' } : undefined}>
        <div>
          <h3 className="text-sm font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-text)' }}>
            <button type="button" aria-expanded={ouvert} onClick={() => setOuvert(o => !o)} className="flex items-center gap-2 text-left uppercase tracking-wider">
              <IconChevronDown size={16} className={cn('shrink-0 transition-transform', !ouvert && '-rotate-90')} />
              <IconUpload size={15} /> Dépôts des entreprises
              {aTraiter > 0 && <span className="px-2 py-0.5 rounded-full text-[0.6875rem] bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">{aTraiter} à traiter</span>}
            </button>
          </h3>
          <p className="text-[0.6875rem] mt-1" style={{ color: 'var(--tblr-muted)' }}>
            Remises faites depuis les liens personnels{eligibilite?.stockage ? `, déposées sur ${eligibilite.stockage.nom || 'l’espace de stockage du cabinet'}` : ''}.
            {deadlineAt ? ` Date limite : ${formaterDateHeure(deadlineAt)}.` : ' Aucune date limite fixée.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {nbTraites > 0 && (
            <button type="button" className={BOUTON} aria-pressed={afficherTraites} onClick={() => setAfficherTraites(v => !v)}>
              {afficherTraites ? 'Masquer les traités' : `Afficher les ${nbTraites} traités`}
            </button>
          )}
          <button type="button" className={BOUTON} onClick={onOpenSettings}><IconSettings size={13} /> Réglages du dépôt</button>
        </div>
      </div>

      {ouvert && scelle && (
        <div className="px-4 py-2.5 text-xs flex items-start gap-2 bg-amber-50 dark:bg-amber-900/10 text-amber-900 dark:text-amber-200" role="status">
          <IconLock size={14} className="mt-0.5 shrink-0" />
          <span>Plis scellés jusqu’au {formaterDateHeure(deadlineAt)} : vous voyez qu’une remise existe, pas son contenu. Elle ne peut être ni ouverte, ni intégrée avant cette échéance.</span>
        </div>
      )}

      {ouvert && depots.length > 0 && (
        <div className="px-4 py-2.5 flex flex-wrap items-center gap-2" style={{ borderBottom: '1px solid var(--tblr-border)' }} role="group" aria-label="Filtres des dépôts">
          <button type="button" className={filtre.aTraiter ? BOUTON_PRIMAIRE : BOUTON} aria-pressed={filtre.aTraiter} onClick={() => setFiltre(f => ({ ...f, aTraiter: !f.aTraiter }))}>
            À traiter{aTraiter > 0 ? ` (${aTraiter})` : ''}
          </button>
          <button
            type="button" className={filtre.horsDelai ? BOUTON_PRIMAIRE : BOUTON} aria-pressed={filtre.horsDelai}
            onClick={() => setFiltre(f => ({ ...f, horsDelai: !f.horsDelai }))}
          >
            Hors délai{nbHorsDelai > 0 ? ` (${nbHorsDelai})` : ''}
          </button>
          {lotsDesDepots.length > 0 && (
            <select className={SELECT} aria-label="Filtrer par lot" value={filtre.lotId} onChange={e => setFiltre(f => ({ ...f, lotId: e.target.value }))}>
              <option value="">Tous les lots</option>
              {lotsDesDepots.map(l => <option key={l.id} value={l.id}>Lot {l.lot_number} : {l.lot_title}</option>)}
            </select>
          )}
          {tousGroupes.length > 1 && (
            <select className={SELECT} aria-label="Filtrer par entreprise" value={filtre.entrepriseId} onChange={e => setFiltre(f => ({ ...f, entrepriseId: e.target.value }))}>
              <option value="">Toutes les entreprises</option>
              {tousGroupes.map(g => <option key={g.id} value={g.id}>{g.nom}</option>)}
            </select>
          )}
          {filtreActif(filtre) && <button type="button" className={BOUTON} onClick={() => setFiltre(FILTRE_VIDE)}>Réinitialiser</button>}
          <button
            type="button" className={vueParLot ? BOUTON_PRIMAIRE : BOUTON} aria-pressed={vueParLot} onClick={() => setVueParLot(v => !v)}
            title="Range les pièces lot par lot d’après le lot déclaré, le nom du fichier ou le lot de l’entreprise"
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
      )}
      {erreur && <p role="alert" className="px-4 py-2 text-xs text-red-600 dark:text-red-400">{erreur}</p>}

      {!ouvert ? null : depots.length === 0 ? (
        <p className="px-4 py-6 text-center text-xs italic" style={{ color: 'var(--tblr-muted)' }}>
          Aucune remise pour l’instant. Invitez une entreprise depuis le tableau « Entreprises consultées » (phase Préparation).
        </p>
      ) : groupes.length === 0 ? (
        <p className="px-4 py-6 text-center text-xs italic" style={{ color: 'var(--tblr-muted)' }}>
          Aucune remise ne correspond à ces filtres.
        </p>
      ) : vueParLot ? (
        <VueCompacteParLot
          groupes={groupesParLot} cle={d => d.id}
          ligne={d => (
            <>
              <strong className="min-w-[9rem]">{d.entreprise_nom}</strong>
              <span className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 font-semibold">{DEPOT_KIND_LABELS[d.kind]}</span>
              <span className="min-w-0 flex-1 truncate">{d.scelle ? 'Pli scellé' : d.file_name || (d.payload ? `Offre saisie : ${euros(d.payload.montant_base)} HT` : '')}</span>
              <span style={{ color: 'var(--tblr-muted)' }}>v{d.version} · {formaterDate(d.received_at)}</span>
              {d.hors_delai && <span className="px-1.5 py-0.5 rounded font-bold bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300">Hors délai</span>}
              <span className={cn('px-1.5 py-0.5 rounded font-bold', PILL_STATUT[d.status])}>{DEPOT_STATUT_LABELS[d.status]}</span>
              {d.status === 'recu' && !d.scelle && (
                d.kind === 'saisie'
                  ? <button type="button" className={BOUTON_PRIMAIRE} onClick={() => setDialogue({ type: 'saisie', depot: d })}><IconCheck size={12} /> Intégrer</button>
                  : apercuPossible(d) && <button type="button" className={BOUTON} onClick={() => setApercuId(d.id)}><IconEye size={12} /> Traiter</button>
              )}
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

      {dialogue?.type === 'saisie' && dialogue.depot.payload && (
        <SaisieApercuDialog
          consultation={consultation} lots={lots}
          depot={comme(dialogue.depot)}
          onClose={() => setDialogue(null)}
          onConfirm={async () => {
            onChangeConsultation(appliquerSaisie(consultation, comme(dialogue.depot), { genererId: () => crypto.randomUUID() }));
            await depot.marquer(dialogue.depot.id, 'integrer');
            setDialogue(null);
          }}
        />
      )}

      {dialogue?.type === 'bordereau' && (
        <BordereauImporter
          projectId={projectId} depot={dialogue.depot} fichier={dialogue.fichier}
          // Lot de la remise ; à défaut, les lots que l'entreprise peut viser.
          lotsProjetIds={dialogue.depot.lot_id ? [dialogue.depot.lot_id] : lotsOuvertsDe(dialogue.depot)}
          onClose={() => setDialogue(null)}
          onDone={async () => { await depot.marquer(dialogue.depot.id, 'integrer'); setDialogue(null); }}
        />
      )}

      {dialogue?.type === 'acte' && (
        <ActeLecteur
          fichier={dialogue.fichier} lots={lots} contacts={contacts} consultation={consultation}
          onClose={() => setDialogue(null)}
          onImporter={async res => { onImporterActe(res); await depot.marquer(dialogue.depot.id, 'integrer'); setDialogue(null); }}
        />
      )}

      {dialogue?.type === 'analyse' && (
        <AnalyseMontantsDialog
          depot={dialogue.depot} lots={lots} lotsOuverts={lotsOuvertsDe(dialogue.depot)}
          onClose={() => setDialogue(null)}
          onUtiliser={async (montant, lotId) => {
            const entreprise = entrepriseDe(dialogue.depot);
            if (!entreprise) { setErreur('Cette entreprise n’est plus dans la consultation.'); setDialogue(null); return; }
            onChangeConsultation(appliquerSaisie(consultation, {
              id: dialogue.depot.id, entreprise_id: dialogue.depot.entreprise_id, lot_id: lotId,
              received_at: dialogue.depot.received_at, payload: { montant_base: montant, lignes: [] },
            }, { genererId: () => crypto.randomUUID() }));
            await depot.marquer(dialogue.depot.id, 'integrer');
            setDialogue(null);
          }}
        />
      )}
      {depotApercu && apercuPossible(depotApercu) && (
        <ApercuDocumentDialog
          key={depotApercu.id}
          nom={depotApercu.file_name || 'document'} mime={depotApercu.mime_type}
          titre={depotApercu.entreprise_nom}
          sousTitre={`${DEPOT_KIND_LABELS[depotApercu.kind]} · ${libelleLot(lots, depotApercu.lot_id)} · v${depotApercu.version}${depotApercu.hors_delai ? ' · hors délai' : ''}`}
          charger={async () => octetsDepuisUrl(await depot.urlFichier(depotApercu.id))}
          onOuvrir={() => void geste(depotApercu.id, () => depot.ouvrir(depotApercu.id))}
          onClose={() => setApercuId(null)}
          actions={actionsApercu(depotApercu)}
          navigation={rangApercu >= 0 ? {
            position: `${rangApercu + 1} / ${piecesApercu.length}`,
            precedent: rangApercu > 0 ? () => setApercuId(piecesApercu[rangApercu - 1].id) : undefined,
            suivant: rangApercu < piecesApercu.length - 1 ? () => setApercuId(piecesApercu[rangApercu + 1].id) : undefined,
          } : undefined}
        />
      )}
      {dialogueConfirmation}
    </section>
  );
}
