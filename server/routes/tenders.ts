import { normalizeWebLink } from '../../shared/webLink';
import { parseAssessment } from '../../shared/tenderDecision';
import { validFacets } from '../../shared/tenderFacets';
// Phase 7 extraction — moved out of server.ts's inline Tenders CRUD section
// (just above "--- Veille RSS des appels d'offres ---", which now lives in
// server/routes/tenderRss.ts). Tenders (appels d'offres) is a standalone
// CRM-like domain, not part of the invoices/proposals/auth/billing group
// deliberately deferred to last.
import { awardCategories } from '../../shared/awardCategories';
import { validCosts } from '../../shared/bidCosts';
import type { Express } from 'express';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { assertTenantEntity } from '../assertTenantEntity';
import { erreurTranchesJson } from '../../src/lib/tranches';
import { dispatchWebhookEvent } from '../webhookDispatch';
async function assertSpecialtyContacts(supabaseAdmin: any, tenantId: string, specialties: any[] | undefined): Promise<boolean> {
  for (const s of specialties || []) {
    if (s?.contact_id && !(await assertTenantEntity(supabaseAdmin, 'contacts', s.contact_id, tenantId))) return false;
  }
  return true;
}

// Même contrôle que assertSpecialtyContacts, pour les membres du groupement
// retenu (server/routes/tenders.ts, tender_groupement_membres) — un
// contact_id fourni dans le corps de la requête doit appartenir au cabinet.
async function assertGroupementContacts(supabaseAdmin: any, tenantId: string, membres: any[] | undefined): Promise<boolean> {
  for (const m of membres || []) {
    if (m?.contact_id && !(await assertTenantEntity(supabaseAdmin, 'contacts', m.contact_id, tenantId))) return false;
  }
  return true;
}

/** Coordonnée reçue d'un client : un nombre fini, sinon rien. */
function finiteOrNull(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

const TENDER_STATUSES = ['Draft', 'Submitted', 'Won', 'Lost'];

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  getUserName: (tenantId: string, userId: string, email?: string) => Promise<string>;
  logActivity: (tenantId: string, userId: string, userName: string, action: string, target: string, targetId: string, targetType: string, category: string) => void;
  captureWithContext: (error: any, context: { route: string; tenantId?: string; userId?: string }) => void;
}

/** Lignes `milestones` d'un appel d'offres : durée et dépendance comprises ; un identifiant n'est repris que s'il appartenait déjà à l'appel d'offres. */
export function milestonesForInsert(list: any[], tenderId: string, keepIds: Set<string> = new Set()) {
  const idOf = (m: any) => (typeof m.id === 'string' && keepIds.has(m.id) ? m.id : crypto.randomUUID());
  const rows = list.map((m: any) => ({ id: idOf(m), source: m }));
  // Les dépendances désignent les identifiants du formulaire : on les réécrit vers ceux réellement enregistrés.
  const renamed = new Map<string, string>();
  rows.forEach(r => { if (typeof r.source.id === 'string') renamed.set(r.source.id, r.id); });
  return rows.map(({ id, source: m }) => ({
    id, tender_id: tenderId, title: m.title, due_date: m.due_date, completed: !!m.completed,
    duration_days: Number.isFinite(m.duration_days) && m.duration_days > 0 ? Math.round(m.duration_days) : null,
    dependencies: Array.isArray(m.dependencies)
      ? m.dependencies.map((d: any) => (typeof d === 'string' ? renamed.get(d) : undefined)).filter((d: string | undefined): d is string => !!d && d !== id)
      : [],
  }));
}

