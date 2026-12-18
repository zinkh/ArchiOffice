// ── Date limite de remise et horodatage des pièces d'une offre (module ACT) ─────────────────────────────
// Chaque pièce d'une offre (acte d'engagement, DPGF, mémoire technique, pièces administratives) porte sa date de
// dépôt et sa date de signature. Comparée à la date et à l'heure limites du règlement de consultation
// (`consultation.marche.rc_date_limite` + `rc_heure_limite`, heure de Paris), une pièce hors délai est BLOQUÉE :
// l'offre est signalée « pièce hors délai » (`actRegularite.ts`) et n'entre pas dans l'analyse, sauf décision écrite
// de l'architecte (auteur, date, motif) enregistrée au journal et reprise dans le RAO.
//
// Aucune migration : `Offre.pieces` est un champ jsonb de la consultation.

import { MOTIF_MIN, motifValide, type Irregularite } from './actRegularite';

export const FUSEAU_CONSULTATION = 'Europe/Paris';

export type TypePieceOffre = 'acte_engagement' | 'dpgf' | 'memoire_technique' | 'pieces_administratives' | 'autre';

export const LIBELLES_PIECE_OFFRE: Record<TypePieceOffre, string> = {
  acte_engagement: "Acte d'engagement",
  dpgf: 'DPGF',
  memoire_technique: 'Mémoire technique',
  pieces_administratives: 'Pièces administratives',
  autre: 'Autre pièce',
};

export const TYPES_PIECE_OFFRE = Object.keys(LIBELLES_PIECE_OFFRE) as TypePieceOffre[];

export interface DecisionTardive {
  /** `acceptee` : la pièce entre dans l'analyse malgré son retard. `refusee` : elle reste bloquée (décision tracée). */
  decision: 'acceptee' | 'refusee';
  motif: string;
  /** Auteur et date donnés par le serveur à l'enregistrement de la décision au journal. */
  par: string;
  le: string;
}

export interface PieceOffre {
  id: string;
  type: TypePieceOffre;
  /** Intitulé libre (« DPGF lot 5 indice B »). */
  libelle?: string;
  /** Instant de dépôt : ISO complet, ou AAAA-MM-JJ quand l'heure n'est pas connue. */
  depose_le?: string;
  /** Date de signature : AAAA-MM-JJ ou ISO complet. */
  signe_le?: string;
  /** Origine de la date de dépôt : saisie, ou reprise d'une remise reçue sur l'espace de dépôt. */
  source_depot?: 'saisie' | 'espace_depot';
  decision_tardive?: DecisionTardive;
}

export type EtatPiece = 'dans_les_delais' | 'tardive' | 'a_verifier' | 'sans_date' | 'sans_limite';

// ── Calcul des instants (heure de Paris, changement d'heure compris) ─────────────────────────────────

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const HEURE_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/** Décalage de Paris par rapport à UTC, en minutes, à un instant donné. */
function decalageParis(instant: Date): number {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: FUSEAU_CONSULTATION, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const p = Object.fromEntries(f.formatToParts(instant).map(x => [x.type, x.value]));
  const commeUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((commeUtc - Math.floor(instant.getTime() / 1000) * 1000) / 60000);
}

/** Instant (UTC) correspondant à une date et une heure LOCALES de Paris. */
export function instantParis(date: string, heure = '00:00'): Date | null {
  const d = DATE_RE.exec(date);
  const h = HEURE_RE.exec(heure);
  if (!d || !h) return null;
  const [annee, mois, jour] = [+d[1], +d[2], +d[3]];
  const naif = Date.UTC(annee, mois - 1, jour, +h[1], +h[2]);
  const controle = new Date(naif);
  if (controle.getUTCMonth() !== mois - 1 || controle.getUTCDate() !== jour) return null; // 31 février, etc.
  // Deux passes : le décalage dépend de l'instant lui-même (nuit du changement d'heure).
  let instant = new Date(naif - decalageParis(new Date(naif)) * 60000);
  instant = new Date(naif - decalageParis(instant) * 60000);
  return instant;
}

