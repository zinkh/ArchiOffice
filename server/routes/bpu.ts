import { withProjectLotTitles } from '../proLotTitles';
// ── BPU / DQE ────────────────────────────────────────────────────────────────
// Même forme que server/routes/actData.ts : un document JSONB par projet,
// lu et écrit en bloc, via tenantScopedFrom pour que le filtre tenant ne
// puisse pas être oublié.
//
// Le document et les offres reçues sont deux colonnes distinctes servies par
// deux jeux d'endpoints, et ce n'est pas cosmétique : l'éditeur sauvegarde le
// document entier toutes les deux secondes, donc une offre logée dans le même
// blob serait effacée par la première sauvegarde suivant son import.
import type { Express } from 'express';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { remonterPrixOffre } from '../articlePrices';
import { revisionDuBloc } from '../blockReplaceGuard';
import { protegerRemplacement } from '../blockSnapshots';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  getUserName: (tenantId: string, userId: string, email?: string) => Promise<string>;
  logActivity: (tenantId: string, userId: string, userName: string, action: string, target: string, targetId: string, targetType: string, category: string) => void;
}

/** Lit la ligne bpu_data du projet, ou null si le BPU n'existe pas encore. */
async function loadRow(supabaseAdmin: any, tenantId: string, projectId: string) {
  const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'bpu_data')
    .select('*').eq('project_id', projectId).single();
  if (error && error.code !== 'PGRST116') throw error;
  return data ?? null;
}

