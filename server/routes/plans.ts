// Phase 7 extraction — moved out of server.ts's Plans section.
//
// Le fichier passe par storeBusinessFile/removeBusinessFile
// (server/externalStorage/storeBusinessFile.ts), qui décide selon le cabinet
// entre Supabase Storage et l'espace qu'il a branché. Les plans sont, avec les
// documents, le poste de stockage qui pèse réellement — d'où leur présence dans
// le périmètre.
import type { Express } from 'express';
import { sanitizeFilename } from '../sanitizeFilename';
import { handleDocumentUpload } from '../documentUpload';
import { assertTenantEntity } from '../assertTenantEntity';
import { isOwnStorageRef } from '../externalStorage/externalRef';
import { buildPlanFolderPath } from '../externalStorage/businessFolderPath';
import { recoudreSuite } from '../planQr/store';
import type { RemoveBusinessFile, StoreBusinessFile } from '../externalStorage/storeBusinessFile';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  storeBusinessFile: StoreBusinessFile;
  removeBusinessFile: RemoveBusinessFile;
}

export function registerPlanRoutes(app: Express, { supabaseAdmin, getTenantId, storeBusinessFile, removeBusinessFile }: RouteDeps) {
  app.get("/api/plans", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { project_id } = req.query;
      const { data, error } = await supabaseAdmin.from('plans').select('*').eq('tenant_id', tenantId).eq('project_id', project_id as string);
      if (error) throw error;
      res.json(data);
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Failed to fetch plans" }); }
  });

  app.post("/api/plans", handleDocumentUpload('file'), async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id: bodyId, project_id, name, index, version, parent_id, category } = req.body;
      const file = req.file;
      if (!file) return res.status(400).json({ error: "No file uploaded" });
      if (project_id && !(await assertTenantEntity(supabaseAdmin, 'projects', project_id, tenantId))) {
        return res.status(400).json({ error: "Projet introuvable pour ce cabinet." });
      }
      if (parent_id && !(await assertTenantEntity(supabaseAdmin, 'plans', parent_id, tenantId))) {
        return res.status(400).json({ error: "Plan parent introuvable pour ce cabinet." });
      }
      const id = bodyId || crypto.randomUUID();
      const uploaded_at = new Date().toISOString();
      const { data: project } = project_id
        ? await supabaseAdmin.from('projects').select('project_code, name').eq('id', project_id).eq('tenant_id', tenantId).maybeSingle()
        : { data: null };
      const stored = await storeBusinessFile({
        tenantId,
        bucket: 'plans',
        folderPath: buildPlanFolderPath(project as any),
        fileName: file.originalname,
        supabasePath: `${tenantId}/${project_id}/${id}/${sanitizeFilename(file.originalname)}`,
      }, file.buffer, file.mimetype);
      const file_url = stored.fileUrl;
      const versionVal = version ? Number(version) : 1;
      const { error } = await supabaseAdmin.from('plans').insert({
        id, tenant_id: tenantId, project_id, name, file_url, storage_backend: stored.storageBackend, uploaded_at,
        index: index || 'A', version: versionVal, parent_id: parent_id || null, category: category || null
      });
      if (error) throw error;
      res.json({ id, project_id, name, file_url, uploaded_at, index: index || 'A', version: versionVal, parent_id: parent_id || null, category: category || null });
    } catch (e: any) { console.error(e); res.status(e.status || 500).json({ error: e.message || "Failed to create plan" }); }
  });

  // Ordre manuel des plans d'une affaire (glisser-déposer). Déclaré avant /:id pour ne pas être pris pour un id.
  // Le corps donne la liste complète des plans dans l'ordre voulu ; seuls ceux du cabinet ET de l'affaire sont rangés.
  app.put("/api/plans/order", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { project_id, ids } = req.body || {};
      if (typeof project_id !== 'string' || !project_id) return res.status(400).json({ error: "Affaire manquante." });
      if (!Array.isArray(ids) || ids.length === 0 || ids.length > 500 || ids.some((i: unknown) => typeof i !== 'string')) {
        return res.status(400).json({ error: "Liste de plans invalide." });
      }
      if (new Set(ids).size !== ids.length) return res.status(400).json({ error: "Liste de plans en double." });
      const { data: existants, error: errLecture } = await supabaseAdmin.from('plans').select('id').eq('tenant_id', tenantId).eq('project_id', project_id);
      if (errLecture) throw errLecture;
      const connus = new Set((existants || []).map((p: any) => p.id));
      if (ids.some((i: string) => !connus.has(i))) return res.status(400).json({ error: "Plan introuvable pour cette affaire." });
      for (let rang = 0; rang < ids.length; rang++) {
        const { error } = await supabaseAdmin.from('plans').update({ sort_order: rang }).eq('id', ids[rang]).eq('tenant_id', tenantId).eq('project_id', project_id);
        if (error) {
          if (['42703', 'PGRST204'].includes(error.code)) return res.status(503).json({ error: "L'ordre des plans demande une mise à jour de la base.", code: 'PLAN_ORDER_UNAVAILABLE' });
          throw error;
        }
      }
      res.json({ success: true });
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Failed to reorder plans" }); }
  });

  // Renommer un plan : seul le nom change, jamais le fichier ni son emplacement de stockage.
  app.put("/api/plans/:id", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const name = typeof req.body?.name === 'string'
        ? req.body.name.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim()
        : '';
      if (!name) return res.status(400).json({ error: "Le nom du plan est obligatoire." });
      if (name.length > 200) return res.status(400).json({ error: "Le nom du plan est trop long (200 caractères au plus)." });
      const { data: plan } = await supabaseAdmin.from('plans').select('id').eq('id', req.params.id).eq('tenant_id', tenantId).maybeSingle();
      if (!plan) return res.status(404).json({ error: "Plan introuvable." });
      const { error } = await supabaseAdmin.from('plans').update({ name }).eq('id', req.params.id).eq('tenant_id', tenantId);
      if (error) throw error;
      res.json({ id: req.params.id, name });
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Failed to rename plan" }); }
  });

  app.delete("/api/plans/:id", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data: plan } = await supabaseAdmin.from('plans').select('id, file_url, parent_id').eq('id', req.params.id).eq('tenant_id', tenantId).maybeSingle();
      const { error } = await supabaseAdmin.from('plans').delete().eq('id', req.params.id).eq('tenant_id', tenantId);
      if (error) throw error;
      // Le plan est déjà supprimé : un échec ici se journalise, la page publique sait rapprocher les indices orphelins.
      if (plan) await recoudreSuite(supabaseAdmin, tenantId, plan as any).catch((e: any) => console.error('[DELETE /api/plans/:id] suite des indices', e));
      // Reconnaît les deux formes de référence : un plan déposé sur l'espace du
      // cabinet doit y être supprimé aussi, sans quoi il y resterait orphelin.
      if (isOwnStorageRef((plan as any)?.file_url, 'plans')) {
        removeBusinessFile(tenantId, 'plans', (plan as any).file_url).catch(() => {});
      }
      res.json({ success: true });
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Failed to delete plan" }); }
  });
}
