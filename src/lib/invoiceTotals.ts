// ── Montants d'une facture : une seule règle de calcul ──────────────────────
// HT, TVA et TTC se déduisent du contenu de la facture (ses lignes, à défaut
// son montant HT et son taux) et ne sont jamais recopiés du navigateur. Le
// serveur (server/routes/invoices.ts), le générateur, le PDF et le Factur-X
// partagent ce module : deux calculs séparés finissent par diverger, et une
// facture partie avec une TVA à zéro ne se rattrape que par un avoir.

export const TAUX_TVA_DEFAUT = 20;

export interface LigneMontant {
  quantity?: number | string | null;
  unit_price?: number | string | null;
  vat_rate?: number | string | null;
}

export interface VentilationTva { taux: number; base: number; montant: number }

export interface MontantsFacture {
  net: number;
  /** TVA par taux, dans l'ordre croissant des taux. */
  tva: VentilationTva[];
  vat: number;
  gross: number;
}

const nombre = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Arrondi au centime, symétrique pour les avoirs (montants négatifs). */
export function arrondiCentime(valeur: unknown): number {
  const n = nombre(valeur);
  const arrondi = Math.round((Math.abs(n) + Number.EPSILON) * 100 + 1e-7) / 100;
  return n < 0 && arrondi !== 0 ? -arrondi : arrondi;
}

/** Taux de TVA lisible : 0 est un vrai taux (non assujetti), seul l'absent prend le défaut. */
export function tauxTvaOu(valeur: unknown, defaut: number = TAUX_TVA_DEFAUT): number {
  if (valeur === null || valeur === undefined || valeur === '') return defaut;
  const n = Number(valeur);
  return Number.isFinite(n) ? n : defaut;
}

/** Taux facturé par un membre du groupement (contrat) : 0 quand il n'est pas assujetti. */
export const tauxTvaMembre = (m: { tva_applicable?: boolean; tva_rate?: number | null }): number =>
  m.tva_applicable === false ? 0 : tauxTvaOu(m.tva_rate);

/** Montant HT d'une ligne, arrondi au centime comme il est imprimé. */
export const totalLigne = (ligne: LigneMontant): number =>
  arrondiCentime(nombre(ligne.quantity) * nombre(ligne.unit_price));

/** Totaux d'après les lignes : la TVA se calcule par taux, sur la base cumulée. */
export function montantsDesLignes(lignes: readonly LigneMontant[], tauxDefaut: number = TAUX_TVA_DEFAUT): MontantsFacture {
  const bases = new Map<number, number>();
  for (const ligne of lignes) {
    const taux = tauxTvaOu(ligne.vat_rate, tauxDefaut);
    bases.set(taux, (bases.get(taux) ?? 0) + totalLigne(ligne));
  }
  const tva = [...bases.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([taux, base]) => ({ taux, base: arrondiCentime(base), montant: arrondiCentime(base * taux / 100) }));
  const net = arrondiCentime(tva.reduce((s, t) => s + t.base, 0));
  const vat = arrondiCentime(tva.reduce((s, t) => s + t.montant, 0));
  return { net, tva, vat, gross: arrondiCentime(net + vat) };
}

/** Totaux d'une facture sans ligne : son montant HT au taux de l'en-tête. */
export const montantsDuHt = (ht: unknown, taux: unknown): MontantsFacture =>
  montantsDesLignes([{ quantity: 1, unit_price: arrondiCentime(ht), vat_rate: tauxTvaOu(taux) }]);

/** TTC à afficher : une facture ancienne enregistrée sans TTC ne s'affiche pas à zéro. */
export function montantTtc(facture: { amount?: unknown; total_amount?: unknown; vat_rate?: unknown }): number {
  const ttc = nombre(facture.total_amount);
  return ttc !== 0 ? ttc : montantsDuHt(facture.amount, facture.vat_rate).gross;
}

/** Écart admis entre un total envoyé (non arrondi) et le total calculé ligne à ligne. */
const tolerance = (nbLignes: number) => 0.0051 * (nbLignes + 1);

/** Le montant HT enregistré correspond-il à la somme des lignes ? Sans ligne, rien à comparer. */
export function lignesConformes(montantHt: unknown, lignes: readonly LigneMontant[]): boolean {
  return lignes.length === 0
    || Math.abs(montantsDesLignes(lignes).net - nombre(montantHt)) <= tolerance(lignes.length);
}

const cleLigne = (l: LigneMontant & { description?: string | null }) =>
  JSON.stringify([l.description ?? '', nombre(l.quantity), nombre(l.unit_price), tauxTvaOu(l.vat_rate)]);

/** Mêmes lignes, quel que soit leur ordre de lecture en base. */
export function memesLignes(
  a: readonly (LigneMontant & { description?: string | null })[],
  b: readonly (LigneMontant & { description?: string | null })[],
): boolean {
  if (a.length !== b.length) return false;
  const cles = b.map(cleLigne).sort();
  return a.map(cleLigne).sort().every((cle, i) => cle === cles[i]);
}

export interface LigneFacture extends LigneMontant { description?: string | null }

/**
 * Lignes à éditer dans le générateur. Une facture sans ligne (créée par son
 * seul montant, ou depuis une note d'honoraires) s'ouvre sur une ligne unique
 * au montant et au taux de la facture, jamais à zéro ni à 20 % d'office.
 */
