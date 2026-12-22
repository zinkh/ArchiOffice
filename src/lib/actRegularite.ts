// ── Régularité d'une offre (module ACT) ────────────────────────────────────────────────────────────────
// Une offre irrégulière, inacceptable ou inappropriée n'est ni notée ni classée, mais elle reste visible dans le RAO
// avec son motif. Tout le reste de l'application (notation, classement, moins-disant, synthèse) lit déjà
// `Offre.conforme` : les signalements automatiques (non titulaire, hors secteur, pièce tardive, offre incomplète)
// s'y reportent donc par `synchroniser`, sans qu'aucun lecteur n'ait à changer.
//
//  - `Offre.irregularites` (jsonb, aucune migration) liste les signalements, automatiques ou posés à la main ;
//  - un signalement n'est LEVÉ que par un motif écrit, avec son auteur et sa date (donnés par le serveur : voir
//    `server/routes/actJournal.ts`, qui journalise la levée avant que l'écran ne l'applique) ;
//  - un signalement levé n'est plus reposé par un contrôle automatique : la décision de l'architecte fait foi.

export type CodeIrregularite = 'non_titulaire' | 'hors_secteur' | 'tardive' | 'incomplete' | 'autre';

export const LIBELLES_IRREGULARITE: Record<CodeIrregularite, string> = {
  non_titulaire: 'Irrégulière, non titulaire',
  hors_secteur: 'Irrégulière, hors secteur',
  tardive: 'Pièce hors délai',
  incomplete: 'Offre incomplète',
  autre: 'Irrégulière',
};

export interface LeveeIrregularite {
  motif: string;
  /** Nom de la personne, donné par le serveur à l'enregistrement de la levée. */
  par: string;
  /** Horodatage ISO donné par le serveur. */
  le: string;
}

export interface Irregularite {
  code: CodeIrregularite;
  motif: string;
  source: 'auto' | 'manuel';
  levee?: LeveeIrregularite;
}

export interface OffreRegulable {
  conforme: boolean;
  motif_nc?: string;
  irregularites?: Irregularite[];
  /** État de conformité avant le premier signalement : rétabli quand plus aucun signalement n'est actif. */
  avant_irregularite?: { conforme: boolean; motif_nc?: string };
}

/** Longueur minimale d'un motif écrit (levée d'un signalement, décision sur une pièce tardive). */
export const MOTIF_MIN = 10;

export const motifValide = (motif: unknown): boolean => typeof motif === 'string' && motif.trim().length >= MOTIF_MIN;

export const irregularitesActives = (o: Pick<OffreRegulable, 'irregularites'>): Irregularite[] =>
  (o.irregularites ?? []).filter(i => !i.levee);

export const aIrregulariteActive = (o: Pick<OffreRegulable, 'irregularites'>, code?: CodeIrregularite): boolean =>
  irregularitesActives(o).some(i => !code || i.code === code);

/** Reporte les signalements actifs sur `conforme` et `motif_nc`, ou rétablit l'état d'avant quand il n'en reste aucun. */
export function synchroniser<T extends OffreRegulable>(offre: T): T {
  const actives = irregularitesActives(offre);
  if (actives.length) {
    const avant = offre.avant_irregularite ?? { conforme: offre.conforme, motif_nc: offre.motif_nc };
    return { ...offre, avant_irregularite: avant, conforme: false, motif_nc: actives.map(i => i.motif).join(' ; ') };
  }
  if (offre.avant_irregularite) {
    const { avant_irregularite, ...reste } = offre;
    return { ...reste, conforme: avant_irregularite.conforme, motif_nc: avant_irregularite.motif_nc } as T;
  }
  return offre;
}

/**
 * Pose (ou met à jour) un signalement. Un signalement déjà LEVÉ n'est pas reposé : la décision écrite de l'architecte
 * l'emporte sur un contrôle automatique rejoué.
 */
export function signaler<T extends OffreRegulable>(offre: T, signalement: Pick<Irregularite, 'code' | 'motif' | 'source'>): T {
  const liste = offre.irregularites ?? [];
  const existant = liste.find(i => i.code === signalement.code);
  if (existant?.levee) return offre;
  const suivante: Irregularite[] = existant
    ? liste.map(i => (i.code === signalement.code ? { ...i, motif: signalement.motif, source: signalement.source } : i))
    : [...liste, { code: signalement.code, motif: signalement.motif, source: signalement.source }];
  return synchroniser({ ...offre, irregularites: suivante });
}

/** Retire un signalement AUTOMATIQUE non levé quand la cause a disparu (listing corrigé, lot changé...). Les autres restent. */
export function retirerSignalementAuto<T extends OffreRegulable>(offre: T, code: CodeIrregularite): T {
  const liste = offre.irregularites ?? [];
  const cible = liste.find(i => i.code === code);
  if (!cible || cible.source !== 'auto' || cible.levee) return offre;
  return synchroniser({ ...offre, irregularites: liste.filter(i => i.code !== code) });
}

/** Lève un signalement actif. Refuse un motif trop court ou une levée sans auteur ni date. */
export function leverIrregularite<T extends OffreRegulable>(offre: T, code: CodeIrregularite, levee: LeveeIrregularite): T {
  if (!motifValide(levee.motif)) throw new Error(`Un motif écrit d'au moins ${MOTIF_MIN} caractères est exigé pour lever le signalement.`);
  if (!levee.par?.trim() || !levee.le) throw new Error('La levée doit porter son auteur et sa date.');
  const liste = offre.irregularites ?? [];
  const cible = liste.find(i => i.code === code && !i.levee);
  if (!cible) throw new Error('Aucun signalement actif de ce type sur cette offre.');
  return synchroniser({
    ...offre,
    irregularites: liste.map(i => (i === cible ? { ...i, levee: { ...levee, motif: levee.motif.trim() } } : i)),
  });
}

/** Signalements levés d'un lot d'offres, pour la section « décisions » du RAO (motif, auteur, date). */
export function leveesDuRao(offres: (Pick<OffreRegulable, 'irregularites'> & { lot_id?: string; entreprise_id?: string })[]) {
  return offres.flatMap(o => (o.irregularites ?? [])
    .filter(i => i.levee)
    .map(i => ({ lot_id: o.lot_id, entreprise_id: o.entreprise_id, code: i.code, signalement: i.motif, levee: i.levee as LeveeIrregularite })));
}

// ── Journal des décisions (serveur et écran) ───────────────────────────────────────────────────────────

export type TypeJournal = 'irregularite_levee' | 'piece_tardive_acceptee' | 'piece_tardive_refusee';

export const TYPES_JOURNAL: TypeJournal[] = ['irregularite_levee', 'piece_tardive_acceptee', 'piece_tardive_refusee'];
