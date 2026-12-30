// TVA à verser mois par mois : TVA collectée sur les honoraires moins TVA
// déductible sur les achats, avec report du crédit d'un mois sur l'autre.
// Logique pure, partagée par le serveur (server/routes/tva.ts), l'écran et l'export.
//
// Règle par défaut des prestations de services : la TVA est due au mois de
// l'ENCAISSEMENT (CGI, art. 269, 2, c). Avec l'option pour les débits, elle est
// due au mois de la facture. Les montants déclarés sont arrondis à l'euro, ligne
// par ligne, comme sur la déclaration CA3 (n° 3310).
import { arrondiCentime, lignesConformes, montantsDesLignes, montantsDuHt, tauxTvaOu, type LigneMontant } from './invoiceTotals';
import { countedInvoices, isIssued, isPaid } from './dashboardMetrics';

export type RegimeTva = 'encaissements' | 'debits';

export interface FactureTva {
  id: string;
  invoice_number?: string | null;
  affaire_invoice_number?: string | null;
  status?: string | null;
  invoice_type?: string | null;
  issue_date?: string | null;
  amount?: number | null;
  tax_amount?: number | null;
  total_amount?: number | null;
  vat_rate?: number | null;
  corrects_invoice_id?: string | null;
  project_name?: string | null;
  description?: string | null;
  items?: LigneMontant[];
}

export interface EncaissementTva {
  id: string;
  invoice_id: string;
  date_encaissement: string;
  montant_ttc: number;
  montant_tva?: number | null;
  source?: string;
}

export interface AchatTva {
  id: string;
  date_piece: string;
  date_deduction: string;
  fournisseur?: string | null;
  libelle?: string | null;
  categorie?: string | null;
  montant_ht: number;
  montant_tva: number;
  taux_deduction: number;
  immobilisation: boolean;
  source?: string;
  modifie?: boolean;
}

export interface Tranche { taux: number; base: number; tva: number }

export interface LigneCollectee {
  invoice_id: string;
  encaissement_id: string | null;
  date: string;
  numero: string;
  affaire: string;
  ttc: number;
  /** TVA saisie sur l'encaissement ; null quand elle se déduit de la facture. */
  tva_saisie: number | null;
  tranches: Tranche[];
}

/** Chiffres à reporter sur la CA3, arrondis à l'euro. */
export interface ChiffresDeclaration {
  collectee: Tranche[];
  brute: number;
  deductibleImmobilisations: number;
  deductibleBiens: number;
  creditAnterieur: number;
  aPayer: number;
  /** Crédit du mois, avant remboursement demandé. */
  credit: number;
  remboursement: number;
  creditReporte: number;
}

export interface Declaration { mois: string; chiffres: ChiffresDeclaration; declared_at?: string }

export interface MoisTva {
  mois: string;
  collectee: LigneCollectee[];
  achats: AchatTva[];
  calcul: ChiffresDeclaration;
  declaration: Declaration | null;
  /** Le calcul ne donne plus les chiffres déclarés : pièce ajoutée ou corrigée depuis. */
  ecart: boolean;
}

export type MotifAlerte = 'date_manquante' | 'tva_nulle' | 'annulee_encaissee';
export interface AlerteTva { motif: MotifAlerte; facture: FactureTva; montant: number }

export interface DonneesTva {
  regime: RegimeTva;
  factures: readonly FactureTva[];
  encaissements: readonly EncaissementTva[];
  achats: readonly AchatTva[];
  declarations: readonly Declaration[];
  moisDebut?: string | null;
  creditInitial?: number;
}

const TAUX_CONNUS = [20, 10, 8.5, 5.5, 2.1];
const euro = (n: number) => { const r = Math.round(Math.abs(n) + 1e-9); return n < 0 && r !== 0 ? -r : r; };
const moisDe = (date: string | null | undefined) => String(date ?? '').slice(0, 7);
const somme = <T,>(liste: readonly T[], f: (x: T) => number) => liste.reduce((s, x) => s + f(x), 0);
const MOIS_MAX = 240;