export function lignesPourEdition<T extends LigneFacture>(
  facture: { amount?: unknown; vat_rate?: unknown; description?: string | null; items?: T[] | null },
  descriptionDefaut: string,
): (T | { id: string; description: string; quantity: number; unit_price: number; vat_rate: number })[] {
  if (facture.items?.length) return facture.items;
  return [{
    id: crypto.randomUUID(), description: facture.description || descriptionDefaut, quantity: 1,
    unit_price: arrondiCentime(facture.amount), vat_rate: tauxTvaOu(facture.vat_rate),
  }];
}

export interface DemandeMontants {
  amount?: number | null;
  tax_amount?: number | null;
  total_amount?: number | null;
  vat_rate?: number | null;
  items?: LigneFacture[];
}

export type ResultatMontants =
  | { ok: false; status: 400 | 409; code: string; error: string }
  | {
    ok: true;
    amount: number;
    tax_amount: number;
    total_amount: number;
    vat_rate: number;
    /** Lignes à enregistrer à la place des lignes actuelles ; absent = lignes inchangées. */
    items?: LigneFacture[];
  };

const refus = (status: 400 | 409, code: string, error: string): ResultatMontants => ({ ok: false, status, code, error });
const euros = (n: number) => `${n.toFixed(2).replace('.', ',')} €`;

/**
 * Montants à enregistrer pour une facture nouvelle ou en brouillon.
 *
 * `existante` porte la facture en base (null à la création). Un total reçu
 * égal à celui déjà en base est une valeur recopiée par l'écran, pas une
 * saisie : il est recalculé sans bruit. Un total différent ET incohérent avec
 * le contenu est refusé, jamais enregistré tel quel.
 */
export function resoudreMontants(
  demande: DemandeMontants,
  existante: (DemandeMontants & { items: LigneFacture[] }) | null = null,
): ResultatMontants {
  const lignesActuelles = existante?.items ?? [];
  const tauxActuel = tauxTvaOu(existante?.vat_rate);
  const tauxEntete = tauxTvaOu(demande.vat_rate, tauxActuel);
  const recopie = (recu: number | null | undefined, enBase: number | null | undefined) =>
    recu === null || recu === undefined || (existante !== null && arrondiCentime(recu) === arrondiCentime(enBase));

  const montantSaisi = !recopie(demande.amount, existante?.amount);
  const tauxChange = existante !== null && tauxEntete !== tauxActuel;

  let lignes: LigneFacture[] = demande.items ?? lignesActuelles;
  let remplacer = demande.items !== undefined;

  if (!remplacer && lignes.length > 0) {
    if (montantSaisi && !lignesConformes(demande.amount, lignes)) {
      if (lignes.length > 1) {
        return refus(409, 'INVOICE_HAS_LINES', 'Cette facture comporte plusieurs lignes : modifiez son montant dans le générateur de facture, ligne par ligne.');
      }
      lignes = [{ ...lignes[0], quantity: 1, unit_price: arrondiCentime(demande.amount) }];
      remplacer = true;
    }
    if (tauxChange) {
      lignes = lignes.map(l => tauxTvaOu(l.vat_rate, tauxActuel) === tauxActuel ? { ...l, vat_rate: tauxEntete } : l);
      remplacer = true;
    }
  }

  // Lignes anciennes qui ne correspondent pas au montant et qu'on ne modifie
  // pas ici : le montant HT fait foi, il n'est jamais changé en silence.
  const lignesFontFoi = lignes.length > 0
    && (demande.items !== undefined || lignesConformes(demande.amount ?? existante?.amount, lignes));
  const totaux = lignesFontFoi
    ? montantsDesLignes(lignes, tauxEntete)
    : montantsDuHt(demande.amount ?? existante?.amount, tauxEntete);

  const ecartMax = tolerance(lignes.length);
  const incoherent = (recu: number | null | undefined, enBase: number | null | undefined, calcule: number) =>
    !recopie(recu, enBase) && Math.abs(nombre(recu) - calcule) > ecartMax;
  if (incoherent(demande.amount, existante?.amount, totaux.net)) {
    return refus(400, 'INVOICE_TOTAL_MISMATCH', `Le montant HT envoyé (${euros(nombre(demande.amount))}) ne correspond pas aux lignes de la facture (${euros(totaux.net)}).`);
  }
  if (incoherent(demande.tax_amount, existante?.tax_amount, totaux.vat) || incoherent(demande.total_amount, existante?.total_amount, totaux.gross)) {
    return refus(400, 'INVOICE_TOTAL_MISMATCH', `Les totaux envoyés ne correspondent pas au contenu de la facture : TVA ${euros(totaux.vat)}, total TTC ${euros(totaux.gross)}.`);
  }

  return {
    ok: true,
    amount: totaux.net,
    tax_amount: totaux.vat,
    total_amount: totaux.gross,
    // Un seul taux sur les lignes : l'en-tête porte ce taux.
    vat_rate: lignesFontFoi && totaux.tva.length === 1 ? totaux.tva[0].taux : tauxEntete,
    ...(remplacer ? { items: lignes.map(l => ({ ...l, vat_rate: tauxTvaOu(l.vat_rate, tauxEntete) })) } : {}),
  };
}
