// Régularisations d'offres irrégulières (ACT, F3) : table `act_regularisations`
// (supabase/migrate_act_regularisations.sql). Logique de classement : src/lib/actRegularisation.ts.
//
//  - POST : ouvre une demande pour un signalement REGULARISABLE (un non titulaire ou un hors secteur est refusé) ;
//    l'auteur et la date viennent du SERVEUR, jamais de la requête.
//  - PUT  : fait avancer la demande. `recue` enregistre ce que l'entreprise a remis (avant, après) et le SERVEUR en
//    déduit le type (régularisation ou modification) ; `acceptee` / `refusee` exigent un motif écrit, et une
//    modification ne s'accepte jamais comme régularisation (409). Une demande décidée ne bouge plus.
import type { Express } from 'express';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { assertTenantEntity } from '../assertTenantEntity';
import { motifValide, type CodeIrregularite } from '../../src/lib/actRegularite';
import {
  classerChangement, estRegularisable, estTerminee, transitionPermise,
  type ElementsOffre, type StatutRegularisation,
} from '../../src/lib/actRegularisation';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  getUserName: (tenantId: string, userId: string, email?: string) => Promise<string>;
}

const COLONNES = 'id, lot_id, entreprise_id, offre_id, type, signalement_code, objet, motif, statut, demandee_le, demande_par, delai_le, reponse_le, decision_motif, decide_par, decide_le, avant, apres, created_at';
const CODES: CodeIrregularite[] = ['non_titulaire', 'hors_secteur', 'tardive', 'incomplete', 'autre'];
const STATUTS: StatutRegularisation[] = ['demandee', 'recue', 'acceptee', 'refusee'];

const texte = (v: unknown, max = 200): string | null => {
  const s = String(v ?? '').trim().slice(0, max);
  return s || null;
};

