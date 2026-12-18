// Enregistrement et lecture des avis de résultats (veille concurrentielle).
// Voir supabase/migrate_award_notices.sql pour le modèle : un avis est PUBLIC
// (tenant_id nul, lu par le serveur depuis l'API officielle) ou PRIVÉ (déposé
// par un cabinet depuis un fichier, visible de lui seul). Un dépôt de fichier
// ne crée jamais ni ne modifie un avis public : si le numéro existe déjà en
// public, on relie le cabinet à cet avis et le contenu déposé est ignoré.
import { randomUUID } from 'node:crypto';
import { normalizeCompanyName, type AwardGroupMember, type GroupRole, type ParsedAwardNotice } from './awardNoticeParser';
import { normalizeForKey } from './tenderDedup';

export class AwardNoticeError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export const GROUP_ROLES: readonly GroupRole[] = ['architecte', 'bet', 'structure', 'fluides', 'acoustique', 'economie', 'paysage', 'autre'];

/** Département déduit d'un code postal (2A/2B pour la Corse, 3 chiffres outre-mer). */
export function departmentOfPostalCode(postalCode: string | null | undefined): string | null {
  const s = (postalCode || '').replace(/\s/g, '');
  if (!/^\d{5}$/.test(s)) return null;
  if (s.startsWith('20')) return Number(s) < 20200 ? '2A' : '2B';
  if (s.startsWith('97') || s.startsWith('98')) return s.slice(0, 3);
  return s.slice(0, 2);
}

/** Remplace le groupement lu par un groupement validé à la main : rôles contrôlés, un seul mandataire. */
export function sanitizeGroupMembers(input: unknown): AwardGroupMember[] | null {
  if (!Array.isArray(input)) return null;
  const members: AwardGroupMember[] = [];
  for (const raw of input.slice(0, 40)) {
    const name = typeof raw?.name === 'string' ? raw.name.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
    if (!name) continue;
    const role = GROUP_ROLES.includes(raw?.role) ? raw.role as GroupRole : 'autre';
    members.push({ name, role, isMandataire: false });
    if (raw?.isMandataire === true && !members.some(m => m.isMandataire)) members[members.length - 1].isMandataire = true;
  }
  return members;
}

export type NoticeVisibility = 'public' | 'private';

export interface SaveResult {
  notice: Record<string, any>;
  visibility: NoticeVisibility;
  created: boolean;
}

function noticeRow(parsed: ParsedAwardNotice, id: string, tenantId: string | null, source: string) {
  const placeDepartment = departmentOfPostalCode(parsed.placePostalCode);
  return {
    id,
    tenant_id: tenantId,
    idweb: parsed.idweb,
    source,
    notice_type: parsed.noticeType,
    notice_date: parsed.noticeDate,
    procedure_id: parsed.procedureId,
    internal_id: parsed.internalId,
    procedure_type: parsed.procedureType,
    title: parsed.title,
    cpv: parsed.cpv,
    nuts: parsed.nuts,
    department: parsed.buyer.department || placeDepartment || departmentOfPostalCode(parsed.buyer.postalCode),
    place_city: parsed.placeCity,
    place_postal_code: parsed.placePostalCode,
    buyer_name: parsed.buyer.name,
    buyer_normalized: parsed.buyer.name ? normalizeCompanyName(parsed.buyer.name) : null,
    buyer_legal_form: parsed.buyer.legalForm,
    buyer_activity: parsed.buyer.activity,
    buyer_city: parsed.buyer.city,
    buyer_postal_code: parsed.buyer.postalCode,
    buyer_department: departmentOfPostalCode(parsed.buyer.postalCode) || parsed.buyer.department,
    buyer_registration: parsed.buyer.registration,
    offers_received: parsed.offersReceived,
    sme_offers: parsed.smeOffers,
    criteria: parsed.criteria,
    group_text: parsed.groupText,
  };
}

export async function ensureTenantLink(supabaseAdmin: any, tenantId: string, noticeId: string) {
  const { data } = await supabaseAdmin.from('tenant_award_notices').select('id').eq('tenant_id', tenantId).eq('notice_id', noticeId).maybeSingle();
  if (data) return;
  const { error } = await supabaseAdmin.from('tenant_award_notices').insert({ id: randomUUID(), tenant_id: tenantId, notice_id: noticeId, status: 'nouveau' });
  if (error && error.code !== '23505') throw error;
}