/**
 * Instant limite de remise. Sans heure, la limite est la FIN de la journée (23 h 59 de Paris) : on ne bloque pas une
 * pièce déposée le jour dit sur une heure que le règlement n'a pas donnée ; l'écran le signale.
 */
export function instantLimite(dateLimite?: string | null, heureLimite?: string | null): { instant: Date; heureConnue: boolean } | null {
  if (!dateLimite) return null;
  const heureConnue = !!heureLimite && HEURE_RE.test(heureLimite.trim());
  const instant = instantParis(dateLimite.trim(), heureConnue ? heureLimite!.trim() : '23:59');
  return instant ? { instant, heureConnue } : null;
}

/** Instant d'un dépôt : ISO complet, ou null pour une date seule (voir `estDateSeule`). */
export function instantDepot(valeur?: string | null): Date | null {
  if (!valeur || DATE_RE.test(valeur.trim())) return null;
  const d = new Date(valeur);
  return Number.isNaN(d.getTime()) ? null : d;
}

export const estDateSeule = (valeur?: string | null): boolean => !!valeur && DATE_RE.test(valeur.trim());

/** Jour (AAAA-MM-JJ) d'un instant, à Paris. */
export function jourParis(instant: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: FUSEAU_CONSULTATION }).format(instant);
}

// ── Contrôle d'une pièce ─────────────────────────────────────────────────────────────────────────────────

export interface LimiteRemise { date?: string | null; heure?: string | null }

export interface ControlePiece {
  etat: EtatPiece;
  /** Retard en minutes (positif) quand la pièce est tardive. */
  retardMinutes?: number;
  /** Phrase prête à afficher ou à reprendre dans un motif. */
  message: string;
  /** Raison du blocage : dépôt après la limite, ou signature postérieure à la limite. */
  cause?: 'depot' | 'signature';
}

/** Une date seule vaut tout le jour : le retard n'est certain que si elle tombe APRÈS le jour de la limite. */
function comparer(valeur: string, limite: Date, jourLimite: string): 'avant' | 'apres' | 'meme_jour_sans_heure' {
  if (estDateSeule(valeur)) {
    const jour = valeur.trim();
    if (jour < jourLimite) return 'avant';
    if (jour > jourLimite) return 'apres';
    return 'meme_jour_sans_heure';
  }
  const instant = new Date(valeur);
  return instant.getTime() > limite.getTime() ? 'apres' : 'avant';
}

export function formaterInstant(instant: Date): string {
  return instant.toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short', timeZone: FUSEAU_CONSULTATION });
}

export function controlerPiece(piece: Pick<PieceOffre, 'depose_le' | 'signe_le'>, limite: LimiteRemise): ControlePiece {
  const lim = instantLimite(limite.date, limite.heure);
  if (!lim) return { etat: 'sans_limite', message: 'Date limite de remise non renseignée dans le règlement de consultation.' };
  const jourLimite = jourParis(lim.instant);
  const libelleLimite = lim.heureConnue ? formaterInstant(lim.instant) : `${jourLimite} (heure non précisée, fin de journée retenue)`;

  if (piece.depose_le) {
    const c = comparer(piece.depose_le, lim.instant, jourLimite);
    if (c === 'apres') {
      const depot = instantDepot(piece.depose_le);
      const retard = depot ? Math.max(1, Math.round((depot.getTime() - lim.instant.getTime()) / 60000)) : undefined;
      return {
        etat: 'tardive', cause: 'depot', retardMinutes: retard,
        message: `Déposée le ${depot ? formaterInstant(depot) : piece.depose_le}, après la date limite du ${libelleLimite}.`,
      };
    }
    if (c === 'meme_jour_sans_heure') {
      return { etat: 'a_verifier', message: `Déposée le jour de la date limite sans heure : précisez l'heure de dépôt (limite : ${libelleLimite}).` };
    }
  }
  if (piece.signe_le) {
    const c = comparer(piece.signe_le, lim.instant, jourLimite);
    if (c === 'apres') {
      return { etat: 'tardive', cause: 'signature', message: `Signée le ${piece.signe_le}, après la date limite du ${libelleLimite}.` };
    }
  }
  if (!piece.depose_le) {
    return { etat: 'sans_date', message: 'Date de dépôt non renseignée : le respect du délai ne peut pas être contrôlé.' };
  }
  return { etat: 'dans_les_delais', message: `Déposée dans les délais (limite : ${libelleLimite}).` };
}

