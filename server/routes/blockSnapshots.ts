// Instantanés des blocs remplacés en bloc (ACT, DPGF, BPU/DQE, planning de chantier) : lecture et mise de côté.
// Les instantanés AVANT remplacement sont pris par les routes d'écriture elles-mêmes (server/blockSnapshots.ts) ;
// ces routes servent à les retrouver (liste, contenu) et à mettre de côté la version qui perd un conflit
// d'enregistrement. Aucune restauration automatique : remettre un instantané en place est une décision de la personne.
import type { Express } from 'express';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { SNAPSHOT_BLOCKS, isMissingSnapshotTable, takeSnapshot, type SnapshotBlock } from '../blockSnapshots';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
}

const isBlock = (v: unknown): v is SnapshotBlock => typeof v === 'string' && (SNAPSHOT_BLOCKS as readonly string[]).includes(v);
const UNAVAILABLE = { error: 'Les instantanés demandent une mise à jour de la base.', code: 'SNAPSHOTS_UNAVAILABLE' };

export function registerBlockSnapshotRoutes(app: Express, { supabaseAdmin, getTenantId }: RouteDeps) {
  const projetDuCabinet = async (tenantId: string, projectId: string) => {
    const { data } = await tenantScopedFrom(supabaseAdmin, tenantId, 'projects').select('id').eq('id', projectId).maybeSingle();
    return !!data;
  };

  app.get('/api/projects/:projectId/snapshots', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { projectId } = req.params;
      if (!(await projetDuCabinet(tenantId, projectId))) return res.status(404).json({ error: 'Opération introuvable.' });
      let q = tenantScopedFrom(supabaseAdmin, tenantId, 'block_snapshots')
        .select('id, block, reason, items, created_by, created_at').eq('project_id', projectId);
      if (req.query?.block !== undefined) {
        if (!isBlock(req.query.block)) return res.status(400).json({ error: 'Bloc inconnu.' });
        q = q.eq('block', req.query.block);
      }
      const { data, error } = await q.order('created_at', { ascending: false });
      if (error) return isMissingSnapshotTable(error) ? res.json({ available: false, snapshots: [] }) : res.status(500).json({ error: 'Lecture impossible.' });
      res.json({ available: true, snapshots: data ?? [] });
    } catch (e) {
      console.error('[GET /api/projects/:projectId/snapshots]', e);
      res.status(500).json({ error: 'Lecture impossible.' });
    }
  });

  app.get('/api/projects/:projectId/snapshots/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'block_snapshots')
        .select('*').eq('id', req.params.id).eq('project_id', req.params.projectId).maybeSingle();
      if (error) return isMissingSnapshotTable(error) ? res.status(503).json(UNAVAILABLE) : res.status(500).json({ error: 'Lecture impossible.' });
      if (!data) return res.status(404).json({ error: 'Instantané introuvable.' });
      res.json(data);
    } catch (e) {
      console.error('[GET /api/projects/:projectId/snapshots/:id]', e);
      res.status(500).json({ error: 'Lecture impossible.' });
    }
  });

  // Met de côté la version qui perd un conflit d'enregistrement : la version de la personne (`content` fourni) ou la
  // version stockée (`content` absent : le serveur la lit lui-même, le client n'envoie rien de plus que le bloc).
  app.post('/api/projects/:projectId/snapshots', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { projectId } = req.params;
      const { block, reason, content } = req.body ?? {};
      if (!isBlock(block)) return res.status(400).json({ error: 'Bloc inconnu.' });
      if (reason !== 'conflit_version_locale' && reason !== 'conflit_version_stockee') return res.status(400).json({ error: 'Motif inconnu.' });
      if (!(await projetDuCabinet(tenantId, projectId))) return res.status(404).json({ error: 'Opération introuvable.' });
      let aGarder: unknown = content;
      if (reason === 'conflit_version_stockee') {
        const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, block).select('*').eq('project_id', projectId).maybeSingle();
        if (error) return res.status(500).json({ error: 'Lecture impossible : rien n’a été mis de côté.' });
        aGarder = data;
      }
      if (aGarder === undefined || aGarder === null || typeof aGarder !== 'object') return res.status(400).json({ error: 'Rien à mettre de côté.' });
      const r = await takeSnapshot(supabaseAdmin, { tenantId, projectId, block, reason, content: aGarder, userId: req.user.id });
      if (!r.ok) return res.status(500).json({ error: 'La mise de côté a échoué.' });
      if (!r.taken) return res.status(503).json(UNAVAILABLE);
      res.status(201).json({ ok: true });
    } catch (e) {
      console.error('[POST /api/projects/:projectId/snapshots]', e);
      res.status(500).json({ error: 'La mise de côté a échoué.' });
    }
  });
}
