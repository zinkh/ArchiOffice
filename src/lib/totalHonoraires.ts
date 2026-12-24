// Total des honoraires d'une proposition : LE calcul, partagé par l'écran, le PDF, l'export,
// le contrat et le serveur. Pur, sans DOM.
//
// Deux montants, jamais confondus :
//  - `fee_gross` : la BASE au pourcentage (travaux x % x complexité), avant remise. Elle seule
//    dimensionne les missions de base ; ajouter un forfait ne la change jamais.
//  - `amount` : le total net HT, c'est-à-dire la somme de TOUTES les missions (base, exécution,
//    complémentaires, toutes tranches), puis la remise, puis l'arrondi.
//
// Ancien format : `amount` ne portait que la base, et les missions de base étaient enregistrées
// remise déjà déduite. Une répartition sans la marque `montants: 'bruts'` est donc ramenée au
// montant avant remise avant tout calcul, pour ne jamais déduire la remise deux fois.
import type { FeeDistributionMission } from './feeDistribution';
import { applyDiscount, roundFee, type DiscountMode, type FeeRounding } from './proposalFees';
import { donneesPourContrat, lireDonnees, totauxParTranche, tranchesActives, type DonneesTranches } from './tranches';

export const MONTANTS_BRUTS = 'bruts';
const TVA_PAR_DEFAUT = 20;
const CATEGORIE_BASE = 'Mission base';

type Nombre = number | string | null | undefined;

export interface DocHonoraires {
  amount?: Nombre;
  fee_gross?: Nombre;
  fee_distribution?: string | null;
  fee_rounding?: string | null;
  discount_mode?: string | null;
  discount_value?: Nombre;
  vat_rate?: Nombre;
  decimal_precision?: number | null;
}

export interface TotalHonoraires {
  /** Missions de base (ou montant global sans répartition), avant remise. */
  base: number;
  /** Missions d'exécution et complémentaires, avant remise. */
  forfaits: number;
  /** Total HT avant remise : base + forfaits. */
  brut: number;
  remise: number;
  /** Écart dû au seul arrondi, quand aucune remise ne l'absorbe (peut être négatif). */
  arrondi: number;
  netHT: number;
  tauxTVA: number;
  tva: number;
  ttc: number;
  tranchesActives: boolean;
  ferme: number;
  conditionnel: number;
  /** Faux si tranches fermes + conditionnelles ne font pas le total avant remise. */
  coherent: boolean;
  /** Répartition aux montants avant remise ; null sans répartition chiffrée. */
  donnees: DonneesTranches | null;
}

/** Nombre fini, texte numérique compris (colonnes NUMERIC) ; tout le reste vaut 0. */
function nombre(v: unknown): number {
  const n = typeof v === 'string' && v.trim() ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
}
const renseigne = (v: unknown): boolean => v !== null && v !== undefined && v !== '';
const cents = (n: number): number => roundFee(n, 'none');
const somme = (missions: Array<{ amount?: unknown }>): number =>
  cents(missions.reduce((s, m) => s + cents(nombre(m.amount)), 0));
const estBase = (m: { category?: string }): boolean => m.category === CATEGORIE_BASE;

/**
 * Ramène les missions de base à `cible`, au prorata de leurs montants, ou de leurs pourcentages
 * tant que rien n'est chiffré. Le reste d'arrondi va à la dernière mission de base chiffrée. Les forfaits
 * ne bougent jamais.
 */
export function ajusterBase<M extends FeeDistributionMission>(missions: M[], cible: number, precision?: number | null): M[] {
  const bases = missions.filter(estBase);
  if (bases.length === 0) return missions;
  const decimales = typeof precision === 'number' && precision >= 0 && precision <= 6 ? precision : 2;
  const actuel = somme(bases);
  const part = (m: M): number => {
    if (bases.length === 1) return 1;
    if (actuel !== 0) return nombre(m.amount) / actuel;
    return (m.default_pct ? m.default_pct : 100 / bases.length) / 100;
  };
  const ajustees = missions.map(m => (estBase(m) ? { ...m, amount: Number((cible * part(m)).toFixed(decimales)) } : m));
  const reste = cents(cible - somme(ajustees.filter(estBase)));
  // Au-delà du seul arrondi, l'écart est voulu (pourcentages dont la somme ne fait pas 100).
  if (reste === 0 || Math.abs(reste) > (bases.length * 10 ** -decimales) / 2 + 0.005) return ajustees;
  const derniere = ajustees.map(m => estBase(m) && nombre(m.amount) !== 0).lastIndexOf(true);
  return ajustees.map((m, i) => (i === derniere ? { ...m, amount: cents(nombre(m.amount) + reste) } : m));
}

