// ── Révision et actualisation des prix par les index BTP de l'INSEE ──────────
// Module pur, partagé par l'écran, le serveur et l'export PDF.
//
// Formule paramétrique : C = fixe + Σ poids_i × I_i / I0_i
//   - I0_i : index du mois zéro (mois d'établissement des prix), base du marché ;
//   - I_i  : index du mois retenu ;
//   - fixe + Σ poids_i = 1 (la partie fixe est d'au moins 0,125 en marché public).
//
// Révision (prix révisables) : le mois retenu est celui des travaux de la
// situation, moins un décalage éventuel prévu au CCAP. Actualisation (prix
// fermes actualisables, art. R2112-10 et R2112-11 du code de la commande
// publique) : un coefficient unique, calculé sur l'index du mois de début
// d'exécution moins trois mois, et seulement si ce mois est postérieur au mois
// zéro ; sinon le coefficient vaut 1.
//
// L'INSEE publie les index avec environ trois mois et demi de retard et une
// valeur peut être provisoire. Tant que l'index du mois n'est pas connu, le
// dernier index publié s'applique, et le coefficient est PROVISOIRE : une fois
// les valeurs définitives connues, l'écart se régularise sur une situation
// ultérieure (voir `regularisationsAFaire`).

export type TypeFormule = 'revision' | 'actualisation';
export type ModeArrondi = 'proche' | 'superieur';
export type StatutIndex = 'definitif' | 'provisoire';

export interface IndexFormule {
  code: string;
  poids: number;
  /** Valeur de l'index au mois zéro, saisie : sinon lue dans les index publiés. */
  valeur_base?: number | null;
}

export interface FormuleRevision {
  type: TypeFormule;
  /** Mois zéro, AAAA-MM. */
  mois_zero: string;
  fixe: number;
  indices: IndexFormule[];
  /** Révision : mois de l'index = mois des travaux moins ce décalage (mois). */
  decalage_mois?: number;
  /** Actualisation : début d'exécution (AAAA-MM-JJ), à défaut la date de l'ordre de service. */
  date_debut?: string | null;
  decimales?: number;
  arrondi?: ModeArrondi;
}

/** Une valeur publiée (ou saisie à la main) d'un index pour un mois. */
export interface ValeurIndex {
  code: string;
  periode: string;
  valeur: number;
  statut: StatutIndex;
  source?: 'insee' | 'manuel';
}

/** Ce qui a servi au calcul, figé dans la situation (`revision_indices`). */
export interface IndexApplique {
  code: string;
  poids: number;
  periode_demandee: string;
  /** Mois réellement retenu : celui demandé, ou le dernier publié avant lui. */
  periode: string;
  valeur: number;
  periode_base: string;
  valeur_base: number;
  statut: StatutIndex;
  /** L'index du mois demandé n'était pas publié : le dernier connu s'applique. */
  dernier_connu: boolean;
  source: 'insee' | 'manuel';
}

export interface ResultatCoefficient {
  coefficient: number;
  /** Avant arrondi. */
  brut: number;
  provisoire: boolean;
  periode: string | null;
  indices: IndexApplique[];
  erreurs: string[];
  /** Actualisation : le délai entre le mois zéro et le début ne la déclenche pas. */
  sansObjet?: boolean;
}

export const DECIMALES_DEFAUT = 4;
const PERIODE_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export const estPeriode = (p: unknown): p is string => typeof p === 'string' && PERIODE_RE.test(p);

/** Mois AAAA-MM décalé de `n` mois (négatif pour reculer). */
export function decalerPeriode(periode: string, n: number): string {
  const [a, m] = periode.split('-').map(Number);
  const total = a * 12 + (m - 1) + n;
  const annee = Math.floor(total / 12);
  const mois = total - annee * 12 + 1;
  return `${annee}-${String(mois).padStart(2, '0')}`;
}

/** Mois d'une date AAAA-MM-JJ (ou AAAA-MM), sinon null. */
export function periodeDeDate(date: string | null | undefined): string | null {
  const p = String(date ?? '').slice(0, 7);
  return estPeriode(p) ? p : null;
}

export function libellePeriode(periode: string): string {
  const [a, m] = periode.split('-');
  return `${m}/${a}`;
}

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};

export function arrondirCoefficient(brut: number, decimales = DECIMALES_DEFAUT, mode: ModeArrondi = 'proche'): number {
  const d = Math.min(6, Math.max(0, Math.trunc(decimales)));
  const f = 10 ** d;
  // Le petit epsilon évite qu'un 1,0300000000001 né du calcul flottant monte au millième supérieur.
  const v = mode === 'superieur' ? Math.ceil(brut * f - 1e-9) / f : Math.round(brut * f) / f;
  return Number(v.toFixed(d));
}

