// Gratification minimale d'un stagiaire et alertes de conformité (droit français).
// Logique PURE, partagée entre l'écran, le serveur et les exports.
//
// Règles appliquées (Code de l'éducation L124-6 et D124-8, Code de la sécurité sociale
// L242-4-1 et D242-2-1) :
// - la gratification est due quand le stage dépasse 2 mois, soit plus de 44 jours de
//   présence à 7 h par jour (308 heures), consécutifs ou non ;
// - son minimum horaire vaut 15 % du plafond horaire de la Sécurité sociale, pour chaque
//   heure de présence, sans condition d'âge ;
// - un stage dans un même organisme est limité à 6 mois par année d'enseignement
//   (132 jours de présence, 924 heures) ;
// - un stagiaire mineur ne dépasse pas 8 h par jour ni 35 h par semaine ; avant 16 ans le
//   stage en entreprise est très restreint.
// Le plafond horaire change chaque 1er janvier : la table ci-dessous est complétée à chaque
// arrêté, et une année inconnue reprend la dernière valeur connue en le signalant
// (`plafond.estime`). Le cabinet peut aussi imposer sa valeur.
import { joursFeriesPlanning } from './planningChantierCalendrier';
import { LUNDI_AU_VENDREDI, type ZoneFeriesPlanning } from './planningChantier';

/** Plafond horaire de la Sécurité sociale par année, en euros. 2026 : arrêté du 22 décembre 2025. */
export const PLAFOND_HORAIRE_SS: Readonly<Record<number, number>> = { 2024: 28, 2025: 29, 2026: 30 };
export const TAUX_GRATIFICATION = 0.15;
export const HEURES_PAR_JOUR_LEGAL = 7;
/** Au-delà de 44 jours de présence (308 h), la gratification est obligatoire. */
export const SEUIL_JOURS_GRATIFICATION = 44;
export const SEUIL_HEURES_GRATIFICATION = SEUIL_JOURS_GRATIFICATION * HEURES_PAR_JOUR_LEGAL;
/** 6 mois de présence = 132 jours à 7 h. */
export const DUREE_MAX_JOURS = 132;
export const DUREE_MAX_HEURES = DUREE_MAX_JOURS * HEURES_PAR_JOUR_LEGAL;
export const HEURES_HEBDO_PLEIN_TEMPS = 35;
export const HEURES_JOUR_MAX_MINEUR = 8;
export const SEMAINES_PAR_MOIS = 52 / 12;
const MAX_JOURS_CALCULES = 3700; // garde-fou : jamais plus de 10 ans

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const arrondir2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const dateIso = (d: Date) => d.toISOString().slice(0, 10);
const jourSuivant = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return dateIso(d); };

export function estDateValide(iso: unknown): iso is string {
  if (typeof iso !== 'string' || !ISO.test(iso)) return false;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && dateIso(d) === iso;
}

export interface PlafondHoraire { annee: number; valeur: number; estime: boolean }

/** Plafond horaire d'une année : valeur imposée, sinon table, sinon dernière année connue (estimée). */
export function plafondHoraire(annee: number, imposee?: number | null): PlafondHoraire {
  if (imposee != null && Number.isFinite(imposee) && imposee > 0) return { annee, valeur: imposee, estime: false };
  const connu = PLAFOND_HORAIRE_SS[annee];
  if (connu != null) return { annee, valeur: connu, estime: false };
  const annees = Object.keys(PLAFOND_HORAIRE_SS).map(Number).sort((a, b) => a - b);
  const repli = annee < annees[0] ? annees[0] : annees[annees.length - 1];
  return { annee, valeur: PLAFOND_HORAIRE_SS[repli], estime: true };
}

/** Gratification horaire minimale d'une année, arrondie au centime. */
export const gratificationHoraireMinimale = (annee: number, imposee?: number | null): number =>
  arrondir2(plafondHoraire(annee, imposee).valeur * TAUX_GRATIFICATION);

