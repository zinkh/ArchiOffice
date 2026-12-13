// ── Notation des offres d'une consultation (manage_consultation, list_offres / set_offre) ──
//
// Ce paquet n'importe rien de `src/` : ce module reprend à l'identique `bareme`, `pointsObtenus`, `estNotable`
// et `classerOffres` de `src/lib/actNotation.ts`. Toute évolution de l'un doit être répercutée sur l'autre
// (tests/agentConsultationNotation.test.ts compare les deux).
export interface CritereNote { id: string; nom: string; poids: number; points_max?: number }
export interface OffreNotable {
  montant_base: number; conforme: boolean; partielle?: boolean; note_technique?: number;
  notes_criteres?: Record<string, number>;
}

export const BAREME_DEFAUT = 5;
export const BAREME_TECH = 100;

export function bareme(c: CritereNote): number {
  if (c.id === 'tech') return BAREME_TECH;
  return c.points_max && c.points_max > 0 ? c.points_max : BAREME_DEFAUT;
}

export function pointsObtenus(c: CritereNote, offre: OffreNotable): number {
  const brut = c.id === 'tech' ? offre.note_technique : offre.notes_criteres?.[c.id];
  const n = Number(brut);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, bareme(c));
}

export const estNotable = (o: OffreNotable) => o.conforme !== false && !o.partielle && o.montant_base > 0;

const arrondi = (n: number) => Math.round(n * 100) / 100;

export interface NoteOffre {
  prix: number | null;
  criteres: { id: string; nom: string; points: number; sur: number; note: number }[];
  total: number | null;
  rang: number | null;
}

/** Notes et rang de chaque offre d'un lot, dans l'ordre reçu (la grille par défaut : prix 60, valeur technique 40). */
export function noterOffres<T extends OffreNotable>(offres: T[], criteres: CritereNote[]): NoteOffre[] {
  const grille = criteres.length ? criteres : [{ id: 'prix', nom: 'Prix', poids: 60 }, { id: 'tech', nom: 'Valeur technique', poids: 40 }];
  const montants = offres.filter(estNotable).map(o => o.montant_base);
  const ref = montants.length ? Math.min(...montants) : 0;
  const poidsPrix = grille.find(c => c.id === 'prix')?.poids ?? 0;
  const autres = grille.filter(c => c.id !== 'prix');
  const notes: NoteOffre[] = offres.map(o => {
    if (!estNotable(o)) return { prix: null, criteres: [], total: null, rang: null };
    const prix = ref > 0 ? arrondi((ref / o.montant_base) * poidsPrix) : 0;
    const det = autres.map(c => {
      const points = pointsObtenus(c, o);
      return { id: c.id, nom: c.nom, points, sur: bareme(c), note: arrondi((c.poids * points) / bareme(c)) };
    });
    return { prix, criteres: det, total: arrondi(prix + det.reduce((s, d) => s + d.note, 0)), rang: null };
  });
  const classes = notes.filter(n => n.total !== null).sort((a, b) => (b.total as number) - (a.total as number));
  classes.forEach((n, i) => { n.rang = i > 0 && classes[i - 1].total === n.total ? classes[i - 1].rang : i + 1; });
  return notes;
}
