// Planning prévisionnel d'une proposition réglé à la main : durées des missions et décalages,
// tâches et jalons ajoutés hors honoraires (durée d'instruction...), mode d'affichage de l'axe.
// Stocké en JSON dans `proposals.planning` ; NULL = enchaînement par défaut (voir
// `planifierCalendrier`). L'écran (ProposalGantt) et l'export PDF lisent le même réglage.

export interface PlanningOverride {
  /** Durée de la mission, en jours. */
  duree?: number;
  /** Jour de démarrage imposé (0 = premier jour), au lieu de la fin de la mission précédente. */
  debut?: number;
}

/** Tâche ou jalon ajouté au planning sans figurer dans la répartition des honoraires. */
export interface PlanningCustom {
  id: string;
  nom: string;
  type: 'tache' | 'jalon';
  /** Jour de démarrage (0 = premier jour du planning). */
  debut: number;
  /** Durée en jours ; un jalon n'en a pas (0). */
  duree: number;
}

/** Axe du temps : repères « M1, M2... » depuis le démarrage, ou dates réelles à partir de `dateDebut`. */
export type PlanningAffichage = 'mois' | 'dates';

export interface ProposalPlanning {
  /** Affiche les flèches de dépendance entre missions dans le diagramme de l'écran. */
  showDependencies: boolean;
  /** Réglages par identifiant de mission (sans le préfixe « c_ » des lignes du calendrier). */
  items: Record<string, PlanningOverride>;
  /** Tâches et jalons hors honoraires. */
  custom: PlanningCustom[];
  affichage: PlanningAffichage;
  /** Date réelle du jour 0 (« AAAA-MM-JJ »), utilisée par l'affichage en dates. */
  dateDebut?: string;
}

export const EMPTY_PLANNING: ProposalPlanning = { showDependencies: true, items: {}, custom: [], affichage: 'mois' };

const MAX_CUSTOM = 50;

const wholeDays = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined;

const isoDate = (v: unknown): string | undefined =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : undefined;

const emptyPlanning = (): ProposalPlanning => ({ ...EMPTY_PLANNING, items: {}, custom: [] });

/** Lit le JSON enregistré sans jamais lever : une valeur illisible redonne le planning par défaut. */
export function parsePlanning(raw: string | null | undefined): ProposalPlanning {
  if (!raw) return emptyPlanning();
  try {
    const data = JSON.parse(raw);
    const items: Record<string, PlanningOverride> = {};
    for (const [id, o] of Object.entries((data && typeof data.items === 'object' && data.items) || {})) {
      const duree = wholeDays((o as PlanningOverride)?.duree);
      const debut = wholeDays((o as PlanningOverride)?.debut);
      if (duree !== undefined || debut !== undefined) {
        items[id] = { ...(duree !== undefined && duree > 0 ? { duree } : {}), ...(debut !== undefined ? { debut } : {}) };
      }
    }
    const custom: PlanningCustom[] = [];
    for (const c of Array.isArray(data?.custom) ? data.custom : []) {
      const id = typeof c?.id === 'string' ? c.id.trim() : '';
      if (!id || custom.some(x => x.id === id) || custom.length >= MAX_CUSTOM) continue;
      const type = c.type === 'jalon' ? 'jalon' : 'tache';
      custom.push({
        id,
        nom: typeof c.nom === 'string' ? c.nom.slice(0, 120) : '',
        type,
        debut: wholeDays(c.debut) ?? 0,
        duree: type === 'jalon' ? 0 : Math.max(1, wholeDays(c.duree) ?? 1),
      });
    }
    return {
      showDependencies: data?.showDependencies !== false,
      items,
      custom,
      affichage: data?.affichage === 'dates' ? 'dates' : 'mois',
      ...(isoDate(data?.dateDebut) ? { dateDebut: isoDate(data.dateDebut) } : {}),
    };
  } catch {
    return emptyPlanning();
  }
}

