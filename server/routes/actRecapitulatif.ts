// Récapitulatif dynamique du RAO : lecture seule, calculé à chaque appel par la source unique
// `src/lib/actRecapitulatif.ts` (la même que l'écran et les exports). Rien n'est enregistré.
//
// Motifs distincts (règle « lecture » de CLAUDE.md) : affaire étrangère ou inconnue = 404, erreur de lecture = 500 (jamais
// un récapitulatif vide présenté comme réel), consultation absente = 200 avec `consultation: false` (première ouverture).
import type { Express } from 'express';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { assertTenantEntity } from '../assertTenantEntity';
import { construireRecapitulatif } from '../../src/lib/actRecapitulatif';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
}

export function registerActRecapitulatifRoutes(app: Express, { supabaseAdmin, getTenantId }: RouteDeps) {
  app.get('/api/projects/:projectId/act-recapitulatif', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await assertTenantEntity(supabaseAdmin, 'projects', req.params.projectId, tenantId))) {
        return res.status(404).json({ error: 'Affaire introuvable pour ce cabinet.' });
      }
      const { data: act, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'act_data')
        .select('consultation').eq('project_id', req.params.projectId).maybeSingle();
      if (error) throw error;
      const consultation = (act as any)?.consultation;
      if (!consultation) return res.json({ consultation: false, recapitulatif: null });
      const { data: lots, error: errLots } = await tenantScopedFrom(supabaseAdmin, tenantId, 'project_lots')
        .select('id, lot_number, lot_title').eq('project_id', req.params.projectId);
      if (errLots) throw errLots;
      const tries = [...(lots ?? [])].sort((a: any, b: any) =>
        String(a.lot_number ?? '').localeCompare(String(b.lot_number ?? ''), 'fr', { numeric: true }));
      const recapitulatif = construireRecapitulatif({
        lots: tries,
        entreprises: consultation.entreprises ?? [],
        offres: consultation.offres ?? [],
        attributions: consultation.attributions ?? [],
        negociations: consultation.negociations,
        synthese: consultation.synthese,
        parametres: consultation.parametres,
        analyses_lots: consultation.analyses_lots,
        comparatif: consultation.comparatif,
      });
      res.json({ consultation: true, recapitulatif });
    } catch (e: any) {
      console.error('[GET /api/projects/:projectId/act-recapitulatif]', e);
      res.status(500).json({ error: 'Lecture du récapitulatif impossible.' });
    }
  });
}
