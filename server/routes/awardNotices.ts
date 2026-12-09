// Veille concurrentielle : avis de résultats et d'attribution (BOAMP).
// RÉSERVÉ AU PLAN ENTERPRISE : chaque route passe par requireEnterprise, côté
// serveur. Voir supabase/migrate_award_notices.sql pour la visibilité des avis
// (public ou privé au cabinet) et server/awardNoticeStore.ts pour la logique.
import type { Express } from 'express';
import multer from 'multer';
import { normalizeCompanyName, parseAwardNoticeText } from '../awardNoticeParser';
import { attachContacts, proposeGroup } from '../awardGroupProposal';
import {
  AwardNoticeError, importCompetitorsFromNotice, listVisibleNotices, loadVisibleNotice, loadWinnersAndMembers,
  sanitizeGroupMembers, saveAwardNotice, suggestTenders,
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
      const parsed = parseAwardNoticeText(await noticeTextOf(req));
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
      const parsed = parseAwardNoticeText(await noticeTextOf(req));
      let rawMembers: unknown = req.body?.group_members;
      if (typeof rawMembers === 'string') { try { rawMembers = JSON.parse(rawMembers); } catch { rawMembers = null; } }
      const result = await saveAwardNotice(supabaseAdmin, tenantId, parsed, { groupMembers: sanitizeGroupMembers(rawMembers) });
      res.status(result.created ? 201 : 200).json({ ...result, warnings: parsed.warnings });
    } catch (e) { fail(res, e, 'award-notices import'); }
  });

  app.get('/api/award-notices', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await requireEnterprise(getTenantPlan, tenantId, res))) return;
      const asDate = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
      const department = typeof req.query.department === 'string' && /^(\d{2,3}|2[AB])$/.test(req.query.department) ? req.query.department : undefined;
      const notices = await listVisibleNotices(supabaseAdmin, tenantId, {
        from: asDate(req.query.from), to: asDate(req.query.to), department, limit: Number(req.query.limit) || undefined,
      });
      res.json(notices);
    } catch (e) { fail(res, e, 'award-notices list'); }
  });

  // Déclarée AVANT /:id, sinon « stats » serait lu comme un identifiant d'avis.
  app.get('/api/award-notices/stats', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await requireEnterprise(getTenantPlan, tenantId, res))) return;
      const asDate = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
      const department = typeof req.query.department === 'string' && /^(\d{2,3}|2[AB])$/.test(req.query.department) ? req.query.department : undefined;
      const notices = await listVisibleNotices(supabaseAdmin, tenantId, { from: asDate(req.query.from), to: asDate(req.query.to), department, limit: 1000 });
      const { winners, members } = await loadWinnersAndMembers(supabaseAdmin, notices.map(n => n.id));
      res.json(computeAwardStats({ notices: notices as any, winners: winners as any, members: members as any }));
    } catch (e) { fail(res, e, 'award-notices stats'); }
  });

  // Proposition de composition de groupement : déterministe, issue de l'historique des avis
  // lus (publics et du cabinet) et croisée avec les contacts du cabinet. Avant /:id.
  app.get('/api/award-notices/group-proposal', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await requireEnterprise(getTenantPlan, tenantId, res))) return;
      const department = typeof req.query.department === 'string' && /^(\d{2,3}|2[AB])$/.test(req.query.department) ? req.query.department : undefined;
      const buyerName = typeof req.query.buyer === 'string' ? req.query.buyer.trim().slice(0, 200) : '';
      const buyer = buyerName ? normalizeCompanyName(buyerName) : undefined;
      const notices = await listVisibleNotices(supabaseAdmin, tenantId, { limit: 1000 });
      const { members } = await loadWinnersAndMembers(supabaseAdmin, notices.map(n => n.id));
      const proposal = proposeGroup({ notices: notices as any, members: members as any }, { buyer, department });
      const { data: contacts, error } = await supabaseAdmin.from('contacts').select('id, company_name, first_name, last_name').eq('tenant_id', tenantId).limit(5000);
      if (error) throw error;
      res.json(attachContacts(proposal, contacts || []));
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
