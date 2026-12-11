// Phase 7 pilot extraction — see projectTemplates.ts for context. Moved
// verbatim out of server.ts's "─── ACT Data (Analyse Comparative des
// Offres) ───" section.
import type { Express } from 'express';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { assertTenantEntity } from '../assertTenantEntity';
import { ACT_PERIME_CODE, ACT_VIDAGE_CODE, ecritureActPerimee, jugerEcritureAct } from '../actConsultationGuard';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
}

export function registerActDataRoutes(app: Express, { supabaseAdmin, getTenantId }: RouteDeps) {
  app.get('/api/projects/:projectId/act', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'act_data').select('*').eq('project_id', req.params.projectId).single();
      if (error && error.code !== 'PGRST116') throw error;
      res.json(data || null);
    } catch (e: any) {
      console.error('[GET /api/projects/:projectId/act]', e);
      res.status(500).json({ error: 'Failed to fetch ACT data' });
    }
  });

  app.put('/api/projects/:projectId/act', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { companies, lots, scoring_criteria, weights, consultation, act_phase } = req.body;
      // La consultation enregistrée n'est relue que si la requête en apporte une : c'est la seule écriture
      // que le garde-fou doit juger (voir server/actConsultationGuard.ts).
      const colonnes = consultation === undefined || consultation === null ? 'id' : 'id, consultation, updated_at';
      const { data: existing } = await tenantScopedFrom(supabaseAdmin, tenantId, 'act_data').select(colonnes).eq('project_id', req.params.projectId).single();
      if (existing && ecritureActPerimee(existing.updated_at, req.body)) {
        console.warn(`[PUT /api/projects/:projectId/act] écriture refusée, la consultation de ${req.params.projectId} a changé depuis sa lecture`);
        return res.status(409).json({
          error: "Enregistrement refusé : la consultation a été modifiée ailleurs (autre onglet, agent ou approbation) depuis sa lecture. Rechargez-la avant de modifier.",
          code: ACT_PERIME_CODE,
          updated_at: existing.updated_at,
        });
      }
      if (existing) {
        const verdict = jugerEcritureAct(existing.consultation, req.body);
        if (verdict.refuse) {
          // Tracé : c'est le signal d'un client qui a perdu son état (lecture échouée, onglet périmé).
          console.warn(`[PUT /api/projects/:projectId/act] écriture refusée, la consultation de ${req.params.projectId} perdrait ses ${verdict.entreprises_enregistrees} entreprise(s)`);
          return res.status(409).json({
            error: `Enregistrement refusé : la consultation contient ${verdict.entreprises_enregistrees} entreprise(s) et cette écriture les effacerait toutes. Rechargez la page ; si le retrait est voulu, confirmez-le explicitement.`,
            code: ACT_VIDAGE_CODE,
            entreprises_enregistrees: verdict.entreprises_enregistrees,
          });
        }
      }
      const payload = { companies, lots, scoring_criteria, weights, consultation, act_phase, updated_at: new Date().toISOString() };
      if (existing) {
        const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'act_data').update(payload).eq('id', existing.id).select().single();
        if (error) throw error;
        res.json(data);
      } else {
        // Création : l'affaire de l'URL doit être de ce cabinet (même réponse qu'elle soit étrangère ou inexistante).
        if (!(await assertTenantEntity(supabaseAdmin, 'projects', req.params.projectId, tenantId))) return res.status(404).json({ error: 'Affaire introuvable pour ce cabinet.' });
        const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'act_data')
          .insert({ id: crypto.randomUUID(), project_id: req.params.projectId, ...payload })
          .select().single();
        if (error) throw error;
        res.status(201).json(data);
      }
    } catch (e: any) {
      console.error('[PUT /api/projects/:projectId/act]', e);
      res.status(500).json({ error: 'Failed to save ACT data: ' + e.message });
    }
  });
}