/** Insère l'avis, ses lauréats et son groupement ; en cas d'échec en cours de route, retire l'avis (jamais d'avis sans lauréat). */
async function insertNoticeRows(
  supabaseAdmin: any,
  parsed: ParsedAwardNotice,
  tenantId: string | null,
  source: 'pdf' | 'boamp' | 'ted',
  groupMembers: AwardGroupMember[],
): Promise<{ id: string; row: ReturnType<typeof noticeRow> }> {
  const id = randomUUID();
  const row = noticeRow(parsed, id, tenantId, source);
  const { error } = await supabaseAdmin.from('award_notices').insert(row);
  if (error) throw error;
  try {
    const winners = parsed.winners.map(w => ({
      id: randomUUID(), notice_id: id, lot: w.lot, name: w.name, name_normalized: normalizeCompanyName(w.name),
      offer_id: w.offerId, chosen_date: w.chosenDate, size: w.size, registration: w.registration, address: w.address,
      city: w.city, postal_code: w.postalCode, department: departmentOfPostalCode(w.postalCode), nuts: w.nuts, email: w.email, phone: w.phone,
    }));
    const { error: winnersError } = await supabaseAdmin.from('award_winners').insert(winners);
    if (winnersError) throw winnersError;
    const members = groupMembers.map((m, index) => ({
      id: randomUUID(), notice_id: id, name: m.name, name_normalized: normalizeCompanyName(m.name),
      role: m.role, is_mandataire: m.isMandataire, sort_order: index,
    }));
    if (members.length) {
      const { error: membersError } = await supabaseAdmin.from('award_group_members').insert(members);
      if (membersError) throw membersError;
    }
  } catch (e) {
    await supabaseAdmin.from('award_notices').delete().eq('id', id);
    throw e;
  }
  return { id, row };
}

/**
 * Enregistre un avis lu à une API officielle (BOAMP ou TED), en PUBLIC (tenant_id nul), partagé entre cabinets.
 * Réservé au contenu que le serveur a lui-même lu : jamais appelé avec un texte venu d'un cabinet.
 * Rejouable : un numéro déjà public n'est ni réécrit ni dupliqué.
 */
export async function savePublicAwardNotice(supabaseAdmin: any, parsed: ParsedAwardNotice, source: 'boamp' | 'ted' = 'boamp'): Promise<{ notice: Record<string, any>; created: boolean }> {
  if (!parsed.idweb) throw new AwardNoticeError("Numéro d'annonce introuvable.");
  if (!parsed.winners.length) throw new AwardNoticeError("Aucun lauréat dans cet avis : seuls les avis de résultats et d'attribution sont pris en compte.");
  const lookup = async () => (await supabaseAdmin.from('award_notices').select('*').eq('idweb', parsed.idweb).is('tenant_id', null).maybeSingle()).data;
  const existing = await lookup();
  if (existing) return { notice: existing, created: false };
  try {
    const { row } = await insertNoticeRows(supabaseAdmin, parsed, null, source, parsed.groupMembers);
    return { notice: row, created: true };
  } catch (e: any) {
    if (e?.code === '23505') {
      const raced = await lookup();
      if (raced) return { notice: raced, created: false };
    }
    throw e;
  }
}

/**
 * Enregistre un avis lu d'un fichier, en PRIVÉ pour le cabinet. `groupMembers`
 * remplace le groupement lu quand la personne l'a corrigé avant de valider.
 */
export async function saveAwardNotice(
  supabaseAdmin: any,
  tenantId: string,
  parsed: ParsedAwardNotice,
  opts: { groupMembers?: AwardGroupMember[] | null } = {},
): Promise<SaveResult> {
  if (!parsed.idweb) throw new AwardNoticeError("Numéro d'annonce introuvable : ce fichier n'est pas un avis du BOAMP.");
  if (!parsed.winners.length) throw new AwardNoticeError("Aucun lauréat dans cet avis : seuls les avis de résultats et d'attribution sont pris en compte.");

  const { data: pub } = await supabaseAdmin.from('award_notices').select('*').eq('idweb', parsed.idweb).is('tenant_id', null).maybeSingle();
  if (pub) {
    await ensureTenantLink(supabaseAdmin, tenantId, pub.id);
    return { notice: pub, visibility: 'public', created: false };
  }
  const { data: own } = await supabaseAdmin.from('award_notices').select('*').eq('idweb', parsed.idweb).eq('tenant_id', tenantId).maybeSingle();
  if (own) {
    await ensureTenantLink(supabaseAdmin, tenantId, own.id);
    return { notice: own, visibility: 'private', created: false };
  }

  const { id, row } = await insertNoticeRows(supabaseAdmin, parsed, tenantId, 'pdf', opts.groupMembers ?? parsed.groupMembers);
  await ensureTenantLink(supabaseAdmin, tenantId, id);
  return { notice: row, visibility: 'private', created: true };
}

