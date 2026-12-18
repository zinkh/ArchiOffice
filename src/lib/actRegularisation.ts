// ── Régularisation d'une offre irrégulière (module ACT, F3) ──────────────────────────────────────────────
// Quand une offre est signalée irrégulière (incomplète, pièce hors délai...), l'architecte peut inviter l'entreprise à la
// RÉGULARISER. Il faut alors distinguer, et garder la trace de, deux gestes qui n'ont pas la même portée :
//
//  - la RÉGULARISATION compense un manque : un poste laissé sans prix, une pièce absente. Elle n'ajoute que ce qui
//    manquait et ne touche à rien de ce que l'entreprise avait déjà remis ;
//  - la MODIFICATION change un élément remis (un prix, un total, une quantité) : ce n'est plus une régularisation, c'est
//    une offre nouvelle ou une négociation, qui ne se range pas sous ce nom et que l'assistant refuse comme telle.
//
// Cette logique est PURE : elle classe un changement à partir de l'état avant et après, et n'écrit rien. Les demandes et
// leur historique sont enregistrés par `server/routes/actRegularisations.ts` (table `act_regularisations`). Le texte
// juridique n'est jamais tranché ici : l'outil aide à ne pas ranger une modification de prix sous le nom d'une
// régularisation, la décision reste celle de l'architecte, motivée par écrit.
import type { CodeIrregularite } from './actRegularite';

export type TypeDemande = 'regularisation' | 'modification';
export type StatutRegularisation = 'demandee' | 'recue' | 'acceptee' | 'refusee';

export const LIBELLES_STATUT: Record<StatutRegularisation, string> = {
  demandee: 'Demandée',
  recue: 'Réponse reçue',
  acceptee: 'Acceptée',
  refusee: 'Refusée',
};

export const LIBELLES_TYPE: Record<TypeDemande, string> = {
  regularisation: 'Régularisation',
  modification: 'Modification',
};

/**
 * Signalements qu'une régularisation peut lever. Un non titulaire ou une offre hors secteur ne se « régularise » pas :
 * la qualité de titulaire et le secteur ne sont pas des éléments que l'entreprise complète après coup.
 */
const REGULARISABLES: ReadonlySet<CodeIrregularite> = new Set<CodeIrregularite>(['incomplete', 'tardive', 'autre']);

export const estRegularisable = (code: CodeIrregularite): boolean => REGULARISABLES.has(code);

/** Statuts qui ne bougent plus : une demande acceptée ou refusée est une décision, jamais rouverte. */
export const estTerminee = (s: StatutRegularisation): boolean => s === 'acceptee' || s === 'refusee';

/** Transitions permises : demandée, réponse reçue, puis décision. On peut décider sans réponse (refus faute de réponse). */
export function transitionPermise(de: StatutRegularisation, vers: StatutRegularisation): boolean {
  if (estTerminee(de)) return false;
  if (de === 'demandee') return vers === 'recue' || vers === 'refusee' || vers === 'acceptee';
  return vers === 'acceptee' || vers === 'refusee';
}

// ── Classement d'un changement ───────────────────────────────────────────────────────────────────────

/** Ce que l'entreprise a remis : un total, des prix par poste, des pièces fournies. */
export interface ElementsOffre {
  montant_base?: number;
  /** Prix unitaire par article : un nombre, `null` pour mémoire, absent (`undefined`) non chiffré. */
  prix?: Record<string, number | null | undefined>;
  pieces?: string[];
}

export interface ChangementPrix {
  id: string;
  avant: number | null;
  apres: number | null;
}

export interface ClassementChangement {
  type: TypeDemande;
  /** Postes qui étaient sans réponse et qui sont maintenant chiffrés ou « pour mémoire ». */
  postesAjoutes: string[];
  piecesAjoutees: string[];
  /** Éléments déjà remis qui ont changé : prix modifié ou retiré. Non vide = modification. */
  prixModifies: ChangementPrix[];
  piecesRetirees: string[];
  /** Le total saisi a changé alors qu'il était déjà renseigné (offre saisie au total). */
  totalModifie: { avant: number; apres: number } | null;
  /** Rien n'a changé. */
  vide: boolean;
}

const memePrix = (a: number | null | undefined, b: number | null | undefined) =>
  a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-9);

/**
 * Classe le passage de l'état « avant » à l'état « après » de l'offre :
 *  - uniquement des ajouts (poste auparavant sans réponse, pièce nouvelle) : régularisation ;
 *  - dès qu'un élément déjà remis change ou disparaît : modification ;
 *  - le total saisi d'une offre qui en avait un déjà ne se « régularise » pas : modification.
 */
