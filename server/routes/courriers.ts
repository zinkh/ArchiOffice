// Registre du courrier postal du cabinet : entrant, sortant, recommandés avec AR.
//
// Tous les rôles voient le registre, comme le journal des appels. Le numéro (sens, année, ordre)
// est attribué ici, jamais accepté du client, et ne change plus ensuite. Les scans passent par
// /api/documents (resource_type = 'courriers'). Rappels d'AR : server/courrierReminders.ts.
import type { Express } from 'express';
import crypto from 'node:crypto';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { firstForeignRelation } from '../assertTenantEntity';
import { findMembership } from '../tenantMemberships';
import { notifyUsers } from '../push';
import { validateBody } from '../../src/lib/validateRequest';
import { createCourrierSchema, updateCourrierSchema } from '../../src/schemas/courrier.schema';
import { referenceCourrier } from '../../src/lib/courriers';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  getUserName: (tenantId: string, userId: string, email?: string) => Promise<string>;
  logActivity: (tenantId: string, userId: string, userName: string, action: string, target: string, targetId: string, targetType: string, category: string) => void;
}

// Liste blanche : ni sens, ni numéro, ni tenant_id ne se modifient.
const CHAMPS = [
  'date_courrier', 'objet', 'notes', 'correspondant_nom', 'correspondant_societe', 'contact_id', 'project_id',
  'responsable_id', 'statut', 'reponse_avant', 'mode_envoi', 'numero_suivi', 'affranchissement',
  'date_depot', 'date_presentation', 'issue', 'date_issue', 'date_ar',
] as const;

const CATEGORY = 'Tâches';
const PAGE = 1000;
const MAX_LIGNES = 10_000;
const ESSAIS_NUMERO = 8;
const INTROUVABLE = 'Courrier introuvable';

function isMissingTable(error: any): boolean {
  return error?.code === '42P01' || error?.code === 'PGRST205';
}

function echec(res: any, error: any, message: string) {
  console.error(error);
  if (isMissingTable(error)) {
    return res.status(503).json({ error: "Le registre du courrier n'est pas encore disponible sur cette instance (migration courriers à appliquer)." });
  }
  return res.status(500).json({ error: message });
}

function champsSaisis(body: any): Record<string, any> {
  const out: Record<string, any> = {};
  for (const champ of CHAMPS) if (body[champ] !== undefined) out[champ] = body[champ] === '' ? null : body[champ];
  return out;
}

