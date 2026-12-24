// Phase 7 extraction — moved out of server.ts's "── Notes d'honoraires ──"
// section. getNextDocNumber (auto-numbering, shared with Proposals) stays
// defined in server.ts and is passed in rather than duplicated, since
// Proposals itself is deliberately not extracted yet (deferred to last with
// invoices/auth/billing per the Phase 7 plan).
import type { Express } from 'express';
import { montantsDuHt, tauxTvaOu } from '../../src/lib/invoiceTotals';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { firstForeignRelation } from '../assertTenantEntity';
import { computeInvoiceDueDate, resolveInvoicePaymentTermsDays } from '../invoiceDueDate';
import { getActiveAccountingProvider, syncInvoiceToAccounting } from '../invoiceAccountingSync';
import { ensureCanWriteInvoices, getCallerRole, visibleProjectIds } from '../invoiceAccess';

// Seule la part facturée par l'agence alimente la facture, à la création comme en édition.
function invoiceFields(note: any) {
  // TVA et TTC calculés ici, pas recopiés de la note (montants du navigateur).
  const { net, vat, gross } = montantsDuHt(note.montant_ht, note.tva_rate);
  return {
    amount: net, tax_amount: vat, total_amount: gross,
    vat_rate: tauxTvaOu(note.tva_rate), advancement_pct: note.pct_facturation_cumule ?? 0,
    phases: note.phases ?? [],
    description: `Note d'honoraires ${note.numero || ''}${note.objet ? ' — ' + note.objet : ''}`.trim(),
  };
}

// TVA et TTC d'une note : déduits du HT et du taux, jamais recopiés du navigateur.
function totauxNote(champs: any, avant?: any) {
  if (champs.montant_ht === undefined && champs.tva_rate === undefined && champs.montant_ttc === undefined && champs.montant_tva === undefined) return {};
  const ht = champs.montant_ht ?? avant?.montant_ht;
  if (ht === undefined || ht === null) return {};
  const { net, vat, gross } = montantsDuHt(ht, champs.tva_rate ?? avant?.tva_rate);
  return { montant_ht: net, montant_tva: vat, montant_ttc: gross };
}

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  captureWithContext: (error: any, context: { route: string; tenantId?: string; userId?: string }) => void;
  getNextDocNumber: (tenantId: string, settingCol: string, countTable: string, defaultPrefix: string) => Promise<string>;
  getNextAffaireInvoiceNumber: (tenantId: string, projectId: string) => Promise<string>;
  getUserName: (tenantId: string, userId: string, email?: string) => Promise<string>;
  logActivity: (tenantId: string, userId: string, userName: string, action: string, target: string, targetId: string, targetType: string, category: string) => void;
}