/** Applique les pourcentages du guide MOP aux missions qu'il connaît ; seul l'écart de centimes est soldé. */
export function appliquerGuidePhases<M extends FeeDistributionMission>(
  missions: M[], guide: ReadonlyArray<{ id: string; pct: number }>, base: number, precision?: number | null,
): M[] {
  const chiffrees = missions.map(m => {
    const pct = guide.find(p => p.id === m.id)?.pct;
    return pct === undefined ? m : { ...m, default_pct: pct, amount: Number((base * (pct / 100)).toFixed(precision ?? 2)) };
  });
  const bases = chiffrees.filter(estBase);
  const ecartArrondi = (bases.length * 10 ** -(precision ?? 2)) / 2 + 0.005;
  return Math.abs(somme(bases) - base) <= ecartArrondi ? ajusterBase(chiffrees, base, precision) : chiffrees;
}

/** Mission ni chiffrée ni au pourcentage : jamais retenue, elle ne figure pas dans les documents. */
export const estMissionVide = (m: { amount?: unknown; default_pct?: unknown }): boolean =>
  cents(nombre(m.amount)) === 0 && nombre(m.default_pct) === 0;

/** Montant avant remise qui donne ce net (montant global connu, brut jamais enregistré). */
function brutDepuisNet(net: number, doc: DocHonoraires): number {
  const valeur = Math.max(0, nombre(doc.discount_value));
  if (doc.discount_mode === 'percent' && valeur < 100) return cents(net / (1 - valeur / 100));
  if (doc.discount_mode === 'amount') return cents(net + valeur);
  return net;
}

/** Montant attendu des missions de base d'une répartition à l'ancien format ; null : les garder telles quelles. */
function cibleAncienFormat(doc: DocHonoraires, bases: FeeDistributionMission[]): number | null {
  const montant = nombre(doc.amount);
  const brut = nombre(doc.fee_gross);
  const actuel = somme(bases);
  if (actuel === 0) return brut || brutDepuisNet(montant, doc) || null;
  const proche = (cible: number) => cible > 0 && Math.abs(actuel - cible) <= bases.length * 0.005 + 0.005;
  if (proche(brut)) return brut;
  if (proche(montant)) return brut > montant ? brut : montant;
  return null;
}

/** Répartition aux montants avant remise, marquée comme telle ; null sans répartition chiffrée. */
export function normaliserRepartition(doc: DocHonoraires): DonneesTranches | null {
  const lues = lireDonnees(doc.fee_distribution);
  if (!lues || lues.missions.length === 0) return null;
  if (lues.montants === MONTANTS_BRUTS) return lues;
  const bases = lues.missions.filter(estBase);
  // Un montant global sans aucune mission pour le porter n'est pas une répartition à 0 €.
  if (bases.length === 0 && somme(lues.missions) === 0 && nombre(doc.amount) !== 0) return null;
  const cible = bases.length > 0 ? cibleAncienFormat(doc, bases) : null;
  const missions = cible === null ? lues.missions : ajusterBase(lues.missions, cible, null);
  return { ...lues, montants: MONTANTS_BRUTS, missions };
}

export function totalHonoraires(doc: DocHonoraires): TotalHonoraires {
  const donnees = normaliserRepartition(doc);
  const actives = tranchesActives(donnees ?? lireDonnees(doc.fee_distribution));
  const base = donnees
    ? somme(donnees.missions.filter(estBase))
    : cents(renseigne(doc.fee_gross) ? nombre(doc.fee_gross) : nombre(doc.amount));
  const forfaits = donnees ? somme(donnees.missions.filter(m => !estBase(m))) : 0;
  const brut = cents(base + forfaits);
  // Un montant global enregistré sans son brut est déjà net : ni remise ni arrondi à refaire.
  const dejaNet = !donnees && !renseigne(doc.fee_gross);
  const { remise, arrondi, netHT } = dejaNet
    ? { remise: 0, arrondi: 0, netHT: brut }
    : applyDiscount(brut, {
      rounding: doc.fee_rounding as FeeRounding | null, discountMode: doc.discount_mode as DiscountMode | null,
      discountValue: nombre(doc.discount_value),
    });
  const tauxTVA = renseigne(doc.vat_rate) ? nombre(doc.vat_rate) : TVA_PAR_DEFAUT;
  const tva = cents(netHT * (tauxTVA / 100));
  const { ferme, conditionnel } = totauxParTranche(donnees);
  return {
    base, forfaits, brut, remise, arrondi, netHT, tauxTVA, tva, ttc: cents(netHT + tva),
    tranchesActives: actives, ferme, conditionnel,
    coherent: !actives || Math.abs(ferme + conditionnel - brut) < 0.005,
    donnees,
  };
}