/** Planning par défaut (rien de réglé, flèches affichées, axe en mois) : on n'enregistre alors rien. */
export function serializePlanning(p: ProposalPlanning): string | null {
  if (p.showDependencies && Object.keys(p.items).length === 0 && p.custom.length === 0 && p.affichage === 'mois' && !p.dateDebut) return null;
  return JSON.stringify(p);
}

/** Retourne un nouveau planning avec le réglage de la mission modifié (undefined retire la clé). */
export function withOverride(p: ProposalPlanning, missionId: string, patch: PlanningOverride): ProposalPlanning {
  const next: PlanningOverride = { ...p.items[missionId], ...patch };
  if (next.duree === undefined) delete next.duree;
  if (next.debut === undefined) delete next.debut;
  const items = { ...p.items };
  if (Object.keys(next).length === 0) delete items[missionId];
  else items[missionId] = next;
  return { ...p, items };
}

/** Identifiant neuf pour une tâche ou un jalon ajouté (court, sans collision dans la liste). */
function nouvelIdPersonnalise(p: ProposalPlanning): string {
  let n = p.custom.length + 1;
  while (p.custom.some(c => c.id === `t${n}`)) n++;
  return `t${n}`;
}

export function ajouterPersonnalise(p: ProposalPlanning, type: 'tache' | 'jalon', nom: string, debut: number): ProposalPlanning {
  if (p.custom.length >= MAX_CUSTOM) return p;
  const c: PlanningCustom = { id: nouvelIdPersonnalise(p), nom, type, debut: Math.max(0, Math.round(debut)), duree: type === 'jalon' ? 0 : 30 };
  return { ...p, custom: [...p.custom, c] };
}

export function modifierPersonnalise(p: ProposalPlanning, id: string, patch: Partial<Omit<PlanningCustom, 'id'>>): ProposalPlanning {
  return {
    ...p,
    custom: p.custom.map(c => {
      if (c.id !== id) return c;
      const next = { ...c, ...patch };
      // Un jalon n'a pas de durée ; une tâche en a au moins une.
      next.duree = next.type === 'jalon' ? 0 : Math.max(1, Math.round(next.duree) || 1);
      next.debut = Math.max(0, Math.round(next.debut) || 0);
      return next;
    }),
  };
}

export function retirerPersonnalise(p: ProposalPlanning, id: string): ProposalPlanning {
  return { ...p, custom: p.custom.filter(c => c.id !== id) };
}

// ─── Axe du temps ─────────────────────────────────────────────────────────

/** Date locale d'un « AAAA-MM-JJ » (jamais d'UTC : le jour ne doit pas glisser). */
function parseIso(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export const toIsoDate = (d: Date): string => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/** Date réelle du jour `jours` du planning, ou null sans date de démarrage. */
export function dateDuJour(p: Pick<ProposalPlanning, 'dateDebut'>, jours: number): Date | null {
  if (!p.dateDebut) return null;
  const d = parseIso(p.dateDebut);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + Math.round(jours));
}

const MOIS_COURTS = new Intl.DateTimeFormat('fr-FR', { month: 'short', year: '2-digit' });
const JOUR_COMPLET = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });

/** Repère du n-ième mois (0 = premier) : « M1 » ou « janv. 26 » selon l'affichage. */
export function reperePeriode(p: ProposalPlanning, index: number, joursParMois = 30): string {
  const date = p.affichage === 'dates' ? dateDuJour(p, index * joursParMois) : null;
  return date ? MOIS_COURTS.format(date) : `M${index + 1}`;
}

/** Date « 12/03/2026 » du jour `jours`, ou « J+12 » quand l'affichage n'est pas en dates. */
export function libelleJour(p: ProposalPlanning, jours: number): string {
  const date = p.affichage === 'dates' ? dateDuJour(p, jours) : null;
  return date ? JOUR_COMPLET.format(date) : `J+${Math.round(jours)}`;
}