export function registerCourrierRoutes(app: Express, { supabaseAdmin, getTenantId, getUserName, logActivity }: RouteDeps) {
  const table = (tenantId: string) => tenantScopedFrom(supabaseAdmin, tenantId, 'courriers');

  async function referenceRefusee(tenantId: string, c: Record<string, any>): Promise<string | null> {
    const refus = await firstForeignRelation(supabaseAdmin, tenantId, [
      { table: 'projects', id: c.project_id, label: 'Projet' },
      { table: 'contacts', id: c.contact_id, label: 'Contact' },
    ]);
    if (refus) return refus;
    if (c.responsable_id && !(await findMembership(supabaseAdmin, c.responsable_id, tenantId))) return 'Responsable introuvable pour ce cabinet.';
    return null;
  }

  async function lire(tenantId: string, id: string) {
    const { data, error } = await table(tenantId).select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    return data as any;
  }

  async function prevenirResponsable(tenantId: string, acteurId: string, acteur: string, c: any) {
    if (!c.responsable_id || c.responsable_id === acteurId) return;
    await notifyUsers(supabaseAdmin, tenantId, [c.responsable_id], {
      title: `${acteur} vous a confié un courrier`,
      body: `${referenceCourrier(c)} : ${c.objet}`.slice(0, 200),
      url: `/courrier/${encodeURIComponent(c.id)}`,
      category: CATEGORY,
      tag: `courrier:${c.id}`,
    });
  }

  app.get('/api/courriers', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const lignes: any[] = [];
      // PostgREST plafonne une réponse à 1 000 lignes : un registre se lit en entier, page par page.
      for (let debut = 0; debut < MAX_LIGNES; debut += PAGE) {
        const query = table(tenantId).select('*');
        if (typeof req.query.project_id === 'string' && req.query.project_id) query.eq('project_id', req.query.project_id);
        const { data, error } = await query.order('date_courrier', { ascending: false }).order('id', { ascending: true }).range(debut, debut + PAGE - 1);
        if (error) throw error;
        lignes.push(...(data || []));
        if ((data || []).length < PAGE) break;
      }
      res.json(lignes);
    } catch (e: any) { echec(res, e, 'Impossible de charger le courrier.'); }
  });

  app.get('/api/courriers/:id', async (req: any, res: any) => {
    try {
      const courrier = await lire(await getTenantId(req.user.id), req.params.id);
      if (!courrier) return res.status(404).json({ error: INTROUVABLE });
      res.json(courrier);
    } catch (e: any) { echec(res, e, 'Impossible de charger ce courrier.'); }
  });

  app.post('/api/courriers', validateBody(createCourrierSchema), async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const saisie = champsSaisis(req.body);
      const refus = await referenceRefusee(tenantId, saisie);
      if (refus) return res.status(400).json({ error: refus });

      const { sens } = req.body;
      const annee = Number(saisie.date_courrier.slice(0, 4));
      const id = crypto.randomUUID();
      let courrier: any = null;
      // L'index unique réserve le numéro : deux saisies simultanées ne peuvent pas recevoir le même.
      for (let essai = 0; essai < ESSAIS_NUMERO && !courrier; essai += 1) {
        const { data: dernier, error: errLecture } = await table(tenantId).select('numero')
          .eq('sens', sens).eq('annee', annee).order('numero', { ascending: false }).limit(1);
        if (errLecture) throw errLecture;
        const numero = Number(dernier?.[0]?.numero ?? 0) + 1;
        const { data, error } = await table(tenantId)
          .insert({ statut: 'a_traiter', mode_envoi: 'simple', ...saisie, id, sens, annee, numero, created_by: req.user.id })
          .select().single();
        if (error && error.code !== '23505') throw error;
        if (!error) courrier = data;
      }
      if (!courrier) return res.status(409).json({ error: 'Numéro de courrier indisponible, réessayez.' });

      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, `Enregistrement du courrier "${courrier.objet}"`, courrier.objet, id, 'courrier', CATEGORY);
      await prevenirResponsable(tenantId, req.user.id, userName, courrier);
      res.status(201).json(courrier);
    } catch (e: any) { echec(res, e, "Impossible d'enregistrer le courrier."); }
  });

  app.put('/api/courriers/:id', validateBody(updateCourrierSchema), async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const patch = champsSaisis(req.body);
      if (Object.keys(patch).length === 0) return res.status(400).json({ error: 'Aucun champ à mettre à jour' });
      const refus = await referenceRefusee(tenantId, patch);
      if (refus) return res.status(400).json({ error: refus });

      const avant = await lire(tenantId, id);
      if (!avant) return res.status(404).json({ error: INTROUVABLE });
      // Une nouvelle date de dépôt relance le délai de l'accusé de réception.
      if (patch.date_depot !== undefined && patch.date_depot !== avant.date_depot) patch.rappel_ar_at = null;
      patch.updated_at = new Date().toISOString();

      const query = table(tenantId).update(patch).eq('id', id);
      if (req.body.base_updated_at) query.eq('updated_at', req.body.base_updated_at);
      const { data, error } = await query.select().maybeSingle();
      if (error) throw error;
      if (!data) {
        return res.status(409).json({ error: 'Ce courrier a été modifié entre-temps. Rechargez-le avant d\'enregistrer.', code: 'DOC_STALE' });
      }

      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, `Modification du courrier "${data.objet}"`, data.objet, id, 'courrier', CATEGORY);
      if (patch.responsable_id !== undefined && patch.responsable_id !== avant.responsable_id) {
        await prevenirResponsable(tenantId, req.user.id, userName, data);
      }
      res.json(data);
    } catch (e: any) { echec(res, e, "Impossible d'enregistrer le courrier."); }
  });

  app.delete('/api/courriers/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const courrier = await lire(tenantId, id);
      if (!courrier) return res.status(404).json({ error: INTROUVABLE });
      // Une preuve de dépôt ou un AR ne doit pas rester orphelin dans la GED.
      const { data: pieces, error: errPieces } = await tenantScopedFrom(supabaseAdmin, tenantId, 'documents').select('id')
        .eq('resource_type', 'courriers').eq('resource_id', id).limit(1);
      if (errPieces) throw errPieces;
      if (pieces?.length) {
        return res.status(409).json({ error: "Ce courrier a des pièces jointes. Retirez-les avant de le supprimer.", code: 'COURRIER_HAS_FILES' });
      }
      const { error } = await table(tenantId).delete().eq('id', id);
      if (error) throw error;
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, `Suppression du courrier "${courrier.objet}"`, courrier.objet, id, 'courrier', CATEGORY);
      res.json({ success: true });
    } catch (e: any) { echec(res, e, 'Impossible de supprimer ce courrier.'); }
  });

  // Tâche de suivi. Un courrier qui a déjà la sienne la rend au lieu d'en créer une seconde.
  app.post('/api/courriers/:id/task', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const courrier = await lire(tenantId, req.params.id);
      if (!courrier) return res.status(404).json({ error: INTROUVABLE });
      if (courrier.task_id) return res.json({ courrier, already_exists: true });

      const today = new Date().toISOString().slice(0, 10);
      const echeance = courrier.reponse_avant ? String(courrier.reponse_avant).slice(0, 10) : null;
      const correspondant = [courrier.correspondant_nom, courrier.correspondant_societe].filter(Boolean).join(' · ');
      const taskId = crypto.randomUUID();
      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tasks').insert({
        id: taskId,
        title: `Courrier ${referenceCourrier(courrier)} : ${courrier.objet}`,
        description: [correspondant && `Correspondant : ${correspondant}`, courrier.notes].filter(Boolean).join('\n') || null,
        start_date: today, end_date: echeance && echeance > today ? echeance : today, due_date: echeance,
        priority: 'normal', assignee_id: courrier.responsable_id || null, project_id: courrier.project_id || null,
        progress: 0, dependencies: JSON.stringify([]), status: 'todo', created_by: req.user.id,
      });
      if (error) throw error;
      const { data: lie, error: errLien } = await table(tenantId)
        .update({ task_id: taskId, updated_at: new Date().toISOString(), ...(courrier.statut === 'a_traiter' ? { statut: 'en_cours' } : {}) })
        .eq('id', courrier.id).select().maybeSingle();
      if (errLien) throw errLien;
      res.status(201).json({ courrier: lie, already_exists: false });
    } catch (e: any) { echec(res, e, 'Impossible de créer la tâche.'); }
  });
}
