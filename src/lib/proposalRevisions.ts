// Historique des indices d'une proposition et de son étude de faisabilité.
//
// Quand l'indice change (A vers B), le serveur met de côté une copie complète de l'état qui QUITTE l'indice
// (table `proposal_revisions`, server/proposalRevisions.ts) et un résumé de ce qui a changé par rapport à
// l'indice précédent. Ce fichier est pur : il calcule le résumé et l'indice suivant, il n'écrit rien. Partagé
// par le serveur et l'écran, testé (src/lib/__tests__/proposalRevisions.test.ts).

export type RevisionKind = 'proposition' | 'faisabilite';

/** Une ligne du résumé : ce qui a changé entre l'indice précédent et l'indice quitté. */
export interface RevisionChange {
  label: string;
  before: string;
  after: string;
}

/** Longueur maximale d'un indice (proposition et étude de faisabilité). */
export const MAX_INDICE_LENGTH = 4;

/** Champs d'une proposition comparés pour le résumé, dans l'ordre d'affichage. */
const PROPOSITION_FIELDS: ReadonlyArray<readonly [string, string]> = [
  ['title', 'Intitulé'],
  ['reference', 'Référence'],
  ['amount', 'Honoraires nets HT'],
  ['vat_rate', 'TVA (%)'],
  ['mission_scope', 'Périmètre de mission'],
  ['operation_nature', "Nature de l'opération"],
  ['construction_cost', 'Coût prévisionnel des travaux'],
  ['surface_plancher', 'Surface de plancher'],
  ['surface_existante', 'Surface existante'],
  ['surface_rehabilitee', 'Surface réhabilitée'],
  ['adresse_terrain', 'Adresse du terrain'],
  ['description', 'Description'],
];

/** Texte lisible d'une valeur de champ : vide pour absent, nombres à la française, textes longs raccourcis. */
export function displayValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value).replace('.', ',') : '';
  if (typeof value === 'boolean') return value ? 'oui' : 'non';
  const text = String(value).replace(/\s+/g, ' ').trim();
  return text.length > 120 ? `${text.slice(0, 117)}...` : text;
}

function sameValue(a: unknown, b: unknown): boolean {
  return displayValue(a) === displayValue(b);
}

interface FeeMission { id?: string; name?: string; amount?: number }

function parseMissions(raw: unknown): FeeMission[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.missions) ? parsed.missions.filter((m: any) => m && typeof m === 'object') : [];
  } catch { return []; }
}

function missionKey(m: FeeMission): string {
  return String(m.id ?? m.name ?? '');
}

/**
 * Résumé des changements entre deux états d'une proposition (`previous` : l'indice d'avant, `current` : l'indice
 * qui vient d'être quitté). Sans `previous` (premier indice), aucun résumé : il n'y a rien à comparer.
 */
export function summarizeProposition(previous: Record<string, any> | null, current: Record<string, any>): RevisionChange[] {
  if (!previous) return [];
  const changes: RevisionChange[] = [];
  for (const [field, label] of PROPOSITION_FIELDS) {
    if (!sameValue(previous[field], current[field])) {
      changes.push({ label, before: displayValue(previous[field]), after: displayValue(current[field]) });
    }
  }
  const before = new Map(parseMissions(previous.fee_distribution).map(m => [missionKey(m), m]));
  const after = new Map(parseMissions(current.fee_distribution).map(m => [missionKey(m), m]));
  for (const [key, m] of after) {
    const old = before.get(key);
    const name = m.name || key;
    if (!old) changes.push({ label: `Mission ${name}`, before: '', after: 'ajoutée' });
    else if (!sameValue(old.amount, m.amount)) {
      changes.push({ label: `Mission ${name}`, before: displayValue(old.amount), after: displayValue(m.amount) });
    }
  }
  for (const [key, m] of before) {
    if (!after.has(key)) changes.push({ label: `Mission ${m.name || key}`, before: 'présente', after: 'retirée' });
  }
  return changes;
}