/** Une pièce tardive reste bloquée tant qu'aucune décision d'acceptation motivée n'a été enregistrée. */
export function pieceBloquee(piece: PieceOffre, limite: LimiteRemise): boolean {
  if (controlerPiece(piece, limite).etat !== 'tardive') return false;
  return piece.decision_tardive?.decision !== 'acceptee';
}

// ── Décision motivée ─────────────────────────────────────────────────────────────────────────────────────

/** Pose la décision (déjà journalisée par le serveur, qui fournit auteur et date). Refuse un motif trop court. */
export function decider(piece: PieceOffre, decision: DecisionTardive): PieceOffre {
  if (!motifValide(decision.motif)) throw new Error(`Un motif écrit d'au moins ${MOTIF_MIN} caractères est exigé.`);
  if (!decision.par?.trim() || !decision.le) throw new Error('La décision doit porter son auteur et sa date.');
  return { ...piece, decision_tardive: { ...decision, motif: decision.motif.trim() } };
}

// ── Effet sur l'offre ────────────────────────────────────────────────────────────────────────────────────

export interface ResultatControleOffre {
  /** Pièces bloquées (tardives, sans décision d'acceptation). */
  bloquees: { piece: PieceOffre; controle: ControlePiece }[];
  /** Pièces à vérifier ou sans date : alertes, jamais blocage. */
  alertes: { piece: PieceOffre; controle: ControlePiece }[];
  /** Signalement à poser, ou null quand aucune pièce n'est bloquée. */
  signalement: Pick<Irregularite, 'code' | 'motif' | 'source'> | null;
}

export function controlerOffre(pieces: PieceOffre[] | undefined, limite: LimiteRemise): ResultatControleOffre {
  const bloquees: ResultatControleOffre['bloquees'] = [];
  const alertes: ResultatControleOffre['alertes'] = [];
  for (const piece of pieces ?? []) {
    const controle = controlerPiece(piece, limite);
    if (controle.etat === 'tardive' && piece.decision_tardive?.decision !== 'acceptee') bloquees.push({ piece, controle });
    else if (controle.etat === 'a_verifier' || controle.etat === 'sans_date') alertes.push({ piece, controle });
  }
  const detail = (b: ResultatControleOffre['bloquees'][number]) =>
    `${LIBELLES_PIECE_OFFRE[b.piece.type]}${b.piece.libelle ? ` (${b.piece.libelle})` : ''} : ${b.controle.message}`;
  const signalement = bloquees.length
    ? { code: 'tardive' as const, source: 'auto' as const, motif: `Pièce hors délai. ${bloquees.map(detail).join(' ')}` }
    : null;
  return { bloquees, alertes, signalement };
}

/** Décisions sur pièces tardives d'un lot d'offres, pour la section dédiée du RAO. */
export function decisionsTardivesDuRao(offres: { lot_id?: string; entreprise_id?: string; pieces?: PieceOffre[] }[]) {
  return offres.flatMap(o => (o.pieces ?? [])
    .filter(p => p.decision_tardive)
    .map(p => ({ lot_id: o.lot_id, entreprise_id: o.entreprise_id, piece: p, decision: p.decision_tardive as DecisionTardive })));
}