/** Un avis visible du cabinet : public, ou privé et à lui. Même réponse qu'il soit étranger ou inexistant. */
export async function loadVisibleNotice(supabaseAdmin: any, tenantId: string, noticeId: string): Promise<Record<string, any> | null> {
  const { data } = await supabaseAdmin.from('award_notices').select('*').eq('id', noticeId).maybeSingle();
  if (!data) return null;
  return data.tenant_id === null || data.tenant_id === tenantId ? data : null;
}

export interface NoticeFilters {
  from?: string;
  to?: string;
  department?: string;
  limit?: number;
  allPages?: boolean;
}

/** Avis publics et avis privés du cabinet, du plus récent au plus ancien. */
export async function listVisibleNotices(supabaseAdmin: any, tenantId: string, filters: NoticeFilters = {}): Promise<Record<string, any>[]> {
  const limit = Math.min(Math.max(filters.limit ?? 200, 1), 1000);
  const read = async (scope: (q: any) => any) => {
    const rows: Record<string, any>[] = [];
    do {
      let q = scope(supabaseAdmin.from('award_notices').select('*'));
      if (filters.from) q = q.gte('notice_date', filters.from);
      if (filters.to) q = q.lte('notice_date', filters.to);
      if (filters.department) q = q.eq('department', filters.department);
      const { data, error } = await q.order('notice_date', { ascending: false }).order('id')
        .range(rows.length, rows.length + limit - 1);
      if (error) throw error;
      rows.push(...(data || []));
      if (!data || data.length < limit) break;
    } while (filters.allPages);
    return rows;
  };
  const [pub, own] = await Promise.all([read(q => q.is('tenant_id', null)), read(q => q.eq('tenant_id', tenantId))]);
  // Un avis déposé par le cabinet avant d'être publié par le serveur ne compte qu'une fois : la version publique l'emporte.
  const publicIds = new Set(pub.map((n: any) => n.idweb).filter(Boolean));
  return [...pub, ...own.filter((n: any) => !publicIds.has(n.idweb))]
    .sort((a, b) => String(b.notice_date || '').localeCompare(String(a.notice_date || '')))
    .slice(0, filters.allPages ? undefined : limit);
}

const ID_CHUNK = 150;

/** Lauréats et membres des avis donnés, lus par lots (une liste d'identifiants trop longue dépasse l'URL PostgREST). */
export async function loadWinnersAndMembers(supabaseAdmin: any, noticeIds: string[]): Promise<{ winners: Record<string, any>[]; members: Record<string, any>[] }> {
  const winners: Record<string, any>[] = [];
  const members: Record<string, any>[] = [];
  for (let i = 0; i < noticeIds.length; i += ID_CHUNK) {
    const chunk = noticeIds.slice(i, i + ID_CHUNK);
    const [w, m] = await Promise.all([
      supabaseAdmin.from('award_winners').select('*').in('notice_id', chunk),
      supabaseAdmin.from('award_group_members').select('*').in('notice_id', chunk),
    ]);
    if (w.error) throw w.error;
    if (m.error) throw m.error;
    winners.push(...(w.data || []));
    members.push(...(m.data || []));
  }
  return { winners, members };
}

// ── Rapprochement avec les appels d'offres du cabinet ───────────────────────

export interface TenderMatch {
  tender_id: string;
  title: string;
  client: string;
  score: number;
  reasons: string[];
}

function words(value: string | null | undefined): Set<string> {
  return new Set((value || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 4));
}