/** Normalise une formule venue de la base ou d'un formulaire ; null si inexploitable. */
export function lireFormule(raw: unknown): FormuleRevision | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const indices = Array.isArray(r.indices)
    ? r.indices
      .map((i: any) => ({
        code: String(i?.code ?? '').trim().toUpperCase(),
        poids: num(i?.poids),
        valeur_base: i?.valeur_base === null || i?.valeur_base === undefined || i?.valeur_base === '' ? null : num(i.valeur_base),
      }))
      .filter((i) => i.code)
    : [];
  return {
    type: r.type === 'actualisation' ? 'actualisation' : 'revision',
    mois_zero: estPeriode(r.mois_zero) ? r.mois_zero : '',
    fixe: num(r.fixe),
    indices,
    decalage_mois: Math.max(0, Math.trunc(num(r.decalage_mois))),
    date_debut: typeof r.date_debut === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date_debut) ? r.date_debut : null,
    decimales: r.decimales === undefined || r.decimales === null || r.decimales === '' ? DECIMALES_DEFAUT : Math.trunc(num(r.decimales)),
    arrondi: r.arrondi === 'superieur' ? 'superieur' : 'proche',
  };
}

/** Erreurs de saisie d'une formule (vide : formule valable). */
export function validerFormule(f: FormuleRevision): string[] {
  const erreurs: string[] = [];
  if (!estPeriode(f.mois_zero)) erreurs.push('Le mois zéro est obligatoire (AAAA-MM).');
  if (f.indices.length === 0) erreurs.push('Au moins un index est nécessaire.');
  if (f.indices.length > 12) erreurs.push('Douze index au plus.');
  const codes = new Set<string>();
  for (const i of f.indices) {
    if (!/^[A-Z0-9]{2,8}$/.test(i.code)) erreurs.push(`Code d'index invalide : ${i.code}.`);
    if (codes.has(i.code)) erreurs.push(`Index en double : ${i.code}.`);
    codes.add(i.code);
    if (!(i.poids > 0 && i.poids <= 1)) erreurs.push(`Poids invalide pour ${i.code}.`);
    if (i.valeur_base !== null && i.valeur_base !== undefined && !(i.valeur_base > 0)) erreurs.push(`Valeur de base invalide pour ${i.code}.`);
  }
  if (f.fixe < 0 || f.fixe >= 1) erreurs.push('La partie fixe est comprise entre 0 et 1.');
  const somme = f.fixe + f.indices.reduce((t, i) => t + i.poids, 0);
  if (f.indices.length && Math.abs(somme - 1) > 0.0005) {
    erreurs.push(`La partie fixe et les poids doivent faire 1 (actuellement ${Number(somme.toFixed(4)).toLocaleString('fr-FR')}).`);
  }
  if (f.decimales !== undefined && (f.decimales < 0 || f.decimales > 6)) erreurs.push('De 0 à 6 décimales.');
  if ((f.decalage_mois ?? 0) > 12) erreurs.push('Décalage de 12 mois au plus.');
  return erreurs;
}

/** Index publiés, rangés par code puis par mois, pour les recherches du calcul. */
export type SerieIndex = Map<string, Map<string, ValeurIndex>>;

export function indexerValeurs(valeurs: ValeurIndex[]): SerieIndex {
  const serie: SerieIndex = new Map();
  for (const v of valeurs) {
    if (!estPeriode(v.periode) || !(num(v.valeur) > 0)) continue;
    const code = v.code.toUpperCase();
    if (!serie.has(code)) serie.set(code, new Map());
    serie.get(code)!.set(v.periode, { ...v, code, valeur: num(v.valeur) });
  }
  return serie;
}

/** Valeur du mois demandé, sinon la dernière publiée avant lui. */
export function valeurAuPlusTard(serie: SerieIndex, code: string, periode: string): ValeurIndex | null {
  const mois = serie.get(code.toUpperCase());
  if (!mois) return null;
  const exacte = mois.get(periode);
  if (exacte) return exacte;
  let meilleure: ValeurIndex | null = null;
  for (const v of mois.values()) {
    if (v.periode < periode && (!meilleure || v.periode > meilleure.periode)) meilleure = v;
  }
  return meilleure;
}

/**
 * Mois de l'index retenu pour une situation : celui des travaux (mois de la
 * situation) moins le décalage pour une révision ; début d'exécution moins
 * trois mois pour une actualisation.
 */
export function periodeApplicable(f: FormuleRevision, dateSituation: string | null | undefined, dateOs?: string | null): string | null {
  if (f.type === 'actualisation') {
    const debut = periodeDeDate(f.date_debut || dateOs);
    return debut ? decalerPeriode(debut, -3) : null;
  }
  const mois = periodeDeDate(dateSituation);
  return mois ? decalerPeriode(mois, -(f.decalage_mois ?? 0)) : null;
}

