// Plan de charge de l'agence : pour chaque personne et chaque mois, combien de jours ouvrés sont occupés par
// au moins une tâche en cours, et combien de tâches se chevauchent au plus fort. Les tâches n'ont pas
// d'estimation de durée de travail : la charge se lit donc comme une OCCUPATION DU CALENDRIER, pas comme des heures.
// Une tâche terminée (statut « done » ou avancement 100) ne pèse plus.

export const NON_AFFECTE = '__non_affecte__';

export interface TacheCharge {
  id: string;
  assignee_id?: string | null;
  start_date: string;
  end_date: string;
  status?: string | null;
  progress?: number | null;
}

export interface CelluleCharge {
  /** AAAA-MM */
  mois: string;
  joursOuvres: number;
  /** Jours ouvrés couverts par au moins une tâche en cours. */
  joursOccupes: number;
  /** Nombre maximal de tâches en cours le même jour. */
  pointe: number;
  /** joursOccupes / joursOuvres, de 0 à 1. */
  taux: number;
}

export interface LigneCharge {
  personne: string;
  cellules: CelluleCharge[];
}

const jourIso = (d: Date) => d.toISOString().slice(0, 10);

export function estEnCours(t: Pick<TacheCharge, 'status' | 'progress'>): boolean {
  return t.status !== 'done' && !((t.progress ?? 0) >= 100);
}

function moisSuivant(m: string): string {
  const [a, mo] = m.split('-').map(Number);
  return mo === 12 ? `${a + 1}-01` : `${a}-${String(mo + 1).padStart(2, '0')}`;
}

export function listerMois(debut: string, fin: string): string[] {
  const res: string[] = [];
  for (let m = debut; m <= fin && res.length < 60; m = moisSuivant(m)) res.push(m);
  return res;
}

/** Jours du lundi au vendredi d'un mois, au format AAAA-MM-JJ. Les jours fériés ne sont pas retirés. */
export function joursOuvresDuMois(mois: string): string[] {
  const [a, m] = mois.split('-').map(Number);
  const jours: string[] = [];
  for (let d = new Date(Date.UTC(a, m - 1, 1)); d.getUTCMonth() === m - 1; d = new Date(d.getTime() + 86_400_000)) {
    const w = d.getUTCDay();
    if (w !== 0 && w !== 6) jours.push(jourIso(d));
  }
  return jours;
}

/**
 * Une ligne par personne ayant au moins une tâche en cours sur la période (plus « non affecté »), classées par
 * charge décroissante. `ordre` donne l'ordre d'affichage des personnes connues (équipe) quand la charge est égale.
 */
export function planDeCharge(taches: TacheCharge[], debut: string, fin: string, ordre: string[] = []): LigneCharge[] {
  const mois = listerMois(debut, fin);
  const jours = new Map(mois.map(m => [m, joursOuvresDuMois(m)]));
  const parPersonne = new Map<string, TacheCharge[]>();
  for (const t of taches) {
    if (!estEnCours(t) || !t.start_date || !t.end_date) continue;
    const cle = t.assignee_id || NON_AFFECTE;
    parPersonne.set(cle, [...(parPersonne.get(cle) ?? []), t]);
  }
  const lignes: LigneCharge[] = [];
  for (const [personne, liste] of parPersonne) {
    const bornes = liste.map(t => [t.start_date.slice(0, 10), t.end_date.slice(0, 10)] as const);
    const cellules = mois.map(m => {
      const ouvres = jours.get(m)!;
      let occupes = 0, pointe = 0;
      for (const j of ouvres) {
        const n = bornes.reduce((s, [a, b]) => s + (a <= j && j <= b ? 1 : 0), 0);
        if (n > 0) occupes += 1;
        if (n > pointe) pointe = n;
      }
      return { mois: m, joursOuvres: ouvres.length, joursOccupes: occupes, pointe, taux: ouvres.length ? occupes / ouvres.length : 0 };
    });
    if (cellules.some(c => c.pointe > 0)) lignes.push({ personne, cellules });
  }
  const rang = (p: string) => { const i = ordre.indexOf(p); return i === -1 ? Number.MAX_SAFE_INTEGER : i; };
  const charge = (l: LigneCharge) => l.cellules.reduce((s, c) => s + c.joursOccupes, 0);
  return lignes.sort((a, b) => (a.personne === NON_AFFECTE ? 1 : 0) - (b.personne === NON_AFFECTE ? 1 : 0) || charge(b) - charge(a) || rang(a.personne) - rang(b.personne));
}
