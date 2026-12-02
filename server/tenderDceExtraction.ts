// ── Informations de la candidature lues dans le DCE ──────────────────────────
// « Analyser le DCE » (server/routes/tenderAi.ts) ne liste plus seulement les pièces : la même
// lecture du règlement de consultation renseigne l'onglet Aperçu (dates, visite, type de marché,
// surface, montants, lieu, objet, exclusivité, critères d'évaluation) et les spécialités demandées.
//
// Logique PURE, sans réseau ni base : `normalizeDceExtraction` nettoie la réponse du modèle (qui
// n'est jamais crue sur parole), `planTenderFill` décide ce qui s'écrit. Règles :
//   - une valeur déjà saisie par l'architecte n'est JAMAIS écrasée : si le DCE dit autre chose,
//     l'écart est rapporté (`differing`) pour que l'architecte tranche ;
//   - une information absente du DCE reste vide, rien n'est estimé ni inventé ;
//   - les critères d'évaluation ne sont posés que si la liste est vide ET que leurs poids font 100 ;
//   - les spécialités déjà présentes (comparées sans casse ni accents) ne sont jamais dupliquées.

import { normalizeSubmissionTime } from '../src/lib/tenderDeadline';

export const DCE_TENDER_TYPES =['MAPA', 'Concours', 'Other'] as const;
export type DceTenderType = typeof DCE_TENDER_TYPES[number];

export interface DceExtraction {
  submission_deadline: string | null;
  /** Heure limite de remise, `HH:mm` (24 h). */
  submission_time: string | null;
  withdrawal_deadline: string | null;
  mandatory_visit: boolean | null;
  visit_date: string | null;
  type: DceTenderType | null;
  surface: number | null;
  construction_cost: number | null;
  enveloppe_previsionnelle: number | null;
  ville_execution: string | null;
  adresse_terrain: string | null;
  description: string | null;
  exclusivite: 'totale' | 'partielle' | null;
  criteres: { label: string; weight_pct: number }[];
  specialites: string[];
}

/** Champs d'écran que l'analyse peut renseigner (clés des libellés côté interface). */
export type DceFillField =
  | 'submission_deadline' | 'submission_time' | 'withdrawal_deadline' | 'mandatory_visit' | 'visit_date' | 'type' | 'surface'
  | 'construction_cost' | 'enveloppe_previsionnelle' | 'ville_execution' | 'adresse_terrain' | 'description'
  | 'exclusivite' | 'criteria' | 'specialties';

export interface TenderForFill {
  submission_deadline?: string | null;
  submission_time?: string | null;
  withdrawal_deadline?: string | null;
  mandatory_visit?: boolean | null;
  visit_date?: string | null;
  type?: string | null;
  surface?: number | null;
  construction_cost?: number | null;
  enveloppe_previsionnelle?: number | null;
  ville_execution?: string | null;
  adresse_terrain?: string | null;
  description?: string | null;
  exclusivite?: string | null;
}

export interface DceFillPlan {
  /** Colonnes de `tenders` à écrire (seulement celles qui étaient vides). */
  patch: Record<string, string | number | boolean>;
  criteria: { label: string; weight_pct: number }[];
  specialties: string[];
  /** Champs réellement renseignés, dans l'ordre d'affichage. */
  filled: DceFillField[];
  /** Valeurs du DCE qui diffèrent de ce que l'architecte a saisi : rien n'est écrasé. */
  differing: { field: DceFillField; current: string; found: string }[];
  /** Critères lus mais non posés (poids qui ne font pas 100). */
  criteriaSkipped: boolean;
}

