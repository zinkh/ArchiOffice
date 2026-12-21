import { validFacets, matches, type Facets } from '../../shared/tenderFacets';
// Veille concurrentielle : avis de résultats et d'attribution (BOAMP).
// RÉSERVÉ AU PLAN ENTERPRISE : chaque route passe par requireEnterprise, côté
// serveur. Voir supabase/migrate_award_notices.sql pour la visibilité des avis
// (public ou privé au cabinet) et server/awardNoticeStore.ts pour la logique.
import { awardCategories, awardCategory } from '../../shared/awardCategories';
import type { Express } from 'express';
import multer from 'multer';
import { parseAwardNoticeText } from '../awardNoticeParser';
import { isRejectionLetter, parseRejectionLetter } from '../../shared/rejectionLetter';
import { loadBoampNotice, parseBoampReference } from '../awardNoticeBoamp';
import { loadTedNotice, parseTedReference } from '../awardNoticeTed';
import type { ParsedAwardNotice } from '../awardNoticeParser';
import { loadGroupProposal } from '../awardGroupArgument';
import {
  type NoticeFilters, AwardNoticeError, ensureTenantLink, importCompetitorsFromNotice, listVisibleNotices, loadVisibleNotice, loadWinnersAndMembers,
  sanitizeGroupMembers, saveAwardNotice, savePublicAwardNotice, suggestTenders,
} from '../awardNoticeStore';
import { computeAwardStats } from '../awardNoticeStats';
import { requireEnterprise } from '../requireEnterprise';
import { assertTenantEntity } from '../assertTenantEntity';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  getTenantPlan: (tenantId: string) => Promise<{ plan: string }>;
}

const MAX_NOTICE_FILE_BYTES = 5 * 1024 * 1024;
const MAX_NOTICE_TEXT_CHARS = 200_000;
const NOTICE_STATUSES = ['nouveau', 'ignore'];

const noticeUpload = multer({ storage: multer.memoryStorage(), defParamCharset: 'utf8', limits: { fileSize: MAX_NOTICE_FILE_BYTES, files: 1 } });

/** Texte de l'avis : champ `text` du corps, ou fichier PDF/texte déposé (champ `file`). */
async function noticeTextOf(req: any): Promise<string> {
  if (req.file) {
    const { extractDocumentText } = await import('@zinkh/archioffice-agents/server');
    const { text } = await extractDocumentText(req.file.originalname || 'avis.pdf', req.file.mimetype || 'application/pdf', req.file.buffer);
    if (!text) throw new AwardNoticeError("Le texte de ce fichier n'a pas pu être lu.");
    return text;
  }
  const text = req.body?.text;
  if (typeof text !== 'string' || !text.trim()) throw new AwardNoticeError("Déposez le PDF de l'avis ou collez son texte.");
  if (text.length > MAX_NOTICE_TEXT_CHARS) throw new AwardNoticeError("Le texte de l'avis est trop long.");
  return text;
}

/** Lien ou numéro BOAMP du corps (`url` ou `idweb`) : l'avis est alors lu à l'API officielle, sans texte ni fichier. */
function boampReferenceOf(req: any): unknown {
  return req.body?.url ?? req.body?.idweb;
}
/** Avis lu à l'API officielle : BOAMP (« 26-116815 ») ou TED (« 6631-2025 »), d'après la forme du lien ou du numéro. */
async function loadReferencedNotice(ref: unknown): Promise<{ parsed: ParsedAwardNotice; source: 'boamp' | 'ted' }> {
  if (parseBoampReference(ref)) return { parsed: await loadBoampNotice(ref), source: 'boamp' };
  if (parseTedReference(ref)) return { parsed: await loadTedNotice(ref), source: 'ted' };
  throw new AwardNoticeError("Lien ou numéro d'avis invalide : collez l'adresse d'un avis BOAMP ou TED, ou son numéro (26-116815 ou 6631-2025).");
}
function hasBoampReference(req: any): boolean {
  return !req.file && boampReferenceOf(req) !== undefined && boampReferenceOf(req) !== null && boampReferenceOf(req) !== '';
}

