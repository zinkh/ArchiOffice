// Prévisionnel de paiement des honoraires : logique pure (aucun accès réseau ni base).
// - lireClasseurHonoraires : transforme la grille du classeur « Planning des règlements d'honoraires »
//   (un bloc par affaire, une ligne « Euro » dont les colonnes sont les mois) en échéances.
// - agregerParMois / totauxParAffaire : synthèse du prévisionnel.

export const STATUTS_ECHEANCE = ['prevu', 'facture', 'paye'] as const;
export type StatutEcheance = (typeof STATUTS_ECHEANCE)[number];

export function estStatutEcheance(v: unknown): v is StatutEcheance {
  return typeof v === 'string' && (STATUTS_ECHEANCE as readonly string[]).includes(v);
}

export interface EcheanceLue {
  /** Premier jour du mois de règlement, AAAA-MM-01. */
  date: string;
  montant: number;
  statut: StatutEcheance;
  /** Numéro de note d'honoraires lu sur « F4 » ou « P4 », s'il y en a un. */
  note: string | null;
}

export interface AffaireLue {
  /** « 17011 » dans « 17011 - GS Jean Macé Vandoeuvre ». */
  code: string;
  nom: string;
  /** Feuille d'origine. */
  feuille: string;
  echeances: EcheanceLue[];
}

export type Grille = (string | number | null | undefined)[][];

const ANNEE_MIN = 1990;
const ANNEE_MAX = 2100;
const COLONNE_PREMIER_MOIS = 3;

const texte = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim());
const estAnnee = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= ANNEE_MIN && v <= ANNEE_MAX;
const nombre = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const arrondi = (n: number) => Math.round(n * 100) / 100;
const plein = (v: unknown) => texte(v) !== '';

const RE_AFFAIRE = /^(\d{3,8})\s*[-–]\s*(.+)$/;

function numeroDeNote(v: unknown): string | null {
  const m = /(\d+)\s*$/.exec(texte(v));
  return m ? m[1] : null;
}

/** Colonnes d'année d'une ligne d'en-tête d'affaire : chaque année couvre 12 mois de 2 colonnes. */
function colonnesAnnees(ligne: Grille[number]): { col: number; annee: number }[] {
  const res: { col: number; annee: number }[] = [];
  ligne.forEach((v, col) => { if (col >= COLONNE_PREMIER_MOIS && estAnnee(v)) res.push({ col, annee: v }); });
  return res;
}

function moisDeColonne(annees: { col: number; annee: number }[], col: number): { annee: number; mois: number } | null {
  let courante: { col: number; annee: number } | null = null;
  for (const a of annees) if (a.col <= col) courante = a;
  if (!courante) return null;
  const decalage = col - courante.col;
  if (decalage >= 24) return null;
  return { annee: courante.annee, mois: Math.floor(decalage / 2) + 1 };
}

const iso = (annee: number, mois: number) => `${annee}-${String(mois).padStart(2, '0')}-01`;

/**
 * Lit une feuille. Une affaire commence à la ligne « NNNNN - Nom » qui porte aussi les années ;
 * ses échéances sont sur la ligne « Euro », le statut se lit dans les lignes « Facturée » et « Payée »
 * à la même colonne (payée l'emporte sur facturée). Les cellules d'un total ou hors année sont ignorées.
 */
