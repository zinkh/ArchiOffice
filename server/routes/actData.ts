// Phase 7 pilot extraction — see projectTemplates.ts for context. Moved
// verbatim out of server.ts's "─── ACT Data (Analyse Comparative des
// Offres) ───" section.
import type { Express } from 'express';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { refuseEmptyReplace, wouldEmptyBlock } from '../blockReplaceGuard';
import { copieAvantRemplacement } from '../blockSnapshots';
import { assertTenantEntity } from '../assertTenantEntity';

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

  // Remplace la consultation du projet. Trois garde-fous (incident SELIA du 11/12/2026) :
  //  1. la lecture de l'existant doit réussir : une erreur n'est PAS « pas de ligne » (sinon un échec de lecture
  //     ferait insérer ou écraser à l'aveugle) ;
  //  2. un contenu non vide n'est jamais remplacé par un contenu vide sans `?confirmEmpty=1` (409 EMPTY_REPLACE_REFUSED) ;
  //  3. `base_updated_at` (la date lue avec la consultation) rend l'écriture conditionnelle : si la ligne a changé
  //     entre-temps, 409 DOC_STALE et rien n'est écrit. Sans lui (anciens appelants), l'écriture reste celle d'avant.
  app.put('/api/projects/:projectId/act', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { companies, lots, scoring_criteria, weights, consultation, act_phase, base_updated_at } = req.body ?? {};
      const { data: existing, error: readError } = await tenantScopedFrom(supabaseAdmin, tenantId, 'act_data')
        .select('id, consultation, companies, lots, updated_at').eq('project_id', req.params.projectId).maybeSingle();
      if (readError) throw readError;
      if (existing) {
        const incoming: Record<string, unknown> = { consultation, companies, lots };
        const champs = Object.entries(incoming).filter(([, valeur]) => valeur !== undefined); // absent : conservé tel quel
        for (const [champ, valeur] of champs) {
          if (refuseEmptyReplace(req, res, (existing as any)[champ], valeur, `la consultation (${champ})`)) return;
        }
        // Copie de sécurité avant un remplacement qui réduit fortement la consultation ou la vide sur confirmation.
        const arret = await copieAvantRemplacement({
          req, res, supabaseAdmin, tenantId, projectId: req.params.projectId, block: 'act_data', label: 'la consultation',
          existant: Object.fromEntries(champs.map(([champ]) => [champ, (existing as any)[champ]])),
          entrant: Object.fromEntries(champs),
          ligneExistante: existing,
        }, champs.some(([champ, valeur]) => wouldEmptyBlock((existing as any)[champ], valeur)));
        if (arret) return;
      }
      const payload = { companies, lots, scoring_criteria, weights, consultation, act_phase, updated_at: new Date().toISOString() };
      if (existing) {
        let update = tenantScopedFrom(supabaseAdmin, tenantId, 'act_data').update(payload).eq('id', (existing as any).id);
        if (typeof base_updated_at === 'string' && base_updated_at) update = update.eq('updated_at', base_updated_at);
        const { data: written, error } = await update.select();
        if (error) throw error;
        if (!written?.length) {
          return res.status(409).json({
            error: 'La consultation a été modifiée ailleurs depuis sa lecture : rien n\'a été enregistré. Rechargez-la.',
            code: 'DOC_STALE',
          });
        }
        res.json(written[0]);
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