export function registerTenderRoutes(app: Express, { supabaseAdmin, getTenantId, getUserName, logActivity, captureWithContext }: RouteDeps) {
  app.get("/api/tenders", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tenders').select('*, tender_specialties(*)');
      if (error) throw error;
      res.json((data || []).map((t: any) => ({ ...t, specialties_list: t.tender_specialties || [] })));
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Failed to fetch tenders" }); }
  });

  app.get("/api/tenders/:id", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tenders').select('*, tender_specialties(*), tender_evaluation_criteria(*), tender_groupement_membres(*)').eq('id', id).single();
      if (error || !data) return res.status(404).json({ error: "Tender not found" });
      const criteria = ((data as any).tender_evaluation_criteria || []).slice().sort((a: any, b: any) => (a.sort_order || 0) - (b.sort_order || 0));
      const groupement = ((data as any).tender_groupement_membres || []).slice().sort((a: any, b: any) => (a.sort_order || 0) - (b.sort_order || 0));
      res.json({ ...data, specialties_list: (data as any).tender_specialties || [], evaluation_criteria_list: criteria, groupement_retenu_list: groupement });
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Failed to fetch tender" }); }
  });

  app.post("/api/tenders", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id: providedId, title, client, submission_deadline, status, value, notes, description, mandataire_id, type, surface, construction_cost, honoraires_percent, complexity_rate, base_fee_percent, miqcp_assessment, mandatory_visit, visit_date, withdrawal_deadline, archived, specialties_list, milestones_list, evaluation_criteria_list, ville_execution, adresse_terrain, site_lat, site_lon, enveloppe_previsionnelle, groupement_retenu_list, honoraires_retenus_montant, fee_distribution, vat_rate, decimal_precision, exclusivite } = req.body;
      const erreurTranches = erreurTranchesJson(fee_distribution);
      if (erreurTranches) return res.status(400).json({ error: `Tranches invalides : ${erreurTranches}` });
      if (mandataire_id && !(await assertTenantEntity(supabaseAdmin, 'contacts', mandataire_id, tenantId))) {
        return res.status(400).json({ error: "Mandataire introuvable pour ce cabinet." });
      }
      if (!(await assertSpecialtyContacts(supabaseAdmin, tenantId, specialties_list))) {
        return res.status(400).json({ error: "Contact de spécialité introuvable pour ce cabinet." });
      }
      if (!(await assertGroupementContacts(supabaseAdmin, tenantId, groupement_retenu_list))) {
        return res.status(400).json({ error: "Contact du groupement retenu introuvable pour ce cabinet." });
      }
      // Accepté tel quel si fourni : la création hors ligne d'un AO depuis
      // Réunions.tsx (src/lib/offlineQueue.ts) génère son propre id côté
      // client, sur le même principe déjà en place pour /api/proposals — la
      // réunion mise en file juste après peut référencer cet id immédiatement,
      // sans jamais avoir à le remapper une fois la synchro faite.
      const id = providedId || crypto.randomUUID();
      const { error: te } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tenders').insert({ id, title, client, submission_deadline, status: status || 'Draft', value: value || 0, notes: notes || '', description: description || null, mandataire_id: mandataire_id || null, type, surface: surface || 0, construction_cost: construction_cost || 0, honoraires_percent: honoraires_percent || 0, complexity_rate: complexity_rate ?? null, base_fee_percent: base_fee_percent ?? null, miqcp_assessment: miqcp_assessment || null, mandatory_visit: !!mandatory_visit, visit_date: visit_date || null, withdrawal_deadline: withdrawal_deadline || null, archived: !!archived, ville_execution: ville_execution || null, adresse_terrain: adresse_terrain || null, site_lat: finiteOrNull(site_lat), site_lon: finiteOrNull(site_lon), enveloppe_previsionnelle: enveloppe_previsionnelle ?? null, honoraires_retenus_montant: honoraires_retenus_montant ?? null, fee_distribution: fee_distribution || null, vat_rate: vat_rate ?? 20, decimal_precision: decimal_precision ?? 2, exclusivite: exclusivite || null });
      if (te) throw te;
      if (specialties_list?.length) await tenantScopedFrom(supabaseAdmin, tenantId, 'tender_specialties').insert(specialties_list.map((s: any) => ({ id: crypto.randomUUID(), tender_id: id, specialty_name: s.specialty_name, contact_id: s.contact_id || null })));
      if (milestones_list?.length) await tenantScopedFrom(supabaseAdmin, tenantId, 'milestones').insert(milestonesForInsert(milestones_list, id));
      if (evaluation_criteria_list?.length) await tenantScopedFrom(supabaseAdmin, tenantId, 'tender_evaluation_criteria').insert(evaluation_criteria_list.map((c: any, i: number) => ({ id: crypto.randomUUID(), tender_id: id, label: c.label, weight_pct: c.weight_pct || 0, sort_order: i })));
      if (groupement_retenu_list?.length) await tenantScopedFrom(supabaseAdmin, tenantId, 'tender_groupement_membres').insert(groupement_retenu_list.map((m: any, i: number) => ({ id: crypto.randomUUID(), tender_id: id, role: m.role, contact_id: m.contact_id || null, name: m.name || null, sort_order: i })));
      const { data } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tenders').select('*, tender_specialties(*), tender_evaluation_criteria(*), tender_groupement_membres(*)').eq('id', id).single();
      // Log activity
      const userNameTndr = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userNameTndr, `Nouvel appel d'offres "${title}"`, title, id, 'tender', 'Appels d\'offres');
      dispatchWebhookEvent(supabaseAdmin, tenantId, 'tender.created', { id, title, client, submission_deadline, value: value || 0 });
      res.status(201).json({ ...(data || {}), specialties_list: (data as any)?.tender_specialties || [], evaluation_criteria_list: (data as any)?.tender_evaluation_criteria || [], groupement_retenu_list: (data as any)?.tender_groupement_membres || [] });
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Failed to create tender: " + e.message }); }
  });

  app.delete("/api/tenders/:id", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const { data: tender } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tenders').select('title').eq('id', id).maybeSingle();
      await tenantScopedFrom(supabaseAdmin, tenantId, 'tender_specialties').delete().eq('tender_id', id);
      await tenantScopedFrom(supabaseAdmin, tenantId, 'milestones').delete().eq('tender_id', id);
      await tenantScopedFrom(supabaseAdmin, tenantId, 'tender_evaluation_criteria').delete().eq('tender_id', id);
      await tenantScopedFrom(supabaseAdmin, tenantId, 'tender_groupement_membres').delete().eq('tender_id', id);
      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tenders').delete().eq('id', id);
      if (error) throw error;
      const title = (tender as any)?.title || '';
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, `Suppression de l'appel d'offres "${title}"`, title, id, 'tender', 'Appels d\'offres');
      res.json({ success: true });
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Failed to delete tender" }); }
  });

  app.put("/api/tenders/:id/bid-costs", async (req: any, res: any) => {
    if (!validCosts(req.body)) return res.status(400).json({ error: 'Bilan invalide.' });
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tenders')
        .update({ bid_costs: req.body }).eq('id', req.params.id).select('id').maybeSingle();
      if (error) throw error;
      if (!data) return res.status(404).json({ error: 'Dossier introuvable.' });
      res.json({ success: true });
    } catch (e) {
      captureWithContext(e, { route: 'PUT /api/tenders/:id/bid-costs', userId: req.user?.id });
      res.status(500).json({ error: 'Enregistrement impossible.' });
    }
  });

  // Statut et archivage seuls : PUT /api/tenders/:id réécrit toute la fiche et ses jalons.
  app.put("/api/tenders/:id/tracking", async (req: any, res: any) => {
    const { status, archived } = req.body ?? {};
    const validStatus = status === undefined || TENDER_STATUSES.includes(status);
    const validArchived = archived === undefined || typeof archived === 'boolean';
    if (!validStatus || !validArchived || (status === undefined && archived === undefined)) {
      return res.status(400).json({ error: 'Statut ou archivage invalide.' });
    }
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tenders')
        .update({ ...(status !== undefined ? { status } : {}), ...(archived !== undefined ? { archived } : {}) })
        .eq('id', req.params.id).select('id').maybeSingle();
      if (error) throw error;
      if (!data) return res.status(404).json({ error: "Appel d'offres introuvable." });
      res.json({ success: true });
    } catch (e) {
      captureWithContext(e, { route: 'PUT /api/tenders/:id/tracking', userId: req.user?.id });
      res.status(500).json({ error: 'Enregistrement impossible.' });
    }
  });

  // Adresse du DCE seule : jamais écrite par PUT /api/tenders/:id, pour qu'un écran resté ouvert ne l'efface pas.
  app.put("/api/tenders/:id/dce-url", async (req: any, res: any) => {
    const raw = req.body?.dce_url;
    const cleared = raw === null || raw === '';
    const dce_url = cleared ? null : normalizeWebLink(raw);
    if (!cleared && !dce_url) return res.status(400).json({ error: 'Adresse web invalide.' });
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tenders')
        .update({ dce_url }).eq('id', req.params.id).select('id').maybeSingle();
      if (error) throw error;
      if (!data) return res.status(404).json({ error: "Appel d'offres introuvable." });
      res.json({ dce_url });
    } catch (e) {
      captureWithContext(e, { route: 'PUT /api/tenders/:id/dce-url', userId: req.user?.id });
      res.status(500).json({ error: 'Enregistrement impossible.' });
    }
  });

  app.put("/api/tenders/:id/category", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const facets = req.body?.facets;
      const category = req.body?.category;
      if (facets !== undefined && !validFacets(facets)) return res.status(400).json({ error: 'Classement invalide.' });
      if (facets === undefined && category !== null && !awardCategories.includes(category)) return res.status(400).json({ error: 'Catégorie invalide.' });
      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tenders')
        .update(facets === undefined ? { project_category: category } : { project_facets: facets }).eq('id', req.params.id).select('id').maybeSingle();
      if (error) throw error;
      if (!data) return res.status(404).json({ error: "Appel d'offres introuvable." });
      res.json({ success: true });
    } catch (e) {
      captureWithContext(e, { route: 'PUT /api/tenders/:id/category', userId: req.user?.id });
      res.status(500).json({ error: 'Enregistrement impossible.' });
    }
  });

  app.put("/api/tenders/:id", async (req: any, res: any) => {
    let tenantId: string | undefined;
    try {
      tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const { title, client, submission_deadline, status, value, notes, description, mandataire_id, type, surface, construction_cost, honoraires_percent, complexity_rate, base_fee_percent, miqcp_assessment, mandatory_visit, visit_date, withdrawal_deadline, archived, specialties_list, milestones_list, evaluation_criteria_list, ville_execution, adresse_terrain, site_lat, site_lon, enveloppe_previsionnelle, groupement_retenu_list, honoraires_retenus_montant, fee_distribution, vat_rate, decimal_precision, exclusivite } = req.body;
      const erreurTranches = erreurTranchesJson(fee_distribution);
      if (erreurTranches) return res.status(400).json({ error: `Tranches invalides : ${erreurTranches}` });
      if (mandataire_id && !(await assertTenantEntity(supabaseAdmin, 'contacts', mandataire_id, tenantId))) {
        return res.status(400).json({ error: "Mandataire introuvable pour ce cabinet." });
      }
      if (!(await assertSpecialtyContacts(supabaseAdmin, tenantId, specialties_list))) {
        return res.status(400).json({ error: "Contact de spécialité introuvable pour ce cabinet." });
      }
      if (!(await assertGroupementContacts(supabaseAdmin, tenantId, groupement_retenu_list))) {
        return res.status(400).json({ error: "Contact du groupement retenu introuvable pour ce cabinet." });
      }
      const { error: ue } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tenders').update({ title, client, submission_deadline, status, value: value || 0, notes: notes || '', description: description ?? null, mandataire_id: mandataire_id || null, type, surface: surface || 0, construction_cost: construction_cost || 0, honoraires_percent: honoraires_percent || 0, complexity_rate: complexity_rate ?? null, base_fee_percent: base_fee_percent ?? null, miqcp_assessment: miqcp_assessment || null, mandatory_visit: !!mandatory_visit, visit_date: visit_date || null, withdrawal_deadline: withdrawal_deadline || null, archived: !!archived, ville_execution: ville_execution || null, adresse_terrain: adresse_terrain || null, site_lat: finiteOrNull(site_lat), site_lon: finiteOrNull(site_lon), enveloppe_previsionnelle: enveloppe_previsionnelle ?? null, honoraires_retenus_montant: honoraires_retenus_montant ?? null, fee_distribution: fee_distribution ?? null, vat_rate: vat_rate ?? 20, decimal_precision: decimal_precision ?? 2, exclusivite: exclusivite || null }).eq('id', id);
      if (ue) throw ue;
      await tenantScopedFrom(supabaseAdmin, tenantId, 'tender_specialties').delete().eq('tender_id', id);
      if (specialties_list?.length) await tenantScopedFrom(supabaseAdmin, tenantId, 'tender_specialties').insert(specialties_list.map((s: any) => ({ id: crypto.randomUUID(), tender_id: id, specialty_name: s.specialty_name, contact_id: s.contact_id || null })));
      // Les identifiants déjà rattachés à cet appel d'offres sont conservés : une dépendance entre jalons
      // les désigne, et un identifiant venu d'un autre cabinet n'est jamais repris.
      const { data: existingMs } = await tenantScopedFrom(supabaseAdmin, tenantId, 'milestones').select('id').eq('tender_id', id);
      const ownMilestoneIds = new Set<string>((existingMs || []).map((r: any) => r.id));
      await tenantScopedFrom(supabaseAdmin, tenantId, 'milestones').delete().eq('tender_id', id);
      if (milestones_list?.length) await tenantScopedFrom(supabaseAdmin, tenantId, 'milestones').insert(milestonesForInsert(milestones_list, id, ownMilestoneIds));
      if (evaluation_criteria_list !== undefined) {
        await tenantScopedFrom(supabaseAdmin, tenantId, 'tender_evaluation_criteria').delete().eq('tender_id', id);
        if (evaluation_criteria_list?.length) await tenantScopedFrom(supabaseAdmin, tenantId, 'tender_evaluation_criteria').insert(evaluation_criteria_list.map((c: any, i: number) => ({ id: crypto.randomUUID(), tender_id: id, label: c.label, weight_pct: c.weight_pct || 0, sort_order: i })));
      }
      if (groupement_retenu_list !== undefined) {
        await tenantScopedFrom(supabaseAdmin, tenantId, 'tender_groupement_membres').delete().eq('tender_id', id);
        if (groupement_retenu_list?.length) await tenantScopedFrom(supabaseAdmin, tenantId, 'tender_groupement_membres').insert(groupement_retenu_list.map((m: any, i: number) => ({ id: crypto.randomUUID(), tender_id: id, role: m.role, contact_id: m.contact_id || null, name: m.name || null, sort_order: i })));
      }
      const { data } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tenders').select('*, tender_specialties(*), tender_evaluation_criteria(*), tender_groupement_membres(*)').eq('id', id).single();
      const criteria = ((data as any)?.tender_evaluation_criteria || []).slice().sort((a: any, b: any) => (a.sort_order || 0) - (b.sort_order || 0));
      const groupement = ((data as any)?.tender_groupement_membres || []).slice().sort((a: any, b: any) => (a.sort_order || 0) - (b.sort_order || 0));
      res.json({ ...(data || {}), specialties_list: (data as any)?.tender_specialties || [], evaluation_criteria_list: criteria, groupement_retenu_list: groupement });
    } catch (e: any) { captureWithContext(e, { route: 'PUT /api/tenders/:id', tenantId, userId: req.user?.id }); res.status(500).json({ error: "Failed to update tender: " + e.message }); }
  });

  // Candidatures similaires : d'autres affaires du cabinet dont le résultat
  // (groupement retenu) est connu, retrouvées par type de procédure ou par
  // spécialité commune — affiché dans l'analyse concurrentielle de l'onglet
  // Aperçu (src/pages/TenderDetail.tsx). Le rapprochement se fait en mémoire
  // (specialties et membres du groupement joints séparément) plutôt que via
  // un embed PostgREST, pour rester simple sur un nombre d'affaires par
  // cabinet toujours modeste.
  app.get("/api/tenders/:id/candidatures-similaires", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const { data: tender } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tenders').select('id, type').eq('id', id).maybeSingle();
      if (!tender) return res.status(404).json({ error: "Appel d'offres introuvable." });

      const { data: ownSpecialties } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tender_specialties').select('specialty_name').eq('tender_id', id);
      const ownSpecialtyNames = new Set((ownSpecialties || []).map((s: any) => (s.specialty_name || '').trim().toLowerCase()).filter(Boolean));

      // Une affaire n'a un résultat connu que si elle porte au moins un
      // membre de groupement retenu — le champ unique entreprise_retenue
      // (filtrable en un .not(...is.null)) a été remplacé par cette table.
      const { data: allGroupementRows } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tender_groupement_membres').select('tender_id, role, contact_id, name, sort_order');
      const groupementByTender = new Map<string, any[]>();
      for (const m of (allGroupementRows || []) as any[]) {
        if (m.tender_id === id) continue;
        if (!groupementByTender.has(m.tender_id)) groupementByTender.set(m.tender_id, []);
        groupementByTender.get(m.tender_id)!.push(m);
      }
      const resultTenderIds = [...groupementByTender.keys()];
      if (resultTenderIds.length === 0) return res.json([]);

      const { data: candidates } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tenders')
        .select('id, title, client, type, honoraires_retenus_montant, enveloppe_previsionnelle, submission_deadline')
        .in('id', resultTenderIds);
      const candidateList = (candidates || []) as any[];

      const { data: candidateSpecialties } = candidateList.length
        ? await tenantScopedFrom(supabaseAdmin, tenantId, 'tender_specialties').select('tender_id, specialty_name').in('tender_id', candidateList.map(c => c.id))
        : { data: [] as any[] };
      const specialtiesByTender = new Map<string, Set<string>>();
      for (const s of (candidateSpecialties || []) as any[]) {
        const key = (s.specialty_name || '').trim().toLowerCase();
        if (!key) continue;
        if (!specialtiesByTender.has(s.tender_id)) specialtiesByTender.set(s.tender_id, new Set());
        specialtiesByTender.get(s.tender_id)!.add(key);
      }

      const similar = candidateList
        .filter(c => {
          const sameType = !!tender.type && !!c.type && String(c.type).toLowerCase() === String(tender.type).toLowerCase();
          const sharedSpecialty = ownSpecialtyNames.size > 0 && [...(specialtiesByTender.get(c.id) || [])].some(name => ownSpecialtyNames.has(name));
          return sameType || sharedSpecialty;
        })
        .sort((a, b) => String(b.submission_deadline || '').localeCompare(String(a.submission_deadline || '')))
        .slice(0, 10)
        .map(c => ({
          id: c.id, title: c.title, client: c.client, type: c.type,
          honoraires_retenus_montant: c.honoraires_retenus_montant, enveloppe_previsionnelle: c.enveloppe_previsionnelle,
          submission_deadline: c.submission_deadline,
          groupement_retenu_list: (groupementByTender.get(c.id) || []).slice().sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0)),
        }));

      res.json(similar);
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Failed to fetch similar tenders" }); }
  });

  app.put('/api/tender-assessments/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const assessment = parseAssessment(req.body);
      if (!assessment) return res.status(400).json({ error: 'Évaluation invalide.' });
      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tenders')
        .update({ bid_assessment: assessment }).eq('id', req.params.id).select('id').maybeSingle();
      if (error) throw error;
      if (!data) return res.status(404).json({ error: "Appel d'offres introuvable." });
      res.json(assessment);
    } catch (e) {
      captureWithContext(e, { route: 'PUT /api/tender-assessments/:id', userId: req.user?.id });
      res.status(500).json({ error: 'Enregistrement impossible.' });
    }
  });
}