export function lireFeuilleHonoraires(nomFeuille: string, lignes: Grille): AffaireLue[] {
  const debuts: number[] = [];
  lignes.forEach((l, i) => {
    const m = RE_AFFAIRE.exec(texte(l?.[0]));
    if (m && colonnesAnnees(l).length) debuts.push(i);
  });
  const affaires: AffaireLue[] = [];
  debuts.forEach((debut, k) => {
    const fin = k + 1 < debuts.length ? debuts[k + 1] : lignes.length;
    const m = RE_AFFAIRE.exec(texte(lignes[debut][0]))!;
    const annees = colonnesAnnees(lignes[debut]);
    let euro: Grille[number] | null = null, facturee: Grille[number] = [], payee: Grille[number] = [];
    for (let i = debut + 1; i < fin; i++) {
      const lib = texte(lignes[i]?.[0]).toLowerCase();
      if (lib === 'euro') euro = lignes[i];
      else if (lib.startsWith('factur')) facturee = lignes[i];
      else if (lib.startsWith('pay')) payee = lignes[i];
    }
    const echeances: EcheanceLue[] = [];
    if (euro) {
      euro.forEach((v, col) => {
        const montant = nombre(v);
        if (col < COLONNE_PREMIER_MOIS || montant === null || montant === 0) return;
        const quand = moisDeColonne(annees, col);
        if (!quand) return;
        const estPayee = plein(payee[col]);
        const estFacturee = plein(facturee[col]);
        echeances.push({
          date: iso(quand.annee, quand.mois),
          montant: arrondi(montant),
          statut: estPayee ? 'paye' : estFacturee ? 'facture' : 'prevu',
          note: numeroDeNote(estPayee ? payee[col] : facturee[col]),
        });
      });
    }
    if (echeances.length) affaires.push({ code: m[1], nom: m[2].trim(), feuille: nomFeuille, echeances });
  });
  return affaires;
}

export function lireClasseurHonoraires(feuilles: { nom: string; lignes: Grille }[]): AffaireLue[] {
  return feuilles.flatMap(f => lireFeuilleHonoraires(f.nom, f.lignes));
}

// ── Synthèse ─────────────────────────────────────────────────────────────

export interface EcheanceSynthese {
  project_id: string;
  date_prevue: string;
  montant_ht: number;
  statut: StatutEcheance;
}

export interface LigneMois {
  /** AAAA-MM */
  mois: string;
  prevu: number;
  facture: number;
  paye: number;
  total: number;
  cumul: number;
}

const moisDe = (d: string) => d.slice(0, 7);

function moisSuivant(m: string): string {
  const [a, mo] = m.split('-').map(Number);
  return mo === 12 ? `${a + 1}-01` : `${a}-${String(mo + 1).padStart(2, '0')}`;
}

/** Une ligne par mois de `debut` à `fin` inclus (AAAA-MM), mois vides compris ; cumul sur la période. */
export function agregerParMois(echeances: EcheanceSynthese[], debut: string, fin: string): LigneMois[] {
  const lignes = new Map<string, LigneMois>();
  for (let m = debut; m <= fin; m = moisSuivant(m)) lignes.set(m, { mois: m, prevu: 0, facture: 0, paye: 0, total: 0, cumul: 0 });
  for (const e of echeances) {
    const l = lignes.get(moisDe(e.date_prevue));
    if (!l) continue;
    l[e.statut] = arrondi(l[e.statut] + e.montant_ht);
    l.total = arrondi(l.total + e.montant_ht);
  }
  let cumul = 0;
  return [...lignes.values()].map(l => { cumul = arrondi(cumul + l.total); return { ...l, cumul }; });
}

export interface TotalAffaire { project_id: string; prevu: number; facture: number; paye: number; total: number }

export function totauxParAffaire(echeances: EcheanceSynthese[]): TotalAffaire[] {
  const par = new Map<string, TotalAffaire>();
  for (const e of echeances) {
    const t = par.get(e.project_id) ?? { project_id: e.project_id, prevu: 0, facture: 0, paye: 0, total: 0 };
    t[e.statut] = arrondi(t[e.statut] + e.montant_ht);
    t.total = arrondi(t.total + e.montant_ht);
    par.set(e.project_id, t);
  }
  return [...par.values()].sort((a, b) => b.total - a.total);
}

/** Une échéance « prévue » dont le mois est révolu est en retard de facturation. */
export function estEnRetard(e: Pick<EcheanceSynthese, 'date_prevue' | 'statut'>, aujourdhuiIso: string): boolean {
  return e.statut !== 'paye' && moisDe(e.date_prevue) < moisDe(aujourdhuiIso);
}