export function classerChangement(avant: ElementsOffre, apres: ElementsOffre): ClassementChangement {
  const postesAjoutes: string[] = [];
  const prixModifies: ChangementPrix[] = [];
  const pa = avant.prix ?? {};
  const pb = apres.prix ?? {};
  for (const id of new Set([...Object.keys(pa), ...Object.keys(pb)])) {
    const a = pa[id];
    const b = pb[id];
    if (memePrix(a, b)) continue;
    if (a === undefined) { postesAjoutes.push(id); continue; }
    prixModifies.push({ id, avant: a ?? null, apres: b ?? null });
  }
  const sa = new Set(avant.pieces ?? []);
  const sb = new Set(apres.pieces ?? []);
  const piecesAjoutees = [...sb].filter(p => !sa.has(p));
  const piecesRetirees = [...sa].filter(p => !sb.has(p));
  const totalModifie = typeof avant.montant_base === 'number' && avant.montant_base > 0
    && typeof apres.montant_base === 'number' && !memePrix(avant.montant_base, apres.montant_base)
    ? { avant: avant.montant_base, apres: apres.montant_base }
    : null;
  const vide = !postesAjoutes.length && !piecesAjoutees.length && !prixModifies.length && !piecesRetirees.length && !totalModifie;
  const modification = prixModifies.length > 0 || piecesRetirees.length > 0 || totalModifie !== null;
  return {
    type: modification ? 'modification' : 'regularisation',
    postesAjoutes, piecesAjoutees, prixModifies, piecesRetirees, totalModifie, vide,
  };
}

export interface Verdict {
  ok: boolean;
  /** Raison du refus ou point d'attention, en clair. */
  message: string;
}

/**
 * Peut-on ranger ce changement sous « régularisation » pour ce signalement ? Refuse un signalement qui ne se régularise
 * pas, un changement vide, et toute modification d'un élément déjà remis (à traiter en négociation, pas ici).
 */
export function verifierRegularisation(code: CodeIrregularite, c: ClassementChangement): Verdict {
  if (!estRegularisable(code)) {
    return { ok: false, message: 'Ce signalement ne se régularise pas : la qualité de titulaire et le secteur ne se complètent pas après la remise.' };
  }
  if (c.vide) return { ok: false, message: "Aucun changement : rien n'a été ajouté à l'offre." };
  if (c.type === 'modification') {
    const quoi = [
      c.prixModifies.length ? `${c.prixModifies.length} prix déjà remis modifié${c.prixModifies.length > 1 ? 's' : ''}` : '',
      c.totalModifie ? 'total remis modifié' : '',
      c.piecesRetirees.length ? `${c.piecesRetirees.length} pièce${c.piecesRetirees.length > 1 ? 's' : ''} retirée${c.piecesRetirees.length > 1 ? 's' : ''}` : '',
    ].filter(Boolean).join(', ');
    return { ok: false, message: `Ce n'est pas une régularisation mais une modification de l'offre (${quoi}) : elle relève de la négociation, pas de la régularisation.` };
  }
  return { ok: true, message: 'Régularisation : seuls des éléments manquants ont été ajoutés.' };
}

// ── Historique et section du RAO ────────────────────────────────────────────────────────────────────

export interface DemandeRegularisation {
  id: string;
  lot_id?: string | null;
  entreprise_id?: string | null;
  type: TypeDemande;
  signalement_code: CodeIrregularite | string;
  objet?: string | null;
  motif: string;
  statut: StatutRegularisation;
  demandee_le: string;
  delai_le?: string | null;
  reponse_le?: string | null;
  decision_motif?: string | null;
  decide_par?: string | null;
  decide_le?: string | null;
  demande_par?: string | null;
}

export interface LigneRegularisationRao {
  lot_id?: string | null;
  entreprise_id?: string | null;
  titre: string;
  detail: string;
}

const jour = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' });
};

/** Lignes de la section « Régularisations » du RAO : une par demande, de la plus ancienne à la plus récente. */
export function sectionRegularisationsRao(demandes: DemandeRegularisation[]): LigneRegularisationRao[] {
  return [...demandes]
    .sort((a, b) => a.demandee_le.localeCompare(b.demandee_le))
    .map(d => {
      const morceaux = [
        `${LIBELLES_TYPE[d.type]} demandée le ${jour(d.demandee_le)}${d.demande_par ? ` par ${d.demande_par}` : ''} : ${d.motif}`,
        d.delai_le ? `Délai accordé jusqu'au ${jour(d.delai_le)}.` : '',
        d.reponse_le ? `Réponse reçue le ${jour(d.reponse_le)}.` : (d.statut === 'demandee' ? 'Aucune réponse reçue à ce jour.' : ''),
        d.statut === 'acceptee' || d.statut === 'refusee'
          ? `${LIBELLES_STATUT[d.statut]} le ${jour(d.decide_le)}${d.decide_par ? ` par ${d.decide_par}` : ''}${d.decision_motif ? ` : ${d.decision_motif}` : ''}.`
          : `Statut : ${LIBELLES_STATUT[d.statut].toLowerCase()}.`,
      ].filter(Boolean);
      return { lot_id: d.lot_id, entreprise_id: d.entreprise_id, titre: d.objet || LIBELLES_TYPE[d.type], detail: morceaux.join(' ') };
    });
}