/**
 * Coefficient de la formule pour un mois. `forcer` : valeurs saisies à la main
 * pour ce calcul (par code), qui priment sur les index publiés.
 */
export function calculerCoefficient(
  f: FormuleRevision,
  periode: string | null,
  serie: SerieIndex,
  forcer: Record<string, { valeur: number; valeur_base?: number | null }> = {},
): ResultatCoefficient {
  const erreurs = validerFormule(f);
  const vide = (e: string[], extra: Partial<ResultatCoefficient> = {}): ResultatCoefficient => ({
    coefficient: 1, brut: 1, provisoire: false, periode, indices: [], erreurs: e, ...extra,
  });
  if (erreurs.length) return vide(erreurs);
  if (!periode) {
    return vide([f.type === 'actualisation'
      ? "Date de début d'exécution manquante : l'actualisation ne peut pas se calculer."
      : 'Date de la situation manquante : le mois de l’index ne peut pas se déduire.']);
  }
  if (f.type === 'actualisation' && periode <= f.mois_zero) return vide([], { sansObjet: true });

  const indices: IndexApplique[] = [];
  let somme = f.fixe;
  for (const i of f.indices) {
    const manuel = forcer[i.code];
    const base = manuel?.valeur_base ?? i.valeur_base ?? serie.get(i.code)?.get(f.mois_zero)?.valeur ?? null;
    if (!(base && base > 0)) {
      erreurs.push(`Index ${i.code} du mois zéro (${libellePeriode(f.mois_zero)}) introuvable : saisissez sa valeur.`);
      continue;
    }
    let courant: ValeurIndex | null = manuel && manuel.valeur > 0
      ? { code: i.code, periode, valeur: manuel.valeur, statut: 'provisoire', source: 'manuel' }
      : valeurAuPlusTard(serie, i.code, periode);
    if (!courant) {
      erreurs.push(`Aucune valeur publiée de ${i.code} jusqu'à ${libellePeriode(periode)} : saisissez-la.`);
      continue;
    }
    const dernierConnu = courant.periode !== periode;
    somme += i.poids * courant.valeur / base;
    indices.push({
      code: i.code, poids: i.poids, periode_demandee: periode, periode: courant.periode, valeur: courant.valeur,
      periode_base: f.mois_zero, valeur_base: base,
      // Une valeur saisie à la main reste provisoire tant que l'INSEE ne l'a pas confirmée.
      statut: dernierConnu || courant.source === 'manuel' ? 'provisoire' : courant.statut,
      dernier_connu: dernierConnu,
      source: courant.source === 'manuel' ? 'manuel' : 'insee',
    });
  }
  if (erreurs.length) return vide(erreurs, { indices });
  const brut = Math.round(somme * 1e8) / 1e8;
  return {
    coefficient: arrondirCoefficient(brut, f.decimales, f.arrondi),
    brut,
    provisoire: indices.some((i) => i.statut !== 'definitif'),
    periode,
    indices,
    erreurs: [],
  };
}

/** Index appliqués lus dans une situation (`revision_indices`), tolérant l'ancien format. */
export function lireIndicesAppliques(raw: unknown): IndexApplique[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((i: any) => i && typeof i === 'object' && i.code && estPeriode(i.periode_demandee ?? i.periode))
    .map((i: any) => ({
      code: String(i.code).toUpperCase(),
      poids: num(i.poids),
      periode_demandee: String(i.periode_demandee ?? i.periode),
      periode: String(i.periode ?? i.periode_demandee),
      valeur: num(i.valeur ?? i.valeur_courante),
      periode_base: String(i.periode_base ?? ''),
      valeur_base: num(i.valeur_base),
      statut: i.statut === 'definitif' && !i.provisoire ? 'definitif' : 'provisoire',
      dernier_connu: !!i.dernier_connu,
      source: i.source === 'manuel' ? 'manuel' : 'insee',
    }));
}

/** Contrôle serveur du tableau `revision_indices` envoyé par un client. */
export function validerIndicesAppliques(raw: unknown): { indices: IndexApplique[] | null; error?: string } {
  if (raw === null || raw === undefined) return { indices: null };
  if (!Array.isArray(raw)) return { indices: null, error: 'revision_indices doit être une liste.' };
  if (raw.length > 12) return { indices: null, error: 'Douze index au plus.' };
  const indices = lireIndicesAppliques(raw);
  if (indices.length !== raw.length) return { indices: null, error: 'Index de révision illisible.' };
  if (indices.some((i) => !(i.valeur > 0) || !(i.valeur_base > 0) || !/^[A-Z0-9]{2,8}$/.test(i.code))) {
    return { indices: null, error: 'Valeur d’index invalide.' };
  }
  return { indices };
}

// ── Régularisation des coefficients provisoires ──────────────────────────────

