// Suivi des VISA : logique pure, partagée par le serveur (routes, import, outil MCP)
// et par les écrans (liste, fiche, récapitulatif, exports). Aucune dépendance réseau.
//
// Vocabulaire. Une FICHE (table `visas`) est un envoi d'une entreprise pour un lot ;
// elle porte des LIGNES (table `visa_documents`), une par document et par indice.
// Un nouvel indice d'un document est une nouvelle ligne de la même SUITE
// (`suite_key`) : l'historique reste, le récapitulatif montre le dernier indice.

export const VISA_ETATS = ['en_attente', 'V', 'VO', 'R', 'SO'] as const;
export type VisaEtat = (typeof VISA_ETATS)[number];

export const VISA_TYPES = ['dossier_technique', 'plan', 'autre'] as const;
export type VisaDocType = (typeof VISA_TYPES)[number];

/** Statut d'une fiche, dans le vocabulaire historique de `visas.status`. */
export type VisaStatut = 'pending' | 'approved' | 'commented' | 'rejected';

export const ETAT_LIBELLES: Record<VisaEtat, string> = {
  en_attente: 'En attente',
  V: 'Visé sans observation (V)',
  VO: 'Visé avec observation (VO)',
  R: 'Refusé (R)',
  SO: 'Sans objet (SO)',
};

/** Abréviation imprimée dans la colonne « Etat » d'un tableau. */
export const ETAT_COURTS: Record<VisaEtat, string> = {
  en_attente: 'En attente', V: 'V', VO: 'VO', R: 'R', SO: 'SO',
};

export const TYPE_LIBELLES: Record<VisaDocType, string> = {
  dossier_technique: 'Dossier technique',
  plan: 'Plan',
  autre: 'Autre',
};

export const STATUT_LIBELLES: Record<VisaStatut, string> = {
  pending: 'En attente',
  approved: 'Visé',
  commented: 'Visé avec observations',
  rejected: 'Refusé',
};

/** Mentions imprimées au pied d'une fiche VISA (PDF et Excel). */
export const MENTIONS_VISA: readonly string[] = [
  "VO : à intégrer avec création d'un nouvel indice.",
  "R : interdiction de mise en œuvre, à représenter avec création d'un nouvel indice.",
  "Le visa ne dégage pas l'entreprise de sa responsabilité et n'engage pas l'avis des autres intervenants (bureaux d'études, bureau de contrôle).",
];

export interface VisaLigne {
  id: string;
  visa_id: string;
  type: VisaDocType;
  designation: string;
  emetteur?: string | null;
  indice?: string | null;
  date_document?: string | null;
  date_reception?: string | null;
  nb_exemplaires?: number | null;
  etat: VisaEtat;
  observations?: string | null;
  document_id?: string | null;
  suite_key: string;
  position?: number | null;
  created_at?: string | null;
}

export function estEtat(v: unknown): v is VisaEtat {
  return typeof v === 'string' && (VISA_ETATS as readonly string[]).includes(v);
}
export function estType(v: unknown): v is VisaDocType {
  return typeof v === 'string' && (VISA_TYPES as readonly string[]).includes(v);
}