function fail(res: any, e: unknown, context: string) {
  if (e instanceof AwardNoticeError) return res.status(e.status).json({ error: e.message });
  if ((e as any)?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Le fichier dépasse 5 Mo.' });
  console.error(context, e);
  return res.status(500).json({ error: 'Erreur interne sur les avis de résultats.' });
}

export function registerAwardNoticeRoutes(app: Express, { supabaseAdmin, getTenantId, getTenantPlan }: RouteDeps) {
  // Lecture seule : montre ce que contient l'avis, avant tout enregistrement.
  app.post('/api/award-notices/preview', noticeUpload.single('file'), async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await requireEnterprise(getTenantPlan, tenantId, res))) return;
      let parsed: ParsedAwardNotice;
      if (hasBoampReference(req)) parsed = (await loadReferencedNotice(boampReferenceOf(req))).parsed;
      else {
        const text = await noticeTextOf(req);
        // Un courrier de non-retenue n'est pas un avis publié : il est lu à part (rang, notes, attributaire)
        // et s'enregistre sur l'appel d'offres du cabinet, jamais dans la veille partagée.
        if (isRejectionLetter(text)) return res.json({ kind: 'rejection_letter', letter: parseRejectionLetter(text), notice: null, existing: null });
        parsed = parseAwardNoticeText(text);
      }
      let existing: { id: string; visibility: 'public' | 'private' } | null = null;
      if (parsed.idweb) {
        const { data: pub } = await supabaseAdmin.from('award_notices').select('id').eq('idweb', parsed.idweb).is('tenant_id', null).maybeSingle();
        const { data: own } = pub ? { data: null } : await supabaseAdmin.from('award_notices').select('id').eq('idweb', parsed.idweb).eq('tenant_id', tenantId).maybeSingle();
        existing = pub ? { id: pub.id, visibility: 'public' } : own ? { id: own.id, visibility: 'private' } : null;
      }
      res.json({ notice: parsed, existing });
    } catch (e) { fail(res, e, 'award-notices preview'); }
  });

  app.post('/api/award-notices/import', noticeUpload.single('file'), async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await requireEnterprise(getTenantPlan, tenantId, res))) return;
      if (hasBoampReference(req)) {
        // Avis lu à l'API officielle (BOAMP ou TED) par le serveur : public, partagé entre cabinets, jamais modifié par un cabinet.
        const { parsed: fromBoamp, source } = await loadReferencedNotice(boampReferenceOf(req));
        const saved = await savePublicAwardNotice(supabaseAdmin, fromBoamp, source);
        await ensureTenantLink(supabaseAdmin, tenantId, saved.notice.id);
        return res.status(saved.created ? 201 : 200).json({ notice: saved.notice, visibility: 'public', created: saved.created, warnings: fromBoamp.warnings });
      }
      const noticeText = await noticeTextOf(req);
      if (isRejectionLetter(noticeText)) {
        return res.status(400).json({ error: "Ce document est un courrier de non-retenue : enregistrez-le sur l'appel d'offres concerné, pas dans la veille.", code: 'REJECTION_LETTER' });
      }
      const parsed = parseAwardNoticeText(noticeText);
      let rawMembers: unknown = req.body?.group_members;
      if (typeof rawMembers === 'string') { try { rawMembers = JSON.parse(rawMembers); } catch { rawMembers = null; } }
      const result = await saveAwardNotice(supabaseAdmin, tenantId, parsed, { groupMembers: sanitizeGroupMembers(rawMembers) });
      res.status(result.created ? 201 : 200).json({ ...result, warnings: parsed.warnings });
    } catch (e) { fail(res, e, 'award-notices import'); }
  });

  async function classifiedNotices(tenantId: string, filters: NoticeFilters, category: unknown, raw: unknown) {
    let facets: Facets = {};
    if (raw !== undefined) {
      try {
        const parsed = JSON.parse(String(raw));
        if (!validFacets(parsed)) throw new Error();
        facets = parsed;
      } catch { throw new AwardNoticeError('Filtres invalides.'); }
    }
    if (category != null && (typeof category !== 'string' || !awardCategories.includes(category))) {
      throw new AwardNoticeError('Catégorie invalide.');
    }
    const notices = await listVisibleNotices(supabaseAdmin, tenantId, { ...filters, limit: 1000, allPages: filters.allPages || !!category || Object.keys(facets).length > 0 });
    const manual = new Map<string, Facets>();
    const linked = new Map<string, string>();
    const overrides = new Map<string, string>();
    for (let i = 0; i < notices.length; i += 150) {
      const { data, error } = await supabaseAdmin.from('tenant_award_notices')
        .select('notice_id, project_category, project_facets, tender_id').eq('tenant_id', tenantId)
        .in('notice_id', notices.slice(i, i + 150).map(n => n.id));
      if (error) throw error;
      for (const link of data || []) {
        if (validFacets(link.project_facets)) manual.set(link.notice_id, link.project_facets);
        if (link.tender_id) linked.set(link.notice_id, link.tender_id);
        if (awardCategories.includes(link.project_category)) overrides.set(link.notice_id, link.project_category);
      }
    }
    return notices.map(n => ({
      ...n, id: n.id, title: n.title, project_facets: manual.get(n.id), linked_tender: linked.get(n.id), project_category: overrides.get(n.id) ?? null,
      category: overrides.get(n.id) ?? awardCategory(n.title),
    })).filter(n => (!category || n.category === category) && matches(n, facets));
  }

  app.put('/api/award-notices/:id/category', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await requireEnterprise(getTenantPlan, tenantId, res))) return;
      const facets = req.body?.facets;
      const category = req.body?.category;
      if (facets !== undefined && !validFacets(facets)) return res.status(400).json({ error: 'Classement invalide.' });
      if (facets === undefined && category !== null && !awardCategories.includes(category)) return res.status(400).json({ error: 'Catégorie invalide.' });
      const notice = await loadVisibleNotice(supabaseAdmin, tenantId, req.params.id);
      if (!notice) return res.status(404).json({ error: 'Avis introuvable.' });
      await ensureTenantLink(supabaseAdmin, tenantId, notice.id);
      const { error } = await supabaseAdmin.from('tenant_award_notices').update(facets === undefined ? { project_category: category } : { project_facets: facets })
        .eq('tenant_id', tenantId).eq('notice_id', notice.id);
      if (error) throw error;
      res.json({ success: true });
    } catch (e) { fail(res, e, 'award-notices category'); }
  });

  app.get('/api/award-notices', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await requireEnterprise(getTenantPlan, tenantId, res))) return;
      const asDate = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
      const department = typeof req.query.department === 'string' && /^(\d{2,3}|2[AB])$/.test(req.query.department) ? req.query.department : undefined;
      const notices = await classifiedNotices(tenantId, {
        from: asDate(req.query.from), to: asDate(req.query.to), department,
      }, req.query.category, req.query.facets);
      res.json(notices.slice(0, Math.min(1000, Math.max(1, Number(req.query.limit) || 200))));
    } catch (e) { fail(res, e, 'award-notices list'); }
  });

  // Déclarée AVANT /:id, sinon « stats » serait lu comme un identifiant d'avis.
  app.get('/api/award-notices/stats', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await requireEnterprise(getTenantPlan, tenantId, res))) return;
      const asDate = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
      const department = typeof req.query.department === 'string' && /^(\d{2,3}|2[AB])$/.test(req.query.department) ? req.query.department : undefined;
      const notices = await classifiedNotices(tenantId, { from: asDate(req.query.from), to: asDate(req.query.to), department, allPages: true }, req.query.category, req.query.facets);
      const { winners, members } = await loadWinnersAndMembers(supabaseAdmin, notices.map(n => n.id));
      const key = req.query.winner;
      const selected = key ? winners.filter(w => w.name_normalized === key) : winners;
      const ids = new Set(selected.map(w => w.notice_id));
      const scope: Record<string, any>[] = key ? notices.filter(n => ids.has(n.id)) : notices;
      const team = key ? members.filter(m => ids.has(m.notice_id)) : members;
      const stats = computeAwardStats({ notices: scope as any, winners: selected as any, members: team as any }, { allWinners: true });
      if (!key) return res.json(stats);
      const partners = new Map<string, Set<string>>();
      const labels = new Map<string, string>();
      for (const m of team) {
        if (m.name_normalized === key || !m.name_normalized) continue;
        const seen = partners.get(m.name_normalized) ?? new Set<string>();
        seen.add(m.notice_id);
        partners.set(m.name_normalized, seen);
        labels.set(m.name_normalized, m.name);
      }
      res.json({ ...stats, profile: {
        partners: Array.from(partners, ([key, set]) => ({ key, label: labels.get(key), count: set.size }))
          .sort((a,b) => b.count - a.count),
        awards: scope.map(n => ({ id: n.id, title: n.title, buyer: n.buyer_name, date: n.notice_date,
          department: n.department, category: n.category, tender: n.linked_tender })),
      } });
    } catch (e) { fail(res, e, 'award-notices stats'); }
  });

  // Proposition de composition de groupement : déterministe, issue de l'historique des avis
  // lus (publics et du cabinet) et croisée avec les contacts du cabinet. Avant /:id.
  app.get('/api/award-notices/group-proposal', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await requireEnterprise(getTenantPlan, tenantId, res))) return;
      const department = typeof req.query.department === 'string' && /^(\d{2,3}|2[AB])$/.test(req.query.department) ? req.query.department : undefined;
      const buyerName = typeof req.query.buyer === 'string' ? req.query.buyer : undefined;
      res.json(await loadGroupProposal(supabaseAdmin, tenantId, { buyerName, department }));
    } catch (e) { fail(res, e, 'award-notices group-proposal'); }
  });

  app.get('/api/award-notices/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await requireEnterprise(getTenantPlan, tenantId, res))) return;
      const notice = await loadVisibleNotice(supabaseAdmin, tenantId, req.params.id);
      if (!notice) return res.status(404).json({ error: 'Avis introuvable.' });
      const [{ data: winners }, { data: members }, { data: link }, tenders] = await Promise.all([
        supabaseAdmin.from('award_winners').select('*').eq('notice_id', notice.id),
        supabaseAdmin.from('award_group_members').select('*').eq('notice_id', notice.id).order('sort_order', { ascending: true }),
        supabaseAdmin.from('tenant_award_notices').select('status, tender_id').eq('tenant_id', tenantId).eq('notice_id', notice.id).maybeSingle(),
        suggestTenders(supabaseAdmin, tenantId, notice),
      ]);
      res.json({ notice, visibility: notice.tenant_id ? 'private' : 'public', winners: winners || [], members: members || [], link: link || null, suggestions: tenders });
    } catch (e) { fail(res, e, 'award-notices detail'); }
  });

  // Ajoute le lauréat (et son groupement) à l'analyse concurrentielle d'un appel d'offres.
  app.post('/api/award-notices/:id/competitors', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await requireEnterprise(getTenantPlan, tenantId, res))) return;
      const notice = await loadVisibleNotice(supabaseAdmin, tenantId, req.params.id);
      if (!notice) return res.status(404).json({ error: 'Avis introuvable.' });
      const tenderId = req.body?.tender_id;
      if (!tenderId || !(await assertTenantEntity(supabaseAdmin, 'tenders', tenderId, tenantId))) {
        return res.status(400).json({ error: "Appel d'offres introuvable pour ce cabinet." });
      }
      res.json(await importCompetitorsFromNotice(supabaseAdmin, tenantId, notice, tenderId));
    } catch (e) { fail(res, e, 'award-notices competitors'); }
  });

  // Écarter un avis de la liste, ou le remettre à « nouveau » (le rapprochement passe par la route ci-dessus).
  app.put('/api/award-notices/:id/status', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await requireEnterprise(getTenantPlan, tenantId, res))) return;
      const notice = await loadVisibleNotice(supabaseAdmin, tenantId, req.params.id);
      if (!notice) return res.status(404).json({ error: 'Avis introuvable.' });
      const status = req.body?.status;
      if (!NOTICE_STATUSES.includes(status)) return res.status(400).json({ error: 'Statut invalide.' });
      const { data: link } = await supabaseAdmin.from('tenant_award_notices').select('id').eq('tenant_id', tenantId).eq('notice_id', notice.id).maybeSingle();
      if (link) await supabaseAdmin.from('tenant_award_notices').update({ status }).eq('id', link.id).eq('tenant_id', tenantId);
      else await supabaseAdmin.from('tenant_award_notices').insert({ id: crypto.randomUUID(), tenant_id: tenantId, notice_id: notice.id, status });
      res.json({ success: true, status });
    } catch (e) { fail(res, e, 'award-notices status'); }
  });
}