export interface LigneRegularisation {
  situation_id: string;
  numero: number;
  coeff_provisoire: number;
  coeff_definitif: number;
  periode_ht: number;
  montant_ht: number;
}

export interface SituationRevisee {
  id: string;
  numero_situation: number;
  etat: string;
  revision_coeff?: number | string | null;
  revision_indices?: unknown;
  revision_regularisation?: unknown;
}

export function lireRegularisation(raw: unknown): LigneRegularisation[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((l: any) => l && typeof l === 'object' && typeof l.situation_id === 'string')
    .map((l: any) => ({
      situation_id: l.situation_id,
      numero: Math.trunc(num(l.numero)),
      coeff_provisoire: num(l.coeff_provisoire),
      coeff_definitif: num(l.coeff_definitif),
      periode_ht: Math.round(num(l.periode_ht) * 100) / 100,
      montant_ht: Math.round(num(l.montant_ht) * 100) / 100,
    }));
}

export function validerRegularisation(raw: unknown): { lignes: LigneRegularisation[] | null; error?: string } {
  if (raw === null || raw === undefined) return { lignes: null };
  if (!Array.isArray(raw) || raw.length > 200) return { lignes: null, error: 'Régularisation de révision illisible.' };
  const lignes = lireRegularisation(raw);
  if (lignes.length !== raw.length) return { lignes: null, error: 'Régularisation de révision illisible.' };
  return { lignes };
}

/** Somme d'une régularisation, arrondie au centime. */
export const totalRegularisation = (lignes: LigneRegularisation[]): number =>
  Math.round(lignes.reduce((t, l) => t + l.montant_ht, 0) * 100) / 100;

/**
 * Situations certifiées dont le coefficient a été calculé avec des index
 * provisoires, et dont toutes les valeurs DÉFINITIVES sont maintenant
 * publiées : l'écart (travaux de la période × différence des coefficients)
 * est à reporter sur une situation ultérieure. Une situation déjà régularisée
 * par une autre (hors `exclure`, la situation en cours de saisie) n'y figure
 * plus.
 */
export function regularisationsAFaire(
  f: FormuleRevision,
  situations: SituationRevisee[],
  periodeHt: (s: SituationRevisee) => number,
  serie: SerieIndex,
  exclure?: string,
): LigneRegularisation[] {
  const dejaFaites = new Set<string>();
  for (const s of situations) {
    if (s.id === exclure) continue;
    for (const l of lireRegularisation(s.revision_regularisation)) dejaFaites.add(l.situation_id);
  }
  const lignes: LigneRegularisation[] = [];
  for (const s of situations) {
    if (s.id === exclure || (s.etat !== 'Validée' && s.etat !== 'Payée') || dejaFaites.has(s.id)) continue;
    const appliques = lireIndicesAppliques(s.revision_indices);
    if (!appliques.length || !appliques.some((i) => i.statut !== 'definitif')) continue;
    const periode = appliques[0].periode_demandee;
    // Recalcul sur les seules valeurs définitives du mois demandé, à la même base.
    const definitives: Record<string, { valeur: number; valeur_base: number }> = {};
    let complet = true;
    for (const i of appliques) {
      const v = serie.get(i.code)?.get(periode);
      if (!v || v.statut !== 'definitif') { complet = false; break; }
      definitives[i.code] = { valeur: v.valeur, valeur_base: i.valeur_base };
    }
    if (!complet) continue;
    const brut = f.fixe + appliques.reduce((t, i) => t + i.poids * definitives[i.code].valeur / definitives[i.code].valeur_base, 0);
    const coeffDefinitif = arrondirCoefficient(Math.round(brut * 1e8) / 1e8, f.decimales, f.arrondi);
    const coeffProvisoire = num(s.revision_coeff) || 1;
    const base = periodeHt(s);
    const montant = Math.round(base * (coeffDefinitif - coeffProvisoire) * 100) / 100;
    lignes.push({
      situation_id: s.id, numero: s.numero_situation,
      coeff_provisoire: coeffProvisoire, coeff_definitif: coeffDefinitif,
      periode_ht: base, montant_ht: montant,
    });
  }
  return lignes.sort((a, b) => a.numero - b.numero);
}

/** Phrase courte qui décrit les index d'un coefficient, pour le certificat. */
export function resumeIndices(indices: IndexApplique[]): string {
  return indices
    .map((i) => {
      const etat = i.dernier_connu
        ? `dernier connu ${libellePeriode(i.periode)}, provisoire`
        : i.statut === 'provisoire' ? 'provisoire' : 'définitif';
      return `${i.code} ${libellePeriode(i.periode_demandee)} = ${i.valeur.toLocaleString('fr-FR')} (${etat}) / ${i.valeur_base.toLocaleString('fr-FR')}`;
    })
    .join(' ; ');
}