/** Le document avec son total à jour et sa répartition avant remise. Idempotent, n'écrit rien en base. */
export function avecTotauxHonoraires<T extends DocHonoraires>(doc: T): T {
  if (!renseigne(doc.amount) && !renseigne(doc.fee_gross) && !lireDonnees(doc.fee_distribution)) return doc;
  const t = totalHonoraires(doc);
  return {
    ...doc,
    amount: t.netHT,
    fee_gross: renseigne(doc.fee_gross) ? nombre(doc.fee_gross) : t.donnees ? t.base : brutDepuisNet(t.netHT, doc),
    ...(t.donnees ? { fee_distribution: JSON.stringify(t.donnees) } : {}),
  };
}

/** Document dont on impose le total net HT : les missions de base absorbent la différence, pas les forfaits. */
function avecMontantImpose<T extends DocHonoraires>(doc: T, net: number): T {
  const brut = brutDepuisNet(net, doc);
  const { donnees, forfaits } = totalHonoraires(doc);
  if (!donnees) return { ...doc, amount: net, fee_gross: brut };
  const base = cents(brut - forfaits);
  if (base < 0 || !donnees.missions.some(estBase)) return doc;
  return {
    ...doc, fee_gross: base,
    fee_distribution: JSON.stringify({ ...donnees, missions: ajusterBase(donnees.missions, base, doc.decimal_precision) }),
  };
}

const CHAMPS = ['fee_distribution', 'amount', 'fee_gross', 'fee_rounding', 'discount_mode', 'discount_value'] as const;
type ChampsHonoraires = Pick<DocHonoraires, 'amount' | 'fee_gross' | 'fee_distribution'>;

/**
 * Colonnes d'honoraires à écrire pour une modification : le total enregistré suit toujours les
 * missions, quel que soit l'auteur (écran, agent, connecteur). Vide si rien ne touche aux honoraires.
 */
export function honorairesAEnregistrer(ancien: DocHonoraires, patch: DocHonoraires): ChampsHonoraires {
  if (!CHAMPS.some(c => patch[c] !== undefined)) return {};
  const avant = avecTotauxHonoraires(ancien);
  let apres: DocHonoraires;
  if (patch.fee_distribution !== undefined) {
    // Un brut ou un montant fourni avec la répartition la décrit ; sinon ceux déjà enregistrés.
    const brut = renseigne(patch.fee_gross) ? patch.fee_gross : patch.amount !== undefined ? null : avant.fee_gross;
    apres = { ...ancien, ...patch, fee_gross: brut };
  } else {
    apres = { ...avant, ...patch, amount: avant.amount, fee_distribution: avant.fee_distribution };
    const impose = patch.amount !== undefined && patch.fee_gross === undefined && nombre(patch.amount) !== nombre(avant.amount);
    if (impose) apres = avecMontantImpose(apres, nombre(patch.amount));
  }
  const { amount, fee_gross, fee_distribution } = avecTotauxHonoraires(apres);
  return { amount, fee_gross, ...(fee_distribution !== undefined ? { fee_distribution } : {}) };
}

/** Périmètre repris au contrat : ses missions, son montant net HT, et le rapport net / avant remise. */
export function honorairesDuContrat(doc: DocHonoraires): { donnees: DonneesTranches | null; montant: number; coefficient: number } {
  const t = totalHonoraires(doc);
  const coefficient = t.brut > 0 ? t.netHT / t.brut : 1;
  if (t.donnees && t.tranchesActives && t.donnees.contrat_tranches === 'ferme') {
    return { donnees: donneesPourContrat(t.donnees), montant: cents(t.ferme * coefficient), coefficient };
  }
  return { donnees: t.donnees, montant: t.netHT, coefficient };
}
