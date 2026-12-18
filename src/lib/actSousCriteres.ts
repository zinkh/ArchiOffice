// ── Sous-critères de notation (ACT, étape 4, F6) ─────────────────────────────
// Les sous-critères ne sont JAMAIS codés en dur : ils vivent dans la consultation (`criteres[].sous_criteres`, jsonb,
// aucune migration) et se règlent par consultation. Un critère qui en porte voit ses points déduits des sous-notes.
//
// Règles :
//  - les barèmes des sous-critères totalisent le barème du critère (contrôle `controleSousCriteres`) ;
//  - un sous-critère peut porter un bonus de visite de site (`bonus_visite`, en points) : accordé aux seules entreprises
//    qui ont visité le site, PLAFONNÉ au barème du sous-critère, et tracé comme élément EXTÉRIEUR au mémoire ;
//  - les points du critère = somme des totaux de ses sous-critères (jamais au-delà du barème du critère).
import { bareme, type CritereNote } from './actNotation';

export interface SousCritere {
  id: string;
  nom: string;
  /** Barème du sous-critère, en points. */
  points_max: number;
  /** Points accordés en plus du mémoire à une entreprise qui a visité le site (plafonné à `points_max`). */
  bonus_visite?: number;
}

export type CritereAvecSousCriteres = CritereNote & { sous_criteres?: SousCritere[] };

/** Clé d'une sous-note dans `Offre.notes_sous_criteres`. */
export const cleSousNote = (critereId: string, sousId: string) => `${critereId}:${sousId}`;

export const aDesSousCriteres = (c: CritereAvecSousCriteres): boolean => (c.sous_criteres?.length ?? 0) > 0;

const arrondi = (n: number) => Math.round(n * 100) / 100;
const positif = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export interface LigneSousCritere {
  sous: SousCritere;
  /** Points du mémoire, saisis, de 0 au barème du sous-critère. */
  memoire: number;
  /** Bonus de visite effectivement accordé (après plafonnement), 0 si l'entreprise n'a pas visité. */
  bonus: number;
  /** memoire + bonus, jamais au-delà du barème du sous-critère. */
  total: number;
  /** Vrai quand le plafond a retenu une partie du bonus. */
  plafonne: boolean;
  /** Vrai tant que le mémoire n'a pas été noté sur ce sous-critère. */
  nonNote: boolean;
}

export interface DetailCritere {
  lignes: LigneSousCritere[];
  /** Somme des totaux des sous-critères, bornée au barème du critère. */
  points: number;
}

/** Notes d'une offre sur un critère à sous-critères, bonus de visite compris. */
export function detailCritere(
  critere: CritereAvecSousCriteres, notesSousCriteres: Record<string, number> | undefined, aVisite: boolean,
): DetailCritere {
  const lignes = (critere.sous_criteres ?? []).map((sous): LigneSousCritere => {
    const barem = positif(sous.points_max);
    const brut = notesSousCriteres?.[cleSousNote(critere.id, sous.id)];
    const memoire = Math.min(positif(brut), barem);
    const bonusPrevu = aVisite ? positif(sous.bonus_visite) : 0;
    const total = Math.min(memoire + bonusPrevu, barem);
    const bonus = arrondi(total - memoire);
    return { sous, memoire, bonus, total: arrondi(total), plafonne: bonusPrevu > 0 && bonus < bonusPrevu, nonNote: brut === undefined };
  });
  const somme = arrondi(lignes.reduce((s, l) => s + l.total, 0));
  return { lignes, points: Math.min(somme, bareme(critere)) };
}

/** Anomalies de la grille d'un critère : barèmes qui ne totalisent pas le barème du critère, noms vides, doublons. */
export function controleSousCriteres(critere: CritereAvecSousCriteres): string[] {
  if (!aDesSousCriteres(critere)) return [];
  const erreurs: string[] = [];
  const sous = critere.sous_criteres ?? [];
  const total = arrondi(sous.reduce((s, x) => s + positif(x.points_max), 0));
  const attendu = bareme(critere);
  if (total !== attendu) erreurs.push(`Les sous-critères totalisent ${total} points, le barème du critère est de ${attendu}.`);
  if (sous.some(s => !s.nom?.trim())) erreurs.push('Un sous-critère n\'a pas de nom.');
  if (sous.some(s => positif(s.points_max) <= 0)) erreurs.push('Chaque sous-critère doit avoir un barème supérieur à 0.');
  if (new Set(sous.map(s => s.id)).size !== sous.length) erreurs.push('Deux sous-critères ont le même identifiant.');
  return erreurs;
}

/**
 * Points à inscrire dans `notes_criteres` (ou `note_technique`) pour un critère à sous-critères, à partir des sous-notes.
 * `null` quand le critère n'a pas de sous-critères ou qu'aucun n'est encore noté : la saisie directe reste libre.
 */
export function pointsDepuisSousCriteres(
  critere: CritereAvecSousCriteres, notesSousCriteres: Record<string, number> | undefined, aVisite: boolean,
): number | null {
  if (!aDesSousCriteres(critere)) return null;
  const detail = detailCritere(critere, notesSousCriteres, aVisite);
  if (detail.lignes.every(l => l.nonNote)) return null;
  return detail.points;
}

/** Mention de traçabilité du bonus, à reprendre telle quelle dans le RAO. */
export function mentionBonusVisite(l: Pick<LigneSousCritere, 'sous' | 'bonus' | 'plafonne'>): string | null {
  if (l.bonus <= 0 && !l.plafonne) return null;
  const base = `Bonus visite de site : +${l.bonus} point${l.bonus > 1 ? 's' : ''} sur « ${l.sous.nom} », élément extérieur au mémoire technique`;
  return l.plafonne ? `${base} (plafonné au barème de ${l.sous.points_max} points).` : `${base}.`;
}