/** Note de 0 à 100 : acheteur identique (40) et mots du titre communs (jusqu'à 60). Pure et testée. */
export function scoreTenderMatch(notice: { title?: string | null; buyer_name?: string | null }, tender: { id: string; title?: string | null; client?: string | null }): TenderMatch | null {
  const reasons: string[] = [];
  let score = 0;
  const noticeBuyer = normalizeForKey(notice.buyer_name);
  const tenderClient = normalizeForKey(tender.client);
  if (noticeBuyer && tenderClient && (noticeBuyer === tenderClient || noticeBuyer.includes(tenderClient) || tenderClient.includes(noticeBuyer))) {
    score += 40;
    reasons.push('Même acheteur');
  }
  const a = words(notice.title);
  const b = words(tender.title);
  if (a.size && b.size) {
    const common = [...a].filter(w => b.has(w)).length;
    const overlap = common / Math.min(a.size, b.size);
    if (overlap >= 0.4) {
      score += Math.round(overlap * 60);
      reasons.push(`${common} mots communs dans l'intitulé`);
    }
  }
  if (score < 40) return null;
  return { tender_id: tender.id, title: tender.title || '', client: tender.client || '', score: Math.min(score, 100), reasons };
}

export async function suggestTenders(supabaseAdmin: any, tenantId: string, notice: Record<string, any>, max = 5): Promise<TenderMatch[]> {
  const { data } = await supabaseAdmin.from('tenders').select('id, title, client').eq('tenant_id', tenantId).limit(1000);
  return (data || [])
    .map((t: any) => scoreTenderMatch(notice, t))
    .filter((m: TenderMatch | null): m is TenderMatch => !!m)
    .sort((x: TenderMatch, y: TenderMatch) => y.score - x.score)
    .slice(0, max);
}

/**
 * Ajoute les lauréats de l'avis à l'analyse concurrentielle d'un appel d'offres
 * du cabinet. Rejouable sans doublon. Seul le lauréat est nommé dans un avis :
 * les autres offres restent anonymes et ne sont pas inventées.
 */
export async function importCompetitorsFromNotice(supabaseAdmin: any, tenantId: string, notice: Record<string, any>, tenderId: string): Promise<{ created: number; skipped: number }> {
  const [{ data: winners }, { data: members }, { data: existing }] = await Promise.all([
    supabaseAdmin.from('award_winners').select('*').eq('notice_id', notice.id),
    supabaseAdmin.from('award_group_members').select('*').eq('notice_id', notice.id).order('sort_order', { ascending: true }),
    supabaseAdmin.from('tender_competitors').select('name, award_notice_id').eq('tenant_id', tenantId).eq('tender_id', tenderId),
  ]);
  const taken = new Set((existing || []).filter((c: any) => c.award_notice_id === notice.id).map((c: any) => normalizeCompanyName(c.name)));
  const group = (members || []).map((m: any) => `${m.name}${m.is_mandataire ? ' (mandataire)' : ''}`).join(', ');
  let created = 0;
  let skipped = 0;
  for (const w of winners || []) {
    if (taken.has(w.name_normalized)) { skipped += 1; continue; }
    const info = [
      `Lauréat de « ${notice.title || notice.idweb} »${notice.buyer_name ? ` (${notice.buyer_name})` : ''}`,
      notice.notice_date ? `avis du ${String(notice.notice_date).split('-').reverse().join('/')}, BOAMP ${notice.idweb}` : `BOAMP ${notice.idweb}`,
      notice.offers_received ? `${notice.offers_received} offres reçues` : null,
      group ? `Groupement : ${group}` : null,
    ].filter(Boolean).join('. ');
    const registration = /^\d{9}(\d{5})?$/.test((w.registration || '').replace(/\s/g, '')) ? w.registration.replace(/\s/g, '') : null;
    const { error } = await supabaseAdmin.from('tender_competitors').insert({
      id: randomUUID(), tenant_id: tenantId, tender_id: tenderId, name: w.name, info, risk_level: 'eleve',
      award_notice_id: notice.id, outcome: 'laureat', siret: registration, role: 'laureat',
    });
    if (error) throw error;
    created += 1;
  }
  const { data: link } = await supabaseAdmin.from('tenant_award_notices').select('id').eq('tenant_id', tenantId).eq('notice_id', notice.id).maybeSingle();
  if (link) await supabaseAdmin.from('tenant_award_notices').update({ tender_id: tenderId, status: 'rapproche' }).eq('id', link.id).eq('tenant_id', tenantId);
  else await supabaseAdmin.from('tenant_award_notices').insert({ id: randomUUID(), tenant_id: tenantId, notice_id: notice.id, tender_id: tenderId, status: 'rapproche' });
  return { created, skipped };
}