export interface FeasibilitySectionLike { id?: string; title?: string; content?: string }

/** Résumé des changements entre deux états d'une étude de faisabilité (rubriques ajoutées, retirées, réécrites). */
export function summarizeFeasibility(
  previous: { sections?: FeasibilitySectionLike[] } | null,
  current: { sections?: FeasibilitySectionLike[] },
): RevisionChange[] {
  if (!previous) return [];
  const before = new Map((previous.sections ?? []).map(s => [String(s.id ?? s.title ?? ''), s]));
  const after = new Map((current.sections ?? []).map(s => [String(s.id ?? s.title ?? ''), s]));
  const changes: RevisionChange[] = [];
  for (const [key, s] of after) {
    const old = before.get(key);
    const label = `Rubrique ${s.title || key}`;
    if (!old) changes.push({ label, before: '', after: 'ajoutée' });
    else if (displayValue(old.title) !== displayValue(s.title)) changes.push({ label, before: displayValue(old.title), after: displayValue(s.title) });
    else if ((old.content ?? '').trim() !== (s.content ?? '').trim()) {
      const delta = (s.content ?? '').trim().length - (old.content ?? '').trim().length;
      changes.push({ label, before: 'texte précédent', after: `texte modifié (${delta >= 0 ? '+' : ''}${delta} caractères)` });
    }
  }
  for (const [key, s] of before) {
    if (!after.has(key)) changes.push({ label: `Rubrique ${s.title || key}`, before: 'présente', after: 'retirée' });
  }
  return changes;
}

/** Indice qui suit : A vers B, Z vers AA, 01 vers 02. Un indice d'une autre forme repart de A. */
export function nextIndice(indice: string | null | undefined): string {
  const value = (indice ?? '').trim().toUpperCase();
  if (!value) return 'A';
  if (/^\d+$/.test(value)) {
    const next = String(Number(value) + 1).padStart(value.length, '0');
    return next.length <= MAX_INDICE_LENGTH ? next : 'A';
  }
  if (!/^[A-Z]+$/.test(value)) return 'A';
  const chars = value.split('');
  let i = chars.length - 1;
  while (i >= 0) {
    if (chars[i] === 'Z') { chars[i] = 'A'; i -= 1; } else { chars[i] = String.fromCharCode(chars[i].charCodeAt(0) + 1); break; }
  }
  const next = i < 0 ? `A${chars.join('')}` : chars.join('');
  return next.length <= MAX_INDICE_LENGTH ? next : 'A';
}

/** Deux indices désignent-ils la même révision ? Sans casse ni espaces ; vide vaut « A » (valeur par défaut des exports). */
export function sameIndice(a: string | null | undefined, b: string | null | undefined): boolean {
  const norm = (v: string | null | undefined) => (v ?? '').trim().toUpperCase() || 'A';
  return norm(a) === norm(b);
}

/**
 * Colonnes d'une proposition qu'une restauration ne réécrit JAMAIS : identité, cabinet, statut commercial,
 * suivi, signature et conversion en affaire. Restaurer un indice ne doit ni rouvrir un devis signé, ni changer
 * son statut. L'indice est posé à part par la route (c'est le NOUVEL indice).
 */
export const RESTORE_PROTECTED_COLUMNS: readonly string[] = [
  'id', 'tenant_id', 'created_at', 'status', 'ind', 'sent_at', 'archived_at', 'archive_reason', 'last_response_at',
  'last_reminder_at', 'next_follow_up_at', 'reminder_count', 'signature_provider', 'signature_request_id',
  'signature_status', 'signature_recipient_email', 'signature_recipient_name', 'signature_sent_at',
  'signature_completed_at', 'signature_provider_region', 'callback_call_id', 'callback_created_at',
  'feasibility_indice', 'feasibility_issue_date', 'proposal_specialties', 'contacts',
];