/** Âge révolu à une date donnée (null si une des dates est illisible). */
export function ageAu(naissance: string | null | undefined, date: string): number | null {
  if (!estDateValide(naissance) || !estDateValide(date)) return null;
  const [ny, nm, nd] = naissance.split('-').map(Number);
  const [y, m, d] = date.split('-').map(Number);
  let age = y - ny;
  if (m < nm || (m === nm && d < nd)) age -= 1;
  return age;
}

export type CodeAlerte =
  | 'duree_max' | 'moins_16_ans' | 'mineur' | 'mineur_horaires'
  | 'gratification_manquante' | 'gratification_insuffisante' | 'plafond_estime';

export interface AlerteStage { code: CodeAlerte; niveau: 'erreur' | 'attention' | 'info' }

export interface EntreeStage {
  debut: string;
  fin: string;
  /** Heures de présence par semaine (35 par défaut). */
  heuresParSemaine?: number | null;
  /** Jours ouvrés d'absence à retirer de la présence (maladie, école, congés). */
  joursAbsence?: number | null;
  dateNaissance?: string | null;
  /** Gratification mensuelle brute réellement prévue à la convention. */
  gratificationMensuelle?: number | null;
  /** Plafond horaire imposé par le cabinet (écrase la table). */
  plafondImpose?: number | null;
  zoneFeries?: ZoneFeriesPlanning;
}

export interface LigneMois {
  /** AAAA-MM */
  mois: string;
  joursPresence: number;
  heures: number;
  plafond: PlafondHoraire;
  tauxHoraire: number;
  minimum: number;
}

export interface ResultatStage {
  joursPresence: number;
  heures: number;
  gratificationDue: boolean;
  lignes: LigneMois[];
  minimumTotal: number;
  /** Minimum pour un mois plein à l'horaire du stage, au tarif de l'année de début. */
  minimumMensuelPlein: number;
  /** Gratification prévue sur la durée, d'après le montant mensuel saisi. */
  prevuTotal: number | null;
  ageAuDebut: number | null;
  alertes: AlerteStage[];
}

/** Jours de présence théoriques entre deux dates : du lundi au vendredi, hors fériés. */
export function joursOuvresEntre(debut: string, fin: string, zone: ZoneFeriesPlanning = 'france'): string[] {
  if (!estDateValide(debut) || !estDateValide(fin) || fin < debut) return [];
  const feries = new Map<number, Set<string>>();
  const estFerie = (iso: string) => {
    const annee = Number(iso.slice(0, 4));
    let set = feries.get(annee);
    if (!set) { set = new Set(joursFeriesPlanning(annee, zone).map(f => f.debut)); feries.set(annee, set); }
    return set.has(iso);
  };
  const jours: string[] = [];
  let compte = 0;
  for (let iso = debut; iso <= fin && compte < MAX_JOURS_CALCULES; iso = jourSuivant(iso), compte += 1) {
    if (LUNDI_AU_VENDREDI(iso) && !estFerie(iso)) jours.push(iso);
  }
  return jours;
}

