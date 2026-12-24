import { stripProposalTracking, followUpDate } from '../../src/lib/proposalFollowUp';
// Phase 7 extraction — moved out of server.ts's inline Proposals section
// (the last domain of the deliberately-deferred core, alongside Invoices).
// getNextDocNumber (auto-numbering, shared with notesHonoraires.ts and the
// new invoices.ts) is injected the same way notesHonoraires.ts already
// receives it — see server/getNextDocNumber.ts.
import type { Express } from 'express';
import { proposalToXml, xmlToProposal } from '../../src/lib/xmlHelper';
import { validateBody } from '../../src/lib/validateRequest';
import { proposalSchema } from '../../src/schemas/proposal.schema';
import { assertTenantEntity } from '../assertTenantEntity';
import { erreurTranchesJson } from '../../src/lib/tranches';
import { avecTotauxHonoraires, honorairesAEnregistrer } from '../../src/lib/totalHonoraires';
import { serializeProposalIllustrations } from '../../src/lib/proposalIllustrations';
import { dispatchWebhookEvent } from '../webhookDispatch';

import { projectRowFromProposal } from '../../src/lib/proposalToProject';
import { cotraitantsDe } from '../../src/lib/contratFromProposal';
import type { ProposalAcceptance } from '../../src/types';
import { contratALAcceptation, creerContratPropositionAcceptee, sousTraitantsVersIntervenants } from '../proposalContrat';
import { nextProjectCode } from '../projectCode';
import { snapshotBeforeIndiceChange } from '../proposalRevisions';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  getUserName: (tenantId: string, userId: string, email?: string) => Promise<string>;
  logActivity: (tenantId: string, userId: string, userName: string, action: string, target: string, targetId: string, targetType: string, category: string) => void;
  captureWithContext: (error: any, context: Record<string, any>) => void;
  getNextDocNumber: (tenantId: string, settingCol: string, countTable: string, defaultPrefix: string) => Promise<string>;
  upload: any;
}

