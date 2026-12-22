// Journal des décisions de l'architecte qui engagent le RAO (table `act_journal`, en ajout seul :
// supabase/migrate_act_titulaires_journal.sql).
//
// Deux décisions seulement, aujourd'hui : lever un signalement d'irrégularité d'une offre (non titulaire, hors secteur,
// pièce hors délai...) et trancher sur une pièce déposée hors délai. Dans les deux cas :
//  - un motif écrit est exigé (`motifValide`, même règle que l'écran et que la contrainte SQL) ;
//  - l'AUTEUR et la DATE sont posés par le serveur (jamais lus dans la requête) : l'écran les reprend dans la
//    consultation (`Irregularite.levee`, `PieceOffre.decision_tardive`) pour que le RAO les cite ;
//  - l'écran n'applique la décision à la consultation qu'une fois l'entrée journalisée : un échec ici bloque la décision.
import type { Express } from 'express';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { assertTenantEntity } from '../assertTenantEntity';
import { TYPES_JOURNAL, motifValide, type TypeJournal } from '../../src/lib/actRegularite';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  getUserName: (tenantId: string, userId: string, email?: string) => Promise<string>;
}

const texte = (v: unknown, max = 200): string | null => {
  const s = String(v ?? '').trim().slice(0, max);
  return s || null;
};

/** Valeur jsonb bornée : un objet ou un tableau de moins de 20 000 caractères, sinon rien. */
function jsonBorne(v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'object') return null;
  try { return JSON.stringify(v).length <= 20000 ? v : null; } catch { return null; }
}

export function registerActJournalRoutes(app: Express, { supabaseAdmin, getTenantId, getUserName }: RouteDeps) {
  app.get('/api/projects/:projectId/act-journal', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await assertTenantEntity(supabaseAdmin, 'projects', req.params.projectId, tenantId))) {
        return res.status(404).json({ error: 'Affaire introuvable pour ce cabinet.' });
      }
      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'act_journal')
        .select('id, type, lot_id, entreprise_id, offre_id, objet, motif, auteur_nom, avant, apres, created_at')
        .eq('project_id', req.params.projectId)
        .order('created_at', { ascending: false })
        .limit(500);
      if (error) throw error;
      res.json(data ?? []);
    } catch (e: any) {
      console.error('[GET /api/projects/:projectId/act-journal]', e);
      res.status(500).json({ error: 'Lecture du journal impossible.' });
    }
  });

  app.post('/api/projects/:projectId/act-journal', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await assertTenantEntity(supabaseAdmin, 'projects', req.params.projectId, tenantId))) {
        return res.status(404).json({ error: 'Affaire introuvable pour ce cabinet.' });
      }
      const body = req.body ?? {};
      if (!TYPES_JOURNAL.includes(body.type as TypeJournal)) {
        return res.status(400).json({ error: 'Type de décision inconnu.', code: 'TYPE_INCONNU' });
      }
      if (!motifValide(body.motif)) {
        return res.status(400).json({ error: 'Un motif écrit d\'au moins 10 caractères est exigé.', code: 'MOTIF_REQUIS' });
      }
      const auteurNom = (await getUserName(tenantId, req.user.id, req.user.email)) || 'Utilisateur';
      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'act_journal')
        .insert({
          project_id: req.params.projectId,
          type: body.type,
          lot_id: texte(body.lot_id, 100),
          entreprise_id: texte(body.entreprise_id, 100),
          offre_id: texte(body.offre_id, 100),
          objet: texte(body.objet, 200),
          motif: String(body.motif).trim().slice(0, 2000),
          auteur_id: req.user.id,
          auteur_nom: auteurNom,
          avant: jsonBorne(body.avant),
          apres: jsonBorne(body.apres),
        })
        .select('id, type, lot_id, entreprise_id, offre_id, objet, motif, auteur_nom, created_at')
        .single();
      if (error) throw error;
      res.status(201).json(data);
    } catch (e: any) {
      console.error('[POST /api/projects/:projectId/act-journal]', e);
      res.status(500).json({ error: 'Enregistrement de la décision impossible : elle n\'a pas été appliquée.' });
    }
  });
}