export const estMois = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

export function ajouterMois(mois: string, n: number): string {
  const [a, m] = mois.split('-').map(Number);
  const total = a * 12 + m - 1 + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

/** Taux d'après les montants : une facture importée de Zoho n'a pas de taux enregistré. */
function tauxDeduit(base: number, tva: number): number {
  if (!tva || !base) return 0;
  const brut = (tva / base) * 100;
  const connu = TAUX_CONNUS.find(t => Math.abs(t - brut) < 0.3);
  return connu ?? Math.round(brut * 100) / 100;
}

const tranche = (ttc: number, tva: number): Tranche => {
  const base = arrondiCentime(ttc - tva);
  return { taux: tauxDeduit(base, tva), base, tva: arrondiCentime(tva) };
};

/** TTC et ventilation par taux d'une facture entière. */
export function ventilationFacture(f: FactureTva): { ttc: number; tranches: Tranche[] } {
  const lignes = f.items ?? [];
  if (lignes.length > 1 && lignesConformes(f.amount, lignes)) {
    const m = montantsDesLignes(lignes, tauxTvaOu(f.vat_rate));
    if (m.tva.length > 1) return { ttc: m.gross, tranches: m.tva.map(t => ({ taux: t.taux, base: t.base, tva: t.montant })) };
  }
  // Facture ancienne enregistrée sans TTC : son HT et son taux font foi.
  if (!Number(f.total_amount)) {
    const m = montantsDuHt(f.amount, f.vat_rate);
    return { ttc: m.gross, tranches: [tranche(m.gross, m.vat)] };
  }
  const ttc = arrondiCentime(f.total_amount);
  return { ttc, tranches: [tranche(ttc, arrondiCentime(f.tax_amount))] };
}

/** Part de chaque taux dans un encaissement, au prorata du TTC de la facture. */
export function ventilationEncaissement(f: FactureTva, e: EncaissementTva): Tranche[] {
  const recu = arrondiCentime(e.montant_ttc);
  if (e.montant_tva !== null && e.montant_tva !== undefined) return [tranche(recu, Number(e.montant_tva))];
  const { ttc, tranches } = ventilationFacture(f);
  if (!ttc) return [tranche(recu, 0)];
  return tranches.map(t => {
    const tva = arrondiCentime(t.tva * recu / ttc);
    return { taux: t.taux, base: arrondiCentime((t.base + t.tva) * recu / ttc - tva), tva };
  });
}

/** TVA réellement récupérable sur un achat. */
export const tvaDeductible = (a: AchatTva): number => arrondiCentime(Number(a.montant_tva) * Number(a.taux_deduction) / 100);

const numeroDe = (f: FactureTva) => f.invoice_number || f.affaire_invoice_number || f.id.slice(0, 8);

function lignesCollectees(d: DonneesTva): LigneCollectee[] {
  const comptees = countedInvoices(d.factures);
  const ligne = (f: FactureTva, date: string, ttc: number, tranches: Tranche[], e: EncaissementTva | null): LigneCollectee => ({
    invoice_id: f.id, encaissement_id: e?.id ?? null, tva_saisie: e?.montant_tva ?? null, date: date.slice(0, 10), numero: numeroDe(f),
    affaire: f.project_name || f.description || '', ttc, tranches,
  });
  if (d.regime === 'debits') {
    return comptees.filter(f => f.issue_date).map(f => {
      const v = ventilationFacture(f);
      return ligne(f, f.issue_date as string, v.ttc, v.tranches, null);
    });
  }
  const parId = new Map(comptees.map(f => [f.id, f]));
  return d.encaissements.flatMap(e => {
    const f = parId.get(e.invoice_id);
    return f ? [ligne(f, e.date_encaissement, arrondiCentime(e.montant_ttc), ventilationEncaissement(f, e), e)] : [];
  });
}

/** Factures qui faussent le calcul tant qu'elles ne sont pas complétées. */
export function alertesTva(d: DonneesTva): AlerteTva[] {
  const recus = new Map<string, EncaissementTva[]>();
  for (const e of d.encaissements) recus.set(e.invoice_id, [...(recus.get(e.invoice_id) ?? []), e]);
  const comptees = new Set(countedInvoices(d.factures).map(f => f.id));
  const alertes: AlerteTva[] = [];
  for (const f of d.factures) {
    const paiements = recus.get(f.id) ?? [];
    if (!comptees.has(f.id)) {
      if (!isIssued(f) && f.status === 'Cancelled' && paiements.length) {
        alertes.push({ motif: 'annulee_encaissee', facture: f, montant: arrondiCentime(somme(paiements, p => Number(p.montant_ttc))) });
      }
      continue;
    }
    const { ttc, tranches } = ventilationFacture(f);
    const reste = arrondiCentime(ttc - somme(paiements, p => Number(p.montant_ttc)));
    // Un encaissement partiel d'une facture soldée ailleurs (avoir imputé) n'est pas une erreur.
    if (d.regime === 'encaissements' && isPaid(f) && !paiements.length && reste !== 0) {
      alertes.push({ motif: 'date_manquante', facture: f, montant: reste });
    }
    const tvaConnue = tranches.some(t => t.tva !== 0)
      || (d.regime === 'encaissements' && (!paiements.length || paiements.every(p => p.montant_tva !== null && p.montant_tva !== undefined)));
    if (ttc !== 0 && !tvaConnue) alertes.push({ motif: 'tva_nulle', facture: f, montant: ttc });
  }
  return alertes;
}

function calculer(collectee: readonly LigneCollectee[], achats: readonly AchatTva[], creditAnterieur: number, remboursement: number): ChiffresDeclaration {
  const parTaux = new Map<number, { base: number; tva: number }>();
  for (const t of collectee.flatMap(l => l.tranches)) {
    const c = parTaux.get(t.taux) ?? { base: 0, tva: 0 };
    parTaux.set(t.taux, { base: c.base + t.base, tva: c.tva + t.tva });
  }
  const tranches = [...parTaux.entries()].sort((a, b) => b[0] - a[0])
    .map(([taux, c]) => ({ taux, base: euro(c.base), tva: euro(c.tva) }));
  const brute = somme(tranches, t => t.tva);
  const deductibleImmobilisations = euro(somme(achats.filter(a => a.immobilisation), tvaDeductible));
  const deductibleBiens = euro(somme(achats.filter(a => !a.immobilisation), tvaDeductible));
  const solde = brute - deductibleImmobilisations - deductibleBiens - creditAnterieur;
  const credit = Math.max(0, -solde);
  const rembourse = Math.min(credit, Math.max(0, euro(remboursement)));
  return {
    collectee: tranches, brute, deductibleImmobilisations, deductibleBiens, creditAnterieur,
    aPayer: Math.max(0, solde), credit, remboursement: rembourse, creditReporte: credit - rembourse,
  };
}

const memesChiffres = (a: ChiffresDeclaration, b: ChiffresDeclaration) =>
  a.brute === b.brute && a.deductibleImmobilisations === b.deductibleImmobilisations
  && a.deductibleBiens === b.deductibleBiens && a.creditAnterieur === b.creditAnterieur
  && a.aPayer === b.aPayer && a.credit === b.credit;

/**
 * Tous les mois, du premier mois calculé à `jusqua`. Un mois déclaré reporte le
 * crédit de SA déclaration, pas du calcul du jour : une pièce ajoutée après coup
 * ne change pas en silence les mois suivants.
 */
export function moisTva(d: DonneesTva, jusqua: string): MoisTva[] {
  const collectee = lignesCollectees(d);
  const groupe = <T,>(liste: readonly T[], cle: (x: T) => string) => {
    const m = new Map<string, T[]>();
    for (const x of liste) { const k = cle(x); m.set(k, [...(m.get(k) ?? []), x]); }
    return m;
  };
  const parMois = groupe(collectee, l => moisDe(l.date));
  const achatsParMois = groupe(d.achats, a => moisDe(a.date_deduction));
  const declarations = new Map(d.declarations.map(x => [x.mois, x]));
  const connus = [...parMois.keys(), ...achatsParMois.keys(), ...declarations.keys()].filter(estMois).sort();
  let mois = estMois(d.moisDebut) ? d.moisDebut : connus[0] ?? jusqua;
  let credit = euro(Number(d.creditInitial) || 0);
  const resultat: MoisTva[] = [];
  for (let garde = 0; mois <= jusqua && garde < MOIS_MAX; garde++, mois = ajouterMois(mois, 1)) {
    const lignes = [...(parMois.get(mois) ?? [])].sort((a, b) => a.date.localeCompare(b.date));
    const achats = [...(achatsParMois.get(mois) ?? [])].sort((a, b) => a.date_deduction.localeCompare(b.date_deduction));
    const declaration = declarations.get(mois) ?? null;
    const calcul = calculer(lignes, achats, credit, declaration?.chiffres.remboursement ?? 0);
    resultat.push({ mois, collectee: lignes, achats, calcul, declaration, ecart: !!declaration && !memesChiffres(calcul, declaration.chiffres) });
    credit = (declaration?.chiffres ?? calcul).creditReporte;
  }
  return resultat;
}

/** Recalcule un mois avec un remboursement de crédit demandé. */
export const avecRemboursement = (c: ChiffresDeclaration, remboursement: number): ChiffresDeclaration => {
  const r = Math.min(c.credit, Math.max(0, euro(remboursement)));
  return { ...c, remboursement: r, creditReporte: c.credit - r };
};

/** Chiffres à afficher : ceux de la déclaration si le mois est déclaré. */
export const chiffresDuMois = (m: MoisTva): ChiffresDeclaration => m.declaration?.chiffres ?? m.calcul;

/** Premier mois non déclaré à partir de `mois` : une pièce tardive s'y déduit. */
export function premierMoisOuvert(mois: string, declares: ReadonlySet<string>): string {
  let m = mois;
  for (let garde = 0; declares.has(m) && garde < MOIS_MAX; garde++) m = ajouterMois(m, 1);
  return m;
}

const LIGNES_CA3: Record<string, string> = { '20': '08', '5.5': '09', '10': '9B', '2.1': 'T6' };
/** Ligne de la CA3 (cadre B, France continentale) pour un taux ; null si elle n'est pas connue ici. */
export const ligneCa3 = (taux: number): string | null => LIGNES_CA3[String(taux)] ?? null;

const sansAccents = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Part déductible proposée d'après la catégorie, toujours modifiable (BOFiP, BOI-TVA-DED-30-30) :
 * 0 % pour le logement du dirigeant et du personnel, le transport de personnes, et l'achat, la
 * location, la réparation ou les lubrifiants d'une voiture de tourisme ; 80 % pour son carburant.
 * Un véhicule utilitaire ouvre droit à la totalité.
 */
export function deductionProposee(categorie: string | null | undefined): number {
  const c = sansAccents(categorie ?? '');
  if (/utilitaire/.test(c)) return 100;
  if (/carburant|essence|gazole|diesel|fuel/.test(c)) return 80;
  if (/hotel|hebergement|logement|lodging|\btrains?\b|taxi|\bvtc\b|\bavions?\b|airfare|air travel|ground transport|billet/.test(c)) return 0;
  if (/lubrifiant|car rental|automobile|(location|achat|entretien|reparation|leasing|credit-bail).*(voiture|vehicule)/.test(c)) return 0;
  return 100;
}