const dateIso = (v: unknown): string | null => {
  if (typeof v !== 'string' || !v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/** Éléments remis, bornés : un total, des prix par article (nombre ou null) et des pièces (textes courts). */
function elementsOffre(v: unknown): ElementsOffre | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as any;
  const out: ElementsOffre = {};
  if (typeof o.montant_base === 'number' && Number.isFinite(o.montant_base)) out.montant_base = o.montant_base;
  if (o.prix && typeof o.prix === 'object' && !Array.isArray(o.prix)) {
    const prix: Record<string, number | null> = {};
    for (const [id, pu] of Object.entries(o.prix as Record<string, unknown>).slice(0, 2000)) {
      if (pu === null) prix[id.slice(0, 100)] = null;
      else if (typeof pu === 'number' && Number.isFinite(pu)) prix[id.slice(0, 100)] = pu;
    }
    out.prix = prix;
  }
  if (Array.isArray(o.pieces)) out.pieces = o.pieces.slice(0, 100).map((p: unknown) => String(p).slice(0, 200));
  return out;
}

export function registerActRegularisationsRoutes(app: Express, { supabaseAdmin, getTenantId, getUserName }: RouteDeps) {
  const affaireDuCabinet = async (req: any, res: any): Promise<string | null> => {
    const tenantId = await getTenantId(req.user.id);
    if (!(await assertTenantEntity(supabaseAdmin, 'projects', req.params.projectId, tenantId))) {
      res.status(404).json({ error: 'Affaire introuvable pour ce cabinet.' });
      return null;
    }
    return tenantId;
  };

  app.get('/api/projects/:projectId/act-regularisations', async (req: any, res: any) => {
    try {
      const tenantId = await affaireDuCabinet(req, res);
      if (!tenantId) return;
      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'act_regularisations')
        .select(COLONNES)
        .eq('project_id', req.params.projectId)
        .order('demandee_le', { ascending: false })
        .limit(500);
      if (error) throw error;
      res.json(data ?? []);
    } catch (e: any) {
      console.error('[GET act-regularisations]', e);
      res.status(500).json({ error: 'Lecture des régularisations impossible.' });
    }
  });

  app.post('/api/projects/:projectId/act-regularisations', async (req: any, res: any) => {
    try {
      const tenantId = await affaireDuCabinet(req, res);
      if (!tenantId) return;
      const body = req.body ?? {};
      if (!CODES.includes(body.signalement_code)) {
        return res.status(400).json({ error: 'Signalement inconnu.', code: 'SIGNALEMENT_INCONNU' });
      }
      if (!estRegularisable(body.signalement_code)) {
        return res.status(409).json({ error: 'Ce signalement ne se régularise pas : la qualité de titulaire et le secteur ne se complètent pas après la remise.', code: 'NON_REGULARISABLE' });
      }
      if (!motifValide(body.motif)) {
        return res.status(400).json({ error: "Un motif écrit d'au moins 10 caractères est exigé.", code: 'MOTIF_REQUIS' });
      }
      if (body.delai_le !== undefined && body.delai_le !== null && dateIso(body.delai_le) === null) {
        return res.status(400).json({ error: 'Délai illisible.', code: 'DELAI_INVALIDE' });
      }
      const demandePar = (await getUserName(tenantId, req.user.id, req.user.email)) || 'Utilisateur';
      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'act_regularisations')
        .insert({
          project_id: req.params.projectId,
          lot_id: texte(body.lot_id, 100),
          entreprise_id: texte(body.entreprise_id, 100),
          offre_id: texte(body.offre_id, 100),
          type: 'regularisation',
          signalement_code: body.signalement_code,
          objet: texte(body.objet, 200),
          motif: String(body.motif).trim().slice(0, 2000),
          statut: 'demandee',
          demande_par: demandePar,
          demande_par_id: req.user.id,
          delai_le: dateIso(body.delai_le),
        })
        .select(COLONNES)
        .single();
      if (error) throw error;
      res.status(201).json(data);
    } catch (e: any) {
      console.error('[POST act-regularisations]', e);
      res.status(500).json({ error: "Enregistrement de la demande impossible : elle n'a pas été créée." });
    }
  });

  app.put('/api/projects/:projectId/act-regularisations/:id', async (req: any, res: any) => {
    try {
      const tenantId = await affaireDuCabinet(req, res);
      if (!tenantId) return;
      const body = req.body ?? {};
      if (!STATUTS.includes(body.statut)) return res.status(400).json({ error: 'Statut inconnu.', code: 'STATUT_INCONNU' });
      const vers = body.statut as StatutRegularisation;
      const { data: actuelle, error: errLecture } = await tenantScopedFrom(supabaseAdmin, tenantId, 'act_regularisations')
        .select(COLONNES)
        .eq('project_id', req.params.projectId)
        .eq('id', req.params.id)
        .maybeSingle();
      if (errLecture) throw errLecture;
      if (!actuelle) return res.status(404).json({ error: 'Demande introuvable.' });
      if (estTerminee(actuelle.statut)) {
        return res.status(409).json({ error: 'Cette demande est décidée : elle ne se rouvre pas.', code: 'DEMANDE_TERMINEE' });
      }
      if (!transitionPermise(actuelle.statut, vers)) {
        return res.status(409).json({ error: 'Transition impossible.', code: 'TRANSITION_REFUSEE' });
      }

      const maj: Record<string, unknown> = { statut: vers };
      let type = actuelle.type;
      const avant = elementsOffre(body.avant) ?? elementsOffre(actuelle.avant);
      const apres = elementsOffre(body.apres) ?? elementsOffre(actuelle.apres);
      if (vers === 'recue') {
        if (!body.avant || !body.apres) {
          return res.status(400).json({ error: "Indiquez ce qui était remis avant et après la réponse de l'entreprise.", code: 'ELEMENTS_REQUIS' });
        }
        maj.avant = avant;
        maj.apres = apres;
        maj.reponse_le = new Date().toISOString();
      }
      if (avant && apres) type = classerChangement(avant, apres).type;
      maj.type = type;

      if (vers === 'acceptee' || vers === 'refusee') {
        if (!motifValide(body.decision_motif)) {
          return res.status(400).json({ error: "Un motif écrit d'au moins 10 caractères est exigé.", code: 'MOTIF_REQUIS' });
        }
        if (vers === 'acceptee' && type === 'modification') {
          return res.status(409).json({ error: "Ce n'est pas une régularisation mais une modification de l'offre : elle ne s'accepte pas sous ce nom.", code: 'MODIFICATION_NON_REGULARISABLE' });
        }
        maj.decision_motif = String(body.decision_motif).trim().slice(0, 2000);
        maj.decide_par = (await getUserName(tenantId, req.user.id, req.user.email)) || 'Utilisateur';
        maj.decide_par_id = req.user.id;
        maj.decide_le = new Date().toISOString();
      }

      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'act_regularisations')
        .update(maj)
        .eq('project_id', req.params.projectId)
        .eq('id', req.params.id)
        .select(COLONNES)
        .single();
      if (error) throw error;
      res.json(data);
    } catch (e: any) {
      console.error('[PUT act-regularisations]', e);
      res.status(500).json({ error: "Mise à jour impossible : la demande n'a pas changé." });
    }
  });
}