export function registerProposalRoutes(app: Express, { supabaseAdmin, getTenantId, getUserName, logActivity, captureWithContext, getNextDocNumber, upload }: RouteDeps) {
  app.get("/api/proposals", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data: proposals, error } = await supabaseAdmin.from('proposals').select('*, proposal_specialties(*), contacts(first_name, last_name)').eq('tenant_id', tenantId).order('created_at', { ascending: false });
      if (error) throw error;
      const result = (proposals || []).map((p: any) => {
        const contact = p.contacts;
        const client_name = contact ? `${contact.first_name || ''} ${contact.last_name || ''}`.trim() : '';
        const { contacts: _c, ...rest } = p;
        // Total recalculé à la lecture : une ligne à l'ancien format est corrigée à l'affichage, jamais en base.
        return { ...avecTotauxHonoraires(rest), client_name, specialties_list: p.proposal_specialties || [] };
      });
      res.json(result);
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Failed to fetch proposals" }); }
  });

  app.post("/api/proposals", validateBody(proposalSchema), async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const corps = stripProposalTracking(req.body);
      const erreurTranches = erreurTranchesJson(corps.fee_distribution);
      if (erreurTranches) return res.status(400).json({ error: `Tranches invalides : ${erreurTranches}` });
      const p = avecTotauxHonoraires(corps);
      const id = p.id || crypto.randomUUID();
      const created_at = new Date().toISOString();
      const { specialties_list, acceptance: _acc, client_name: _cn, construction_cost_num: _ccn, ...proposalData } = p;
      // `client_id` is a contacts.id accepted straight from the body — a
      // devis would otherwise happily point at another tenant's contact,
      // and the GET /api/proposals join would leak that contact's name back.
      if (proposalData.client_id && !(await assertTenantEntity(supabaseAdmin, 'contacts', proposalData.client_id, tenantId))) {
        return res.status(400).json({ error: "Client introuvable pour ce cabinet." });
      }
      // Auto-generate readable reference if not provided
      if (!proposalData.reference) {
        proposalData.reference = await getNextDocNumber(tenantId, 'num_prefix_devis', 'proposals', 'DEVIS');
      }
      const { error: insErr } = await supabaseAdmin.from('proposals').insert({ ...proposalData, id, tenant_id: tenantId, created_at, ...(p.status === 'Sent' ? { sent_at: created_at, next_follow_up_at: followUpDate(created_at) } : {}), amount: p.amount || 0, status: p.status || 'Draft' });
      if (insErr) throw insErr;
      if (specialties_list && Array.isArray(specialties_list)) {
        const specs = specialties_list.map((spec: any) => ({ id: crypto.randomUUID(), proposal_id: id, tenant_id: tenantId, specialty_name: spec.specialty_name, contact_id: spec.contact_id || null, role: spec.role || 'cotraitant' }));
        if (specs.length > 0) { const { error: specErr } = await supabaseAdmin.from('proposal_specialties').insert(specs); if (specErr) throw specErr; }
      }
      const { data: proposal } = await supabaseAdmin.from('proposals').select('*, proposal_specialties(*), contacts(first_name, last_name)').eq('id', id).single();
      const contact = (proposal as any)?.contacts;
      const client_name = contact ? `${contact.first_name || ''} ${contact.last_name || ''}`.trim() : '';
      const { contacts: _c, ...rest } = (proposal as any) || {};
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, `Création du devis "${proposalData.reference}"`, client_name, id, 'proposal', 'Devis');
      res.status(201).json({ ...avecTotauxHonoraires(rest), client_name, specialties_list: (proposal as any)?.proposal_specialties || [] });
    } catch (error: any) {
      console.error("Error creating proposal:", error);
      res.status(500).json({ error: "Failed to create proposal: " + error.message });
    }
  });

  app.put("/api/proposals/:id", validateBody(proposalSchema), async (req: any, res: any) => {
    let tenantId: string | undefined;
    try {
      tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const p = stripProposalTracking(req.body);
      const erreurTranches = erreurTranchesJson(p.fee_distribution);
      if (erreurTranches) return res.status(400).json({ error: `Tranches invalides : ${erreurTranches}` });

      // Fetch old proposal to check status transition
      const { data: oldProposal } = await supabaseAdmin.from('proposals').select('*').eq('id', id).eq('tenant_id', tenantId).single();

      if (!oldProposal) return res.status(404).json({ error: 'Proposition introuvable.' });
      if (['creating', 'draft', 'unknown', 'inprogress'].includes(oldProposal.signature_status)) return res.status(409).json({ error: 'Terminez ou retirez la demande de signature avant de modifier la proposition.' });
      if (oldProposal.archived_at) return res.status(409).json({ error: 'Restaurez cette proposition avant de la modifier.' });
      // Le total suit toujours les missions, que la modification vienne de l'écran, d'un agent ou d'un connecteur.
      Object.assign(p, honorairesAEnregistrer(oldProposal, p));
      const { specialties_list, proposal_specialties: _ps, acceptance: _acc, id: _pid, tenant_id: _tid, created_at: _ca, client_name: _cn, construction_cost_num: _ccn2, ...updateData } = p;
      if (updateData.client_id && !(await assertTenantEntity(supabaseAdmin, 'contacts', updateData.client_id, tenantId))) {
        return res.status(400).json({ error: "Client introuvable pour ce cabinet." });
      }
      if (p.status === 'Sent' && oldProposal.status !== 'Sent') {
        updateData.sent_at = oldProposal.sent_at || new Date().toISOString();
        updateData.next_follow_up_at = followUpDate(updateData.sent_at);
      }
      if (p.status === 'Accepted' || p.status === 'Rejected') updateData.next_follow_up_at = null;
      // Changer d'indice (A vers B) met d'abord de côté une copie complète de l'indice quitté (historique des indices).
      // Copie impossible : la modification est refusée, rien n'est écrit (server/proposalRevisions.ts).
      if (typeof p.ind === 'string' && await snapshotBeforeIndiceChange({
        res, supabaseAdmin, tenantId, proposalId: id, kind: 'proposition',
        oldIndice: oldProposal.ind, newIndice: p.ind, row: oldProposal, userId: req.user.id,
      })) return;
      const { error: updErr } = await supabaseAdmin.from('proposals').update(updateData).eq('id', id).eq('tenant_id', tenantId);
      if (updErr) throw updErr;

      // Update specialties: delete + reinsert
      await supabaseAdmin.from('proposal_specialties').delete().eq('proposal_id', id).eq('tenant_id', tenantId);
      if (specialties_list && Array.isArray(specialties_list) && specialties_list.length > 0) {
        const specs = specialties_list.map((spec: any) => ({ id: spec.id || crypto.randomUUID(), proposal_id: id, tenant_id: tenantId, specialty_name: spec.specialty_name, contact_id: spec.contact_id || null, role: spec.role || 'cotraitant' }));
        const { error: specErr } = await supabaseAdmin.from('proposal_specialties').insert(specs);
        if (specErr) throw specErr;
      }

      const totalEnregistre = avecTotauxHonoraires({ ...oldProposal, ...p }).amount;
      let acceptance: ProposalAcceptance | undefined;
      // If status changed to Accepted, create a project
      if (p.status === 'Accepted' && oldProposal?.status !== 'Accepted') {
        const projectId = crypto.randomUUID();
        let clientName = 'Unknown Client';
        if (p.client_id) {
          const { data: clientData } = await supabaseAdmin.from('contacts').select('first_name, last_name').eq('id', p.client_id).eq('tenant_id', tenantId).single();
          if (clientData) clientName = `${clientData.first_name || ''} ${clientData.last_name || ''}`.trim();
        }
        // Toutes les informations de la proposition passent dans l'affaire (src/lib/proposalToProject.ts).
        // La ligne enregistrée complète le corps de la requête : un champ absent du formulaire n'est pas perdu.
        // Le numéro d'affaire est attribué ici, à la suite du dernier numéro du cabinet (server/projectCode.ts) :
        // celui que la proposition porte éventuellement (`project_code`) n'est qu'une référence de devis.
        const projectRow = projectRowFromProposal(avecTotauxHonoraires({ ...oldProposal, ...p, id }), { projectId, tenantId, clientName, today: new Date() });
        projectRow.project_code = await nextProjectCode(supabaseAdmin, tenantId);
        const { error: projErr } = await supabaseAdmin.from('projects').insert(projectRow);
        if (projErr) throw projErr;
        // Les réunions préparées sur la proposition rejoignent l'affaire (le lien à la proposition reste).
        await supabaseAdmin.from('meetings').update({ project_id: projectId }).eq('proposal_id', id).eq('tenant_id', tenantId).is('project_id', null);
        // Les cotraitants rejoignent le groupement de l'affaire, les sous-traitants ses intervenants.
        const groupement = cotraitantsDe(specialties_list);
        if (groupement.length > 0) {
          const cots = groupement.map((spec: any) => ({ id: crypto.randomUUID(), project_id: projectId, tenant_id: tenantId, specialty: spec.specialty_name, contact_id: spec.contact_id || null }));
          await supabaseAdmin.from('project_cotraitants').insert(cots);
        }
        await sousTraitantsVersIntervenants(supabaseAdmin, tenantId, specialties_list, projectId);

        // Contrat brouillon à chaque acceptation, sauf marché public (server/proposalContrat.ts).
        acceptance = await contratALAcceptation(supabaseAdmin, tenantId, {
          ...oldProposal, ...updateData, id, specialties_list: specialties_list || [],
        }, projectId);
        // Une proposition convertie est rangée d'elle-même : elle n'attend plus de réponse
        // du client, donc ni relance ni rappel téléphonique. « Restaurer » la rouvre.
        const { error: archiveErr } = await supabaseAdmin.from('proposals')
          .update({ archived_at: new Date().toISOString(), archive_reason: 'converted', next_follow_up_at: null })
          .eq('id', id).eq('tenant_id', tenantId);
        if (archiveErr) console.error('Failed to archive converted proposal:', archiveErr.message);
        dispatchWebhookEvent(supabaseAdmin, tenantId, 'proposal.accepted', { id, title: p.title, amount: totalEnregistre, client_id: p.client_id || null, project_id: projectId });
      } else if (p.status === 'Rejected' && oldProposal?.status !== 'Rejected') {
        dispatchWebhookEvent(supabaseAdmin, tenantId, 'proposal.declined', { id, title: p.title, amount: totalEnregistre, client_id: p.client_id || null });
      }

      const { data: proposal } = await supabaseAdmin.from('proposals').select('*, proposal_specialties(*), contacts(first_name, last_name)').eq('id', id).eq('tenant_id', tenantId).single();
      const contact = (proposal as any)?.contacts;
      const client_name = contact ? `${contact.first_name || ''} ${contact.last_name || ''}`.trim() : '';
      const { contacts: _c, ...rest } = (proposal as any) || {};
      res.json({ ...avecTotauxHonoraires(rest), client_name, specialties_list: (proposal as any)?.proposal_specialties || [], ...(acceptance ? { acceptance } : {}) });
    } catch (error: any) {
      captureWithContext(error, { route: 'PUT /api/proposals/:id', tenantId, userId: req.user?.id });
      res.status(500).json({ error: "Failed to update proposal: " + error.message });
    }
  });

  // Contrat d'une proposition déjà acceptée : marché public dont on choisit de créer le contrat,
  // ou contrat qui n'a pas pu l'être à l'acceptation. Un seul contrat par affaire.
  app.post("/api/proposals/:id/contrat", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const result = await creerContratPropositionAcceptee(supabaseAdmin, tenantId, req.params.id);
      res.status(result.status).json(result.body);
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Le contrat n'a pas pu être créé." }); }
  });

  // Plan et photos de la proposition : enregistrés à part du formulaire, car les images sont
  // déjà déposées comme documents au moment où l'architecte les ajoute.
  app.put("/api/proposals/:id/illustrations", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!Array.isArray(req.body?.illustrations)) return res.status(400).json({ error: "Liste d'illustrations invalide." });
      if (!(await assertTenantEntity(supabaseAdmin, 'proposals', req.params.id, tenantId))) {
        return res.status(404).json({ error: "Proposition introuvable." });
      }
      const illustrations = serializeProposalIllustrations(req.body.illustrations);
      const { error } = await supabaseAdmin.from('proposals').update({ illustrations }).eq('id', req.params.id).eq('tenant_id', tenantId);
      if (error) throw error;
      res.json({ illustrations });
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Échec de l'enregistrement du plan et des photos." }); }
  });

  app.delete("/api/proposals/:id", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const { data: proposal } = await supabaseAdmin.from('proposals').select('title, status').eq('id', id).eq('tenant_id', tenantId).maybeSingle();
      if ((proposal as any)?.status !== 'Draft') {
        return res.status(400).json({ error: "Seuls les devis en brouillon peuvent être supprimés. Rejetez ce devis à la place." });
      }
      await supabaseAdmin.from('proposal_specialties').delete().eq('proposal_id', id).eq('tenant_id', tenantId);
      const { error } = await supabaseAdmin.from('proposals').delete().eq('id', id).eq('tenant_id', tenantId);
      if (error) throw error;
      const title = (proposal as any)?.title || '';
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, `Suppression du devis "${title}"`, title, id, 'proposal', 'Devis');
      res.json({ success: true });
    } catch (e: any) {
      console.error("Error deleting proposal:", e);
      res.status(500).json({ error: "Failed to delete proposal: " + e.message });
    }
  });

  app.get("/api/proposals/:id/export", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data: proposal, error } = await supabaseAdmin.from('proposals').select('*').eq('id', req.params.id).eq('tenant_id', tenantId).single();
      if (error || !proposal) return res.status(404).json({ error: "Proposal not found" });
      const xml = proposalToXml(avecTotauxHonoraires(proposal));
      res.setHeader("Content-Type", "application/xml");
      res.setHeader("Content-Disposition", `attachment; filename=proposal_${(proposal as any).id}.xml`);
      res.send(xml);
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Failed to export proposal" }); }
  });

  app.post("/api/proposals/import", upload.single("file"), async (req: any, res: any) => {
    try {
      if (!req.file) return res.status(400).json({ error: "No file uploaded" });
      const tenantId = await getTenantId(req.user.id);
      const xml = req.file.buffer.toString('utf-8');
      const proposalData = xmlToProposal(xml);
      const id = crypto.randomUUID();
      const created_at = new Date().toISOString();
      const { error } = await supabaseAdmin.from('proposals').insert({ id, tenant_id: tenantId, title: proposalData.title || 'Imported Proposal', description: proposalData.description || '', created_at, status: 'Draft' });
      if (error) throw error;
      res.json({ success: true, id });
    } catch (error: any) {
      console.error("Error importing proposal:", error);
      res.status(500).json({ error: "Failed to import proposal: " + error.message });
    }
  });
}