export function registerBpuRoutes(app: Express, { supabaseAdmin, getTenantId, getUserName, logActivity }: RouteDeps) {

  app.get('/api/projects/:projectId/bpu', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const row = await loadRow(supabaseAdmin, tenantId, req.params.projectId);
      // `_rev` : l'empreinte du document STOCKÉ (avant les titres de lots ajoutés à la lecture), à renvoyer avec
      // la sauvegarde (`?baseRev=`) pour qu'un autre écrivain ne soit pas écrasé en silence.
      res.json(row ? { ...row, document: await withProjectLotTitles(supabaseAdmin, tenantId, req.params.projectId, row.document), _rev: revisionDuBloc(row.document) } : null);
    } catch (e: any) {
      console.error('[GET /api/projects/:projectId/bpu]', e);
      res.status(500).json({ error: 'Failed to fetch BPU' });
    }
  });

  // N'écrit QUE `document`. Les offres passent par leurs propres routes.
  app.put('/api/projects/:projectId/bpu', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { projectId } = req.params;
      // Déstructuration explicite : tenantScopedFrom.update protège du
      // re-parentage mais persisterait volontiers toute clé inattendue.
      const { document } = req.body;
      if (!document || typeof document !== 'object') {
        return res.status(400).json({ error: 'Champ `document` manquant ou invalide' });
      }
      const existing = await loadRow(supabaseAdmin, tenantId, projectId);
      const payload = { document, updated_at: new Date().toISOString() };

      if (existing) {
        // Concurrence optimiste : `baseRev` est l'empreinte du document lu par l'éditeur. Si le document stocké a
        // changé depuis (agent IA, autre onglet, autre personne), 409 et rien n'est écrit. Sans `baseRev` (autres
        // appelants), l'écriture reste celle d'avant.
        const baseRev = typeof req.query?.baseRev === 'string' ? req.query.baseRev : undefined;
        if (baseRev !== undefined && baseRev !== revisionDuBloc((existing as any).document)) {
          return res.status(409).json({ error: 'Le bordereau a été modifié ailleurs depuis sa lecture : rien n\'a été enregistré.', code: 'DOC_STALE' });
        }
        // Un bordereau qui porte des lots n'est jamais remplacé par un bordereau vide sans confirmation explicite
        // (409), et une réduction forte ou un vidage confirmé est d'abord mis de côté (`block_snapshots`).
        if (await protegerRemplacement({
          req, res, supabaseAdmin, tenantId, projectId, block: 'bpu_data', label: 'le bordereau',
          existant: (existing as any).document?.lots, entrant: (document as any).lots, ligneExistante: existing,
        })) return;
        let update = tenantScopedFrom(supabaseAdmin, tenantId, 'bpu_data').update(payload).eq('id', existing.id);
        // Les offres reçues écrivent la même ligne par d'autres routes : on ne remplace que la ligne lue.
        if (baseRev !== undefined && (existing as any).updated_at) update = update.eq('updated_at', (existing as any).updated_at);
        const { data: written, error } = await update.select();
        if (error) throw error;
        if (!written?.length) {
          return res.status(409).json({ error: 'Le bordereau a été modifié ailleurs pendant l\'enregistrement : rien n\'a été écrit. Réessayez.', code: 'DOC_STALE' });
        }
        return res.json({ ...written[0], _rev: revisionDuBloc(written[0].document) });
      }

      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'bpu_data')
        .insert({ id: crypto.randomUUID(), project_id: projectId, offres: [], ...payload })
        .select().single();
      if (error) throw error;

      const { data: project } = await supabaseAdmin.from('projects')
        .select('name').eq('id', projectId).eq('tenant_id', tenantId).maybeSingle();
      const projectName = (project as any)?.name || '';
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, `Création du BPU du projet "${projectName}"`, projectName, data.id, 'bpu', 'BPU/DQE');

      res.status(201).json({ ...data, _rev: revisionDuBloc(data.document) });
    } catch (e: any) {
      console.error('[PUT /api/projects/:projectId/bpu]', e);
      res.status(500).json({ error: 'Failed to save BPU: ' + e.message });
    }
  });

  // ── Offres reçues des entreprises ──────────────────────────────────────────

  app.get('/api/projects/:projectId/bpu/offres', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const row = await loadRow(supabaseAdmin, tenantId, req.params.projectId);
      res.json(row?.offres ?? []);
    } catch (e: any) {
      console.error('[GET /api/projects/:projectId/bpu/offres]', e);
      res.status(500).json({ error: 'Failed to fetch offres' });
    }
  });

  app.post('/api/projects/:projectId/bpu/offres', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { projectId } = req.params;
      const { offre } = req.body;
      if (!offre || typeof offre !== 'object') {
        return res.status(400).json({ error: 'Champ `offre` manquant ou invalide' });
      }
      const row = await loadRow(supabaseAdmin, tenantId, projectId);
      if (!row) return res.status(404).json({ error: "Ce projet n'a pas de BPU" });

      const saved = { ...offre, id: offre.id || crypto.randomUUID(), importedAt: new Date().toISOString() };
      const offres = [...(row.offres ?? []), saved];

      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'bpu_data')
        .update({ offres, updated_at: new Date().toISOString() }).eq('id', row.id);
      if (error) throw error;

      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, `Import de l'offre de "${saved.entrepriseNom}" sur le BPU`, saved.entrepriseNom || '', saved.id, 'bpu_offre', 'BPU/DQE');

      // Remontée vers la bibliothèque d'ouvrages, en meilleur effort : l'offre
      // est déjà enregistrée, un échec ici ne doit pas la faire perdre. Le
      // rejeu est possible à tout moment via l'endpoint dédié plus bas.
      let prixRemontes = 0;
      try {
        prixRemontes = await remonterPrixOffre(supabaseAdmin, tenantId, {
          projectId, sourceKind: 'bpu', document: row.document, offre: saved, userId: req.user.id,
        });
      } catch (e: any) {
        console.error('[POST bpu/offres] remontée des prix', e);
      }

      res.status(201).json({ ...saved, prixRemontes });
    } catch (e: any) {
      console.error('[POST /api/projects/:projectId/bpu/offres]', e);
      res.status(500).json({ error: "Failed to add offre: " + e.message });
    }
  });

  app.put('/api/projects/:projectId/bpu/offres/:offreId', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const row = await loadRow(supabaseAdmin, tenantId, req.params.projectId);
      if (!row) return res.status(404).json({ error: "Ce projet n'a pas de BPU" });

      const current = (row.offres ?? []) as any[];
      const idx = current.findIndex(o => o.id === req.params.offreId);
      if (idx < 0) return res.status(404).json({ error: 'Offre introuvable' });

      // L'identifiant reste celui de l'URL : le corps ne peut pas le déplacer.
      const updated = { ...current[idx], ...req.body, id: current[idx].id };
      const offres = current.map((o, i) => (i === idx ? updated : o));

      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'bpu_data')
        .update({ offres, updated_at: new Date().toISOString() }).eq('id', row.id);
      if (error) throw error;

      // Une correction de prix ou un changement de statut change ce que
      // l'offre dit : on rejoue la remontée, dont l'upsert sur `source_ref`
      // rectifie les observations déjà écrites au lieu de les doubler.
      let prixRemontes = 0;
      try {
        prixRemontes = await remonterPrixOffre(supabaseAdmin, tenantId, {
          projectId: req.params.projectId, sourceKind: 'bpu', document: row.document,
          offre: updated, userId: req.user.id,
        });
      } catch (e: any) {
        console.error('[PUT bpu/offres] remontée des prix', e);
      }

      res.json({ ...updated, prixRemontes });
    } catch (e: any) {
      console.error('[PUT /api/projects/:projectId/bpu/offres/:offreId]', e);
      res.status(500).json({ error: 'Failed to update offre: ' + e.message });
    }
  });

  // Rejeu manuel, pour les offres importées avant que la remontée existe et
  // pour rattraper un échec silencieux des deux appels en meilleur effort.
  app.post('/api/projects/:projectId/bpu/offres/:offreId/vers-bibliotheque', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const row = await loadRow(supabaseAdmin, tenantId, req.params.projectId);
      if (!row) return res.status(404).json({ error: "Ce projet n'a pas de BPU" });

      const offre = ((row.offres ?? []) as any[]).find(o => o.id === req.params.offreId);
      if (!offre) return res.status(404).json({ error: 'Offre introuvable' });

      const prixRemontes = await remonterPrixOffre(supabaseAdmin, tenantId, {
        projectId: req.params.projectId, sourceKind: 'bpu', document: row.document,
        offre, userId: req.user.id,
      });
      res.json({ prixRemontes });
    } catch (e: any) {
      console.error('[POST bpu/offres/:offreId/vers-bibliotheque]', e);
      res.status(500).json({ error: 'Failed to push prices to library: ' + e.message });
    }
  });

  app.delete('/api/projects/:projectId/bpu/offres/:offreId', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const row = await loadRow(supabaseAdmin, tenantId, req.params.projectId);
      if (!row) return res.status(404).json({ error: "Ce projet n'a pas de BPU" });

      const current = (row.offres ?? []) as any[];
      const offres = current.filter(o => o.id !== req.params.offreId);
      if (offres.length === current.length) return res.status(404).json({ error: 'Offre introuvable' });

      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'bpu_data')
        .update({ offres, updated_at: new Date().toISOString() }).eq('id', row.id);
      if (error) throw error;
      res.json({ success: true });
    } catch (e: any) {
      console.error('[DELETE /api/projects/:projectId/bpu/offres/:offreId]', e);
      res.status(500).json({ error: 'Failed to delete offre' });
    }
  });
}