export const DCE_EXTRACTION_PROMPT = `Réponds UNIQUEMENT avec un JSON valide (sans markdown), de la forme :
{
  "pieces": [{"section": "candidature" | "offre_technique" | "offre_financiere", "label": "intitulé de la pièce", "obligatoire": true, "quantity_required": null ou un nombre (ex. 3 pour "3 références exigées"), "source_hint": "où c'est écrit, ex. \\"RC p.5\\""}],
  "informations": {
    "submission_deadline": "AAAA-MM-JJ" ou null,
    "submission_time": "HH:MM" ou null,
    "withdrawal_deadline": "AAAA-MM-JJ" ou null,
    "mandatory_visit": true, false ou null,
    "visit_date": "AAAA-MM-JJ" ou "AAAA-MM-JJTHH:MM" ou null,
    "type": "MAPA" | "Concours" | "Other" ou null,
    "surface": nombre en m² ou null,
    "construction_cost": nombre en euros HT ou null,
    "enveloppe_previsionnelle": nombre en euros HT ou null,
    "ville_execution": "commune (département)" ou null,
    "adresse_terrain": "adresse du site de l'opération" ou null,
    "description": "objet du marché en 2 à 4 phrases" ou null,
    "exclusivite": "totale" | "partielle" | null,
    "criteres": [{"label": "critère de jugement des offres", "weight_pct": nombre}],
    "specialites": ["spécialité de bureau d'études ou compétence demandée dans l'équipe de maîtrise d'œuvre"]
  }
}
Sens des informations :
- submission_deadline : date limite de remise des candidatures ou des offres ; submission_time : l'heure limite de cette remise, au format 24 h (ex. "12:00" pour midi), seulement si elle est indiquée ; withdrawal_deadline : date limite de retrait du dossier, seulement si elle est indiquée.
- mandatory_visit : la visite de site est obligatoire ; visit_date : sa date.
- type : MAPA pour une procédure adaptée, Concours pour un concours, Other pour toute autre procédure (appel d'offres ouvert ou restreint...).
- surface : surface de l'opération ; construction_cost : montant prévisionnel des TRAVAUX ; enveloppe_previsionnelle : montant des HONORAIRES de maîtrise d'œuvre annoncé par le maître d'ouvrage, jamais le montant des travaux.
- exclusivite : « totale » si un cotraitant ne peut figurer dans aucune autre équipe, « partielle » si l'interdiction ne vaut que pour le même lot ou la même spécialité.
- criteres : la pondération du règlement de consultation (la somme doit faire 100).
- specialites : celles que le règlement ou le CCAP exige ou attend de l'équipe (ex. structure, fluides, économiste de la construction, acoustique, VRD, paysage, OPC, SSI, environnement), sans l'architecte lui-même et sans doublon.
N'invente rien : une information absente du texte vaut null (ou une liste vide), jamais une estimation.`;

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/;

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, max) : null;
}

function positiveNumber(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value.replace(/\s/g, '').replace(',', '.')) : value;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null;
}

/** Date lue dans le DCE, validée (jour réel) : `AAAA-MM-JJ`, avec l'heure seulement si `keepTime`. */
function cleanDate(value: unknown, keepTime: boolean): string | null {
  if (typeof value !== 'string') return null;
  const m = ISO_DATE.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi] = m;
  const date = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
  if (date.getUTCFullYear() !== Number(y) || date.getUTCMonth() !== Number(mo) - 1 || date.getUTCDate() !== Number(d)) return null;
  if (Number(y) < 2000 || Number(y) > 2100) return null;
  if (keepTime && h !== undefined && Number(h) < 24 && Number(mi) < 60) return `${y}-${mo}-${d}T${h}:${mi}`;
  return `${y}-${mo}-${d}`;
}