export function registerNotesHonorairesRoutes(app: Express, { supabaseAdmin, getTenantId, captureWithContext, getNextDocNumber, getNextAffaireInvoiceNumber, getUserName, logActivity }: RouteDeps) {
  // Chef de projet / utilisateur : les notes d'honoraires de leurs affaires
  // seulement (`null` = pas de restriction). Ils en préparent, mais ne
  // facturent pas : voir `ensureCanWriteInvoices` sur la route /facture.
  const visibleProjects = async (tenantId: string, userId: string) =>
    visibleProjectIds(supabaseAdmin, tenantId, userId, await getCallerRole(supabaseAdmin, tenantId, userId));

  const noteIsVisible = async (tenantId: string, noteId: string, visible: Set<string> | null) => {
    if (!visible) return true;
    const { data } = await tenantScopedFrom(supabaseAdmin, tenantId, 'notes_honoraires').select('project_id').eq('id', noteId).maybeSingle();
    return !!data && !!(data as any).project_id && visible.has((data as any).project_id);
  };

  app.get("/api/notes_honoraires", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const projectId = req.query.project_id as string | undefined;
      let query = tenantScopedFrom(supabaseAdmin, tenantId, 'notes_honoraires').select('*').order('created_at', { ascending: false });
      if (projectId) query = query.eq('project_id', projectId);
      const visible = await visibleProjects(tenantId, req.user.id);
      if (visible) {
        if (visible.size === 0) return res.json([]);
        query = query.in('project_id', [...visible]);
      }
      const { data, error } = await query;
      if (error) throw error;
      res.json(data || []);
    } catch (e: any) { console.error(e); res.status(500).json({ error: 'Failed to fetch notes honoraires' }); }
  });

  app.post("/api/notes_honoraires", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const body = req.body;
      const visible = await visibleProjects(tenantId, req.user.id);
      if (visible && (!body.project_id || !visible.has(body.project_id))) {
        return res.status(403).json({ error: 'Cette affaire ne fait pas partie de vos affaires.' });
      }
      // L'affaire et le contrat sont fournis par le navigateur : ils doivent
      // appartenir au cabinet, y compris pour les rôles que la visibilité
      // ci-dessus ne restreint pas (issue #245).
      const foreign = await firstForeignRelation(supabaseAdmin, tenantId, [
        { table: 'projects', id: body.project_id, label: 'Projet' },
        { table: 'contrats_moe', id: body.contrat_id, label: 'Contrat MOE' },
      ]);
      if (foreign) return res.status(400).json({ error: foreign });
      const id = body.id || crypto.randomUUID();
      const { id: _id, tenant_id: _tid, created_at: _ca, updated_at: _ua, invoice_id: _invoice, ...insertData } = body;
      // Auto-generate numero if not provided
      if (!insertData.numero) {
        insertData.numero = await getNextDocNumber(tenantId, 'num_prefix_honoraires', 'notes_honoraires', 'NH');
      }
      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'notes_honoraires').insert({ ...insertData, ...totauxNote(insertData), id, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
      if (error) throw error;
      const { data: created } = await tenantScopedFrom(supabaseAdmin, tenantId, 'notes_honoraires').select('*').eq('id', id).single();
      res.status(201).json(created);
    } catch (e: any) { console.error(e); res.status(500).json({ error: 'Failed to create note honoraires: ' + e.message }); }
  });

  app.put("/api/notes_honoraires/:id", async (req: any, res: any) => {
    let tenantId: string | undefined;
    try {
      tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const visible = await visibleProjects(tenantId, req.user.id);
      if (!(await noteIsVisible(tenantId, id, visible)) || (visible && req.body.project_id && !visible.has(req.body.project_id))) {
        return res.status(404).json({ error: 'Note honoraires introuvable' });
      }
      const { id: _id, tenant_id: _tid, created_at: _ca, updated_at: _ua, invoice_id: _invoice, ...updateData } = req.body;
      const foreign = await firstForeignRelation(supabaseAdmin, tenantId, [
        { table: 'projects', id: updateData.project_id, label: 'Projet' },
        { table: 'contrats_moe', id: updateData.contrat_id, label: 'Contrat MOE' },
      ]);
      if (foreign) return res.status(400).json({ error: foreign });
      const notes = tenantScopedFrom(supabaseAdmin, tenantId, 'notes_honoraires');
      const { data: before, error: readError } = await notes.select('*').eq('id', id).maybeSingle();
      if (readError) throw readError;
      if (!before) return res.status(404).json({ error: 'Note honoraires introuvable' });

      // Le lien de facturation est exclusivement celui enregistré en base.
      const invoiceId = before.invoice_id;
      const syncDraft = invoiceId && Object.keys(updateData).some(key =>
        ['montant_ht', 'montant_tva', 'montant_ttc', 'tva_rate', 'pct_facturation_cumule',
          'phases', 'numero', 'objet', 'date', 'project_id'].includes(key));
      let dates = {};
      if (syncDraft) {
        if (!(await ensureCanWriteInvoices(supabaseAdmin, tenantId, req.user.id, res))) return;
        const { data: invoice, error: invoiceError } = await supabaseAdmin.from('invoices')
          .select('id, status, project_id, issue_date, invoice_items(id)').eq('tenant_id', tenantId).eq('id', invoiceId).maybeSingle();
        if (invoiceError) throw invoiceError;
        if (!invoice || invoice.project_id !== before.project_id ||
            (updateData.project_id !== undefined && updateData.project_id !== before.project_id)) {
          return res.status(409).json({ error: 'Vérifiez le rattachement de la facture à cette opération.' });
        }
        const { data: synced, error: syncError } = await supabaseAdmin.from('invoice_accounting_sync')
          .select('id').eq('tenant_id', tenantId).eq('local_invoice_id', invoiceId).eq('sync_status', 'synced').limit(1);
        if (syncError) throw syncError;
        if (invoice.status !== 'Draft' || synced?.length) {
          return res.status(409).json({ error: 'Facture émise ou synchronisée. La note et la facture restent inchangées.' });
        }
        if (invoice.invoice_items?.length) {
          return res.status(409).json({ error: 'La facture contient des lignes manuelles. Vérifiez-les avant de modifier la note.' });
        }
        if (updateData.date && updateData.date !== before.date && updateData.date !== invoice.issue_date) {
          dates = { issue_date: updateData.date, due_date: computeInvoiceDueDate(updateData.date,
            await resolveInvoicePaymentTermsDays(supabaseAdmin, tenantId)) };
        }
      }

      let write = notes.update({ ...updateData, ...totauxNote(updateData, before), updated_at: new Date().toISOString() }).eq('id', id);
      if (before.updated_at) write = write.eq('updated_at', before.updated_at);
      if (invoiceId) write = write.eq('invoice_id', invoiceId);
      const { data: updated, error } = await write.select('*').maybeSingle();
      if (error) throw error;
      if (!updated) return res.status(409).json({ error: 'Note modifiée entre-temps. Rechargez la fiche.' });
      if (syncDraft) {
        try {
          const result = await supabaseAdmin.from('invoices').update({ ...invoiceFields(updated), ...dates })
            .eq('tenant_id', tenantId).eq('id', invoiceId).eq('project_id', before.project_id)
            .eq('status', 'Draft').select('id').maybeSingle();
          if (result.error) throw result.error;
          if (!result.data) throw new Error('La facture ne peut plus être modifiée.');
        } catch (failure) {
          // Ne pas écraser une édition concurrente lors de la restauration.
          const restore = Object.fromEntries(Object.keys(updateData).map(key => [key, before[key] ?? null]));
          const rollback = await notes.update({ ...restore, updated_at: before.updated_at })
            .eq('id', id).eq('updated_at', updated.updated_at).eq('invoice_id', invoiceId).select('id').maybeSingle();
          if (rollback.error || !rollback.data) throw new Error('Synchronisation incomplète. Vérifiez la note et sa facture.');
          throw failure;
        }
      }
      res.json(updated);
    } catch (e: any) { captureWithContext(e, { route: 'PUT /api/notes_honoraires/:id', tenantId, userId: req.user?.id }); res.status(500).json({ error: 'Failed to update note honoraires: ' + e.message }); }
  });

  app.delete("/api/notes_honoraires/:id", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await noteIsVisible(tenantId, req.params.id, await visibleProjects(tenantId, req.user.id)))) {
        return res.status(404).json({ error: 'Note honoraires introuvable' });
      }
      // Une note facturée justifie sa facture : la supprimer laisserait la
      // facture sans origine et permettrait de facturer deux fois.
      const { data: note, error: noteError } = await tenantScopedFrom(supabaseAdmin, tenantId, 'notes_honoraires').select('invoice_id').eq('id', req.params.id).maybeSingle();
      if (noteError) throw noteError;
      if ((note as any)?.invoice_id) {
        const { data: invoice, error: invoiceError } = await supabaseAdmin.from('invoices')
          .select('invoice_number, status').eq('id', (note as any).invoice_id).eq('tenant_id', tenantId).maybeSingle();
        if (invoiceError) throw invoiceError;
        if (invoice && (invoice as any).status !== 'Cancelled') {
          return res.status(409).json({ error: (invoice as any).status === 'Draft'
            ? "Cette note a une facture brouillon : supprimez d'abord cette facture."
            : `Cette note a été facturée (${(invoice as any).invoice_number || 'sans numéro'}) : elle ne peut pas être supprimée.` });
        }
      }
      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'notes_honoraires').delete().eq('id', req.params.id);
      if (error) throw error;
      res.json({ success: true });
    } catch (e: any) { console.error(e); res.status(500).json({ error: 'Failed to delete note honoraires' }); }
  });

  // Génère (ou renvoie, si déjà faite) la facture brouillon d'une note
  // d'honoraires — agence uniquement : les montants cotraitants/sous-traitants
  // de la note restent hors comptabilité agence (cf. le commentaire du schéma
  // sur notes_honoraires.cotraitants_facturation) et ne partent donc jamais
  // dans cette facture. Idempotent via notes_honoraires.invoice_id : rappeler
  // la route sur une note déjà facturée renvoie la facture existante au lieu
  // d'en recréer une.
  app.post("/api/notes_honoraires/:id/facture", async (req: any, res: any) => {
    let tenantId: string | undefined;
    try {
      tenantId = await getTenantId(req.user.id);
      if (!(await ensureCanWriteInvoices(supabaseAdmin, tenantId, req.user.id, res))) return;
      const { id } = req.params;
      const { data: note } = await tenantScopedFrom(supabaseAdmin, tenantId, 'notes_honoraires').select('*').eq('id', id).maybeSingle();
      if (!note) return res.status(404).json({ error: 'Note honoraires introuvable' });

      if ((note as any).invoice_id) {
        const { data: existing } = await supabaseAdmin.from('invoices').select('*').eq('id', (note as any).invoice_id).eq('tenant_id', tenantId).maybeSingle();
        if (existing) return res.json({ invoice: existing, already_existed: true });
        // La facture référencée a disparu (suppression manuelle) : on en régénère une.
      }

      const { data: settings } = await supabaseAdmin.from('settings').select('agencyName, address, siret, vatNumber, invoice_payment_terms_days').eq('tenant_id', tenantId).single();

      const invoiceId = crypto.randomUUID();
      const created_at = new Date().toISOString();
      // Un connecteur actif numérote : la facture naît sans numéro et le reçoit
      // de lui, comme par POST /api/invoices. Deux séries légales, sinon.
      const provider = await getActiveAccountingProvider(supabaseAdmin, tenantId);
      const invoiceNumber = provider === 'none' ? await getNextDocNumber(tenantId, 'num_prefix_facture', 'invoices', 'FAC') : null;
      const affaireInvoiceNumber = (note as any).project_id ? await getNextAffaireInvoiceNumber(tenantId, (note as any).project_id) : null;
      const fields = invoiceFields(note);
      const issueDate = (note as any).date || created_at.split('T')[0];
      const dueDate = computeInvoiceDueDate(issueDate, (settings as any)?.invoice_payment_terms_days);

      const { error: insErr } = await supabaseAdmin.from('invoices').insert({
        id: invoiceId, tenant_id: tenantId, invoice_number: invoiceNumber, project_id: (note as any).project_id,
        ...fields,
        status: 'Draft', due_date: dueDate, issue_date: issueDate,
        created_at,
        seller_name: (settings as any)?.agencyName || null, seller_address: (settings as any)?.address || null,
        seller_siret: (settings as any)?.siret || null, seller_vat_number: (settings as any)?.vatNumber || null,
        seller_iban: null, seller_bic: null,
        invoice_type: 'acompte', mission_id: null, mission_name: "Note d'honoraires",
        affaire_invoice_number: affaireInvoiceNumber,
      });
      if (insErr) throw insErr;

      const { error: updErr } = await tenantScopedFrom(supabaseAdmin, tenantId, 'notes_honoraires').update({ invoice_id: invoiceId, updated_at: new Date().toISOString() }).eq('id', id);
      if (updErr) throw updErr;

      let accounting_sync: any = null;
      if (provider !== 'none') {
        const { data: projet } = (note as any).project_id
          ? await supabaseAdmin.from('projects').select('name, project_code, address').eq('id', (note as any).project_id).eq('tenant_id', tenantId).maybeSingle()
          : { data: null };
        accounting_sync = { provider, ...(await syncInvoiceToAccounting(supabaseAdmin, tenantId, invoiceId, provider, {
          ...fields, invoice_type: 'acompte', project_id: (note as any).project_id, issue_date: issueDate, due_date: dueDate, items: [],
          project_name: (projet as any)?.name || null, project_code: (projet as any)?.project_code || null, project_address: (projet as any)?.address || null,
        })) };
      }

      const { data: invoice } = await supabaseAdmin.from('invoices').select('*').eq('id', invoiceId).single();
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, `Facture brouillon créée depuis la note d'honoraires "${(note as any).numero || id.slice(0, 8)}"`, fields.description, invoiceId, 'invoice', 'Factures');

      res.status(201).json({ invoice, already_existed: false, accounting_sync });
    } catch (e: any) {
      captureWithContext(e, { route: 'POST /api/notes_honoraires/:id/facture', tenantId, userId: req.user?.id });
      res.status(500).json({ error: 'Failed to create draft invoice: ' + e.message });
    }
  });
}