export function calculerStage(entree: EntreeStage): ResultatStage {
  const hebdo = entree.heuresParSemaine != null && entree.heuresParSemaine > 0 ? entree.heuresParSemaine : HEURES_HEBDO_PLEIN_TEMPS;
  const heuresParJour = hebdo / 5;
  const absence = Math.max(0, Math.floor(entree.joursAbsence ?? 0));
  const jours = joursOuvresEntre(entree.debut, entree.fin, entree.zoneFeries ?? 'france');

  // Les absences sont retirées de la fin vers le début : le calcul mensuel reste cohérent
  // sans demander à la personne de dater chaque absence.
  const retenus = absence > 0 ? jours.slice(0, Math.max(0, jours.length - absence)) : jours;
  const parMois = new Map<string, number>();
  for (const iso of retenus) parMois.set(iso.slice(0, 7), (parMois.get(iso.slice(0, 7)) ?? 0) + 1);

  const lignes: LigneMois[] = [...parMois.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([mois, nb]) => {
    const plafond = plafondHoraire(Number(mois.slice(0, 4)), entree.plafondImpose);
    const tauxHoraire = arrondir2(plafond.valeur * TAUX_GRATIFICATION);
    const heures = arrondir2(nb * heuresParJour);
    return { mois, joursPresence: nb, heures, plafond, tauxHoraire, minimum: arrondir2(heures * tauxHoraire) };
  });

  const joursPresence = retenus.length;
  const heures = arrondir2(joursPresence * heuresParJour);
  // Le seuil légal se mesure en heures : 44 jours de 7 h = 308 h. À temps partiel, il faut
  // donc plus de 44 jours pour l'atteindre.
  const gratificationDue = heures > SEUIL_HEURES_GRATIFICATION;
  const minimumTotal = gratificationDue ? arrondir2(lignes.reduce((s, l) => s + l.minimum, 0)) : 0;
  const anneeDebut = Number((estDateValide(entree.debut) ? entree.debut : '1970-01-01').slice(0, 4));
  const minimumMensuelPlein = arrondir2(hebdo * SEMAINES_PAR_MOIS * gratificationHoraireMinimale(anneeDebut, entree.plafondImpose));

  const prevuMensuel = entree.gratificationMensuelle != null && entree.gratificationMensuelle > 0 ? entree.gratificationMensuelle : null;
  const dureeMois = lignes.reduce((s, l) => s + l.heures / (hebdo * SEMAINES_PAR_MOIS), 0);
  const prevuTotal = prevuMensuel != null ? arrondir2(prevuMensuel * dureeMois) : null;

  const age = ageAu(entree.dateNaissance, entree.debut);
  const alertes: AlerteStage[] = [];
  if (heures > DUREE_MAX_HEURES) alertes.push({ code: 'duree_max', niveau: 'erreur' });
  if (age != null && age < 16) alertes.push({ code: 'moins_16_ans', niveau: 'erreur' });
  else if (age != null && age < 18) {
    alertes.push({ code: 'mineur', niveau: 'attention' });
    if (hebdo > HEURES_HEBDO_PLEIN_TEMPS || heuresParJour > HEURES_JOUR_MAX_MINEUR) alertes.push({ code: 'mineur_horaires', niveau: 'erreur' });
  }
  if (gratificationDue) {
    if (prevuMensuel == null) alertes.push({ code: 'gratification_manquante', niveau: 'erreur' });
    else if (prevuTotal != null && prevuTotal + 0.005 < minimumTotal) alertes.push({ code: 'gratification_insuffisante', niveau: 'erreur' });
    if (lignes.some(l => l.plafond.estime)) alertes.push({ code: 'plafond_estime', niveau: 'info' });
  }

  return { joursPresence, heures, gratificationDue, lignes, minimumTotal, minimumMensuelPlein, prevuTotal, ageAuDebut: age, alertes };
}

export type StatutStage = 'prevu' | 'en_cours' | 'termine' | 'interrompu';

/** Statut affiché : un stage « interrompu » le reste, les autres se déduisent des dates. */
export function statutStage(debut: string, fin: string, aujourdhui: string, interrompu?: boolean): StatutStage {
  if (interrompu) return 'interrompu';
  if (aujourdhui < debut) return 'prevu';
  if (aujourdhui > fin) return 'termine';
  return 'en_cours';
}

/** Jours calendaires restants avant la fin (négatif une fois terminé). */
export function joursAvantFin(fin: string, aujourdhui: string): number {
  return Math.round((new Date(`${fin}T00:00:00Z`).getTime() - new Date(`${aujourdhui}T00:00:00Z`).getTime()) / 86_400_000);
}