/** Sans casse, sans accents, sans ponctuation : clé de comparaison des spécialités. */
export function specialtyKey(name: string): string {
  return name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Nettoie la partie « informations » de la réponse du modèle. Tout ce qui est douteux devient null. */
export function normalizeDceExtraction(raw: unknown): DceExtraction {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const type = typeof r.type === 'string' ? DCE_TENDER_TYPES.find(t => t.toLowerCase() === r.type.trim().toLowerCase()) ?? null : null;
  const exclusivite = r.exclusivite === 'totale' || r.exclusivite === 'partielle' ? r.exclusivite : null;

  const criteres: DceExtraction['criteres'] = [];
  for (const c of Array.isArray(r.criteres) ? r.criteres.slice(0, 20) : []) {
    const label = cleanText(c?.label, 200);
    const weight = typeof c?.weight_pct === 'number' ? c.weight_pct : Number(c?.weight_pct);
    if (label && Number.isFinite(weight) && weight > 0 && weight <= 100) criteres.push({ label, weight_pct: weight });
  }

  const seen = new Set<string>();
  const specialites: string[] = [];
  for (const s of Array.isArray(r.specialites) ? r.specialites.slice(0, 30) : []) {
    const name = cleanText(s, 120);
    const key = name ? specialtyKey(name) : '';
    if (name && key && !seen.has(key)) { seen.add(key); specialites.push(name); }
  }

  return {
    submission_deadline: cleanDate(r.submission_deadline, false),
    submission_time: normalizeSubmissionTime(r.submission_time),
    withdrawal_deadline: cleanDate(r.withdrawal_deadline, false),
    mandatory_visit: typeof r.mandatory_visit === 'boolean' ? r.mandatory_visit : null,
    visit_date: cleanDate(r.visit_date, true),
    type,
    surface: positiveNumber(r.surface),
    construction_cost: positiveNumber(r.construction_cost),
    enveloppe_previsionnelle: positiveNumber(r.enveloppe_previsionnelle),
    ville_execution: cleanText(r.ville_execution, 200),
    adresse_terrain: cleanText(r.adresse_terrain, 300),
    description: cleanText(r.description, 1500),
    exclusivite,
    criteres,
    specialites,
  };
}

const isEmptyText = (v: unknown) => v === null || v === undefined || String(v).trim() === '';
const isEmptyNumber = (v: unknown) => v === null || v === undefined || !(Number(v) > 0);

/**
 * Ce qui s'écrit sur la fiche, d'après ce que le DCE dit et ce qui est déjà saisi.
 * `existingCriteriaCount` : nombre de critères déjà enregistrés ; `existingSpecialties` : leurs intitulés.
 */
export function planTenderFill(
  tender: TenderForFill,
  extraction: DceExtraction,
  existingCriteriaCount: number,
  existingSpecialties: string[],
): DceFillPlan {
  const plan: DceFillPlan = { patch: {}, criteria: [], specialties: [], filled: [], differing: [], criteriaSkipped: false };

  const text = (field: DceFillField, column: keyof TenderForFill & string, found: string | null) => {
    if (found === null) return;
    const current = tender[column];
    if (isEmptyText(current)) { plan.patch[column] = found; plan.filled.push(field); }
    else if (String(current).trim().toLowerCase() !== found.toLowerCase()) plan.differing.push({ field, current: String(current), found });
  };
  const number = (field: DceFillField, column: keyof TenderForFill & string, found: number | null) => {
    if (found === null) return;
    const current = tender[column] as number | null | undefined;
    if (isEmptyNumber(current)) { plan.patch[column] = found; plan.filled.push(field); }
    else if (Number(current) !== found) plan.differing.push({ field, current: String(current), found: String(found) });
  };

  text('submission_deadline', 'submission_deadline', extraction.submission_deadline);
  text('submission_time', 'submission_time', extraction.submission_time);
  text('withdrawal_deadline', 'withdrawal_deadline', extraction.withdrawal_deadline);

  // La visite ne s'active que sur l'affirmation du DCE ; « non obligatoire » ou silence ne décochent jamais.
  if (extraction.mandatory_visit === true && !tender.mandatory_visit) { plan.patch.mandatory_visit = true; plan.filled.push('mandatory_visit'); }
  text('visit_date', 'visit_date', extraction.visit_date);

  text('type', 'type', extraction.type);
  number('surface', 'surface', extraction.surface);
  number('construction_cost', 'construction_cost', extraction.construction_cost);
  number('enveloppe_previsionnelle', 'enveloppe_previsionnelle', extraction.enveloppe_previsionnelle);
  text('ville_execution', 'ville_execution', extraction.ville_execution);
  text('adresse_terrain', 'adresse_terrain', extraction.adresse_terrain);
  text('description', 'description', extraction.description);
  text('exclusivite', 'exclusivite', extraction.exclusivite);

  if (extraction.criteres.length && existingCriteriaCount === 0) {
    const total = extraction.criteres.reduce((acc, c) => acc + c.weight_pct, 0);
    if (Math.abs(total - 100) <= 0.5) { plan.criteria = extraction.criteres; plan.filled.push('criteria'); }
    else plan.criteriaSkipped = true;
  }

  const known = new Set(existingSpecialties.map(specialtyKey));
  plan.specialties = extraction.specialites.filter(s => !known.has(specialtyKey(s)));
  if (plan.specialties.length) plan.filled.push('specialties');

  return plan;
}
