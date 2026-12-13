// ── Notation des offres (module ACT) ─────────────────────────────────────────
// Un seul endroit pour calculer les notes, partagé par l'écran d'analyse et les rapports (RAO synthétique et détaillé).
// Aucune migration : les barèmes et les notes sont des champs facultatifs de la consultation (jsonb).
//
// Principe (celui d'un règlement de consultation) :
//  - critère « prix » : note = (offre conforme la moins élevée / offre du candidat) x pondération ;
//  - critère « valeur technique » (id `tech`) : `note_technique`, sur 100 ;
//  - tout autre critère : points de 0 à `points_max` (5 par défaut) saisis par offre dans `notes_criteres` ;
//  - note d'un critère = pondération x points / barème, note globale = somme des notes (sur 100 si les pondérations
//    totalisent 100). Le coefficient d'un critère est donc pondération / barème (20 % sur 5 points : coefficient 4).

export interface CritereNote {
  id: string;
  nom: string;
  poids: number;
  /** Barème en points (5 par défaut) ; ignoré pour `tech` (sur 100) et `prix`. */
  points_max?: number;
}

export interface OffreNotable {
  montant_base: number;
  conforme: boolean;
  partielle?: boolean;
  note_technique?: number;
  /** Points obtenus par critère (identifiant du critère -> points de 0 à son barème). */
  notes_criteres?: Record<string, number>;
}

export const BAREME_DEFAUT = 5;
export const BAREME_TECH = 100;

export const estPrix = (c: Pick<CritereNote, 'id'>) => c.id === 'prix';

/** Barème d'un critère : 100 pour la valeur technique, sinon `points_max` (5 par défaut). */
export function bareme(c: CritereNote): number {
  if (c.id === 'tech') return BAREME_TECH;
  return c.points_max && c.points_max > 0 ? c.points_max : BAREME_DEFAUT;
}

/** Coefficient d'un critère : pondération / barème (20 % sur 5 points : 4). */
export const coefficient = (c: CritereNote): number => c.poids / bareme(c);

/** Points obtenus par l'offre sur un critère hors prix ; 0 tant qu'ils ne sont pas saisis, jamais au-delà du barème. */
export function pointsObtenus(c: CritereNote, offre: OffreNotable): number {
  const brut = c.id === 'tech' ? offre.note_technique : offre.notes_criteres?.[c.id];
  const n = Number(brut);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, bareme(c));
}

/** Une note n'a de sens que pour une offre conforme et complète. */
export const estNotable = (o: OffreNotable) => o.conforme !== false && !o.partielle && o.montant_base > 0;

/** Montant de l'offre conforme et complète la moins élevée du lot (0 sans offre notable). */
export function montantReference(offres: OffreNotable[]): number {
  const montants = offres.filter(estNotable).map(o => o.montant_base);
  return montants.length ? Math.min(...montants) : 0;
}

export interface NoteCritere {
  critere: CritereNote;
  /** Points obtenus sur le barème du critère. */
  points: number;
  coefficient: number;
  /** Note pondérée (sur la pondération du critère). */
  note: number;
}

export interface LigneNotation<T extends OffreNotable = OffreNotable> {
  offre: T;
  notable: boolean;
  /** Note de prix pondérée (sur la pondération du critère prix) ; null hors notation. */
  notePrix: number | null;
  /** Une entrée par critère hors prix, dans l'ordre de la grille ; vide hors notation. */
  criteres: NoteCritere[];
  /** Somme des notes ; null pour une offre non conforme ou partielle. */
  total: number | null;
  /** Rang parmi les offres notées (1 = meilleure) ; null hors classement. */
  rang: number | null;
}

const arrondi = (n: number) => Math.round(n * 100) / 100;

/** Note chaque offre d'un lot et les classe (les offres non notables suivent, sans rang). */
export function classerOffres<T extends OffreNotable>(offres: T[], criteres: CritereNote[]): LigneNotation<T>[] {
  const ref = montantReference(offres);
  const prix = criteres.find(estPrix);
  const poidsPrix = prix?.poids ?? 0;
  const autres = criteres.filter(c => !estPrix(c));

  const lignes: LigneNotation<T>[] = offres.map(offre => {
    if (!estNotable(offre)) return { offre, notable: false, notePrix: null, criteres: [], total: null, rang: null };
    const notePrix = ref > 0 ? arrondi((ref / offre.montant_base) * poidsPrix) : 0;
    const notes = autres.map((c): NoteCritere => {
      const points = pointsObtenus(c, offre);
      return { critere: c, points, coefficient: coefficient(c), note: arrondi((c.poids * points) / bareme(c)) };
    });
    return { offre, notable: true, notePrix, criteres: notes, total: arrondi(notePrix + notes.reduce((s, n) => s + n.note, 0)), rang: null };
  });

  const classees = lignes.filter(l => l.total !== null).sort((a, b) => (b.total as number) - (a.total as number));
  classees.forEach((l, i) => {
    // Ex æquo : même rang que le précédent.
    l.rang = i > 0 && classees[i - 1].total === l.total ? (classees[i - 1].rang as number) : i + 1;
  });
  return [...classees, ...lignes.filter(l => l.total === null)];
}

/** Total des pondérations de la grille (100 attendu). */
export const totalPonderations = (criteres: CritereNote[]) => criteres.reduce((s, c) => s + (Number(c.poids) || 0), 0);