/** Minuscules, sans accents ni ponctuation, espaces réduits : pour comparer des libellés. */
export function normaliserTexte(value: unknown): string {
  return String(value ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/œ/g, 'oe').replace(/æ/g, 'ae')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Clé d'une entreprise : le contact quand il est connu, sinon le nom normalisé. */
export function entrepriseKey(contactId: string | null | undefined, nom: string | null | undefined): string {
  if (contactId) return `c:${contactId}`;
  const n = normaliserTexte(nom);
  return n ? `n:${n}` : '';
}

/**
 * Identifie la suite d'indices d'un même document : même lot, même entreprise, même type,
 * même désignation et même émetteur (comparés sans casse ni accents).
 */
export function suiteKey(p: {
  lotId?: string | null; entrepriseKey?: string | null; type: VisaDocType;
  designation: string; emetteur?: string | null;
}): string {
  return [p.lotId || '', p.entrepriseKey || '', p.type, normaliserTexte(p.designation), normaliserTexte(p.emetteur)].join('|');
}

/** « ind A », « Ind 0 », « indice b » deviennent « A », « 0 », « B ». Vide : null. */
export function normaliserIndice(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim().replace(/^ind(?:ice)?\.?\s*/i, '').trim().toUpperCase();
  return s ? s.slice(0, 8) : null;
}

/** Ordre des indices : vide < chiffres (0, 1, 2) < lettres (A, B... Z, AA). */
export function comparerIndices(a: string | null | undefined, b: string | null | undefined): number {
  const x = normaliserIndice(a), y = normaliserIndice(b);
  if (x === y) return 0;
  if (x === null) return -1;
  if (y === null) return 1;
  const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
  if (nx && ny) return Number(x) - Number(y);
  if (nx) return -1;
  if (ny) return 1;
  return x.length !== y.length ? x.length - y.length : x < y ? -1 : 1;
}

/** Indice qui suit : A donne B, Z donne AA, 0 donne 1 ; sans indice, A. */
export function indiceSuivantVisa(indice: string | null | undefined): string {
  const x = normaliserIndice(indice);
  if (x === null) return 'A';
  if (/^\d+$/.test(x)) return String(Number(x) + 1);
  const chars = x.split('');
  let i = chars.length - 1;
  while (i >= 0) {
    if (chars[i] === 'Z') { chars[i] = 'A'; i -= 1; continue; }
    chars[i] = String.fromCharCode(chars[i].charCodeAt(0) + 1);
    return chars.join('');
  }
  return `A${chars.join('')}`;
}

/**
 * Statut d'une fiche, déduit de ses lignes (jamais saisi) :
 * une ligne en attente laisse la fiche en attente ; sinon un refus l'emporte, puis une
 * observation, puis le visa. Une fiche sans ligne garde `courant` (fiches d'avant le suivi).
 */
export function statutFiche(etats: readonly VisaEtat[], courant: string | null | undefined): VisaStatut {
  if (etats.length === 0) {
    return courant === 'approved' || courant === 'rejected' || courant === 'commented' ? courant : 'pending';
  }
  if (etats.includes('en_attente')) return 'pending';
  if (etats.includes('R')) return 'rejected';
  if (etats.includes('VO')) return 'commented';
  return 'approved';
}

/** Dernier indice de chaque suite ; à égalité d'indice, la réception la plus récente. */
export function dernieresLignes<T extends Pick<VisaLigne, 'suite_key' | 'indice' | 'date_reception' | 'created_at' | 'position'>>(lignes: readonly T[]): T[] {
  const best = new Map<string, T>();
  for (const l of lignes) {
    const cur = best.get(l.suite_key);
    if (!cur) { best.set(l.suite_key, l); continue; }
    const c = comparerIndices(l.indice, cur.indice);
    if (c > 0) { best.set(l.suite_key, l); continue; }
    if (c < 0) continue;
    const dl = `${l.date_reception || ''}|${l.created_at || ''}|${String(l.position ?? 0).padStart(6, '0')}`;
    const dc = `${cur.date_reception || ''}|${cur.created_at || ''}|${String(cur.position ?? 0).padStart(6, '0')}`;
    if (dl > dc) best.set(l.suite_key, l);
  }
  return [...best.values()];
}

/** Comptage par état, toujours les cinq états (zéro compris), plus le total. */
export function indicateursParEtat(lignes: readonly Pick<VisaLigne, 'etat'>[]): Record<VisaEtat, number> & { total: number } {
  const out = { en_attente: 0, V: 0, VO: 0, R: 0, SO: 0, total: lignes.length };
  for (const l of lignes) if (estEtat(l.etat)) out[l.etat] += 1;
  return out;
}

export interface FiltresRecap {
  lotId?: string | null;
  entrepriseKey?: string | null;
  etat?: VisaEtat | null;
  /** Bornes incluses sur la date de réception, AAAA-MM-JJ. */
  du?: string | null;
  au?: string | null;
  /** Tous les indices (historique) plutôt que le dernier de chaque suite. */
  historique?: boolean;
}

export interface LigneRecap extends VisaLigne {
  lot_id: string | null;
  entreprise_key: string | null;
  entreprise_nom: string | null;
  numero_envoi: number | null;
  /** Vrai quand un indice plus récent existe dans la même suite. */
  remplacee: boolean;
}

/**
 * Récapitulatif de tous les documents d'une affaire, toutes entreprises confondues.
 * Les filtres s'appliquent APRÈS le choix du dernier indice : filtrer sur « R » ne doit pas
 * faire remonter un ancien indice refusé si un indice plus récent l'a remplacé.
 */
export function recapitulatif(
  lignes: readonly (VisaLigne & { lot_id?: string | null; entreprise_key?: string | null; entreprise_nom?: string | null; numero_envoi?: number | null })[],
  filtres: FiltresRecap = {},
): { lignes: LigneRecap[]; indicateurs: ReturnType<typeof indicateursParEtat> } {
  const derniers = new Set(dernieresLignes(lignes).map(l => l.id));
  const rows: LigneRecap[] = lignes.map(l => ({
    ...l,
    lot_id: l.lot_id ?? null,
    entreprise_key: l.entreprise_key ?? null,
    entreprise_nom: l.entreprise_nom ?? null,
    numero_envoi: l.numero_envoi ?? null,
    remplacee: !derniers.has(l.id),
  }));
  const kept = rows.filter(l => {
    if (!filtres.historique && l.remplacee) return false;
    if (filtres.lotId && l.lot_id !== filtres.lotId) return false;
    if (filtres.entrepriseKey && l.entreprise_key !== filtres.entrepriseKey) return false;
    if (filtres.etat && l.etat !== filtres.etat) return false;
    if (filtres.du && (!l.date_reception || l.date_reception < filtres.du)) return false;
    if (filtres.au && (!l.date_reception || l.date_reception > filtres.au)) return false;
    return true;
  });
  return { lignes: kept, indicateurs: indicateursParEtat(kept) };
}

/** AAAA-MM-JJ valide, ou null. Accepte aussi un horodatage ISO (la partie date est gardée). */
export function dateIso(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(value.trim());
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3])
    ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** 2025-10-07 devient 07/10/2025 ; autre chose : chaîne vide. */
export function dateFr(value: unknown): string {
  const iso = dateIso(value);
  return iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '';
}

/** Numéro de lot comparable : « 05.1 » et « 5.1 » se rejoignent, « 10a » reste « 10a ». */
export function normaliserNumeroLot(value: unknown): string {
  return String(value ?? '').trim().toLowerCase()
    .replace(/\s+/g, '')
    .split(/([.\-])/)
    .map(part => (/^\d+$/.test(part) ? String(Number(part)) : part.replace(/^0+(?=\d)/, '')))
    .join('');
}
