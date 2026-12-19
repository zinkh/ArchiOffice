// Circuits de validation : modèles du cabinet (réservés aux administrateurs en écriture) et
// circuits lancés sur un document d'une affaire (sous /api/projects/:projectId/validations, donc
// couverts par le garde d'affaire archivée), plus la liste « à traiter » de la personne.
// Logique : server/validationCircuits.ts (écritures) et src/lib/validationCircuit.ts (moteur pur).
import type { Express } from 'express';
import {
  estDomaine, nettoyerGraphe, validerGraphe, type DomaineValidation,
} from '../../src/lib/validationCircuit';
import {
  RefusValidation, annulerCircuit, chargerInstance, deciderEtape, detailInstance, domaineDisponible, lancerCircuit,
  membresCabinet, relancerInstance,
} from '../validationCircuits';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  requireTenantAdmin: (userId: string) => Promise<string>;
  getUserName: (tenantId: string, userId: string, email?: string) => Promise<string>;
  isAdmin: (tenantId: string, userId: string) => Promise<boolean>;
}

type Row = Record<string, any>;

const COLONNES_CIRCUIT = 'id, domaine, nom, description, graphe, par_defaut, actif, revision, created_at, updated_at';

function gerer(res: any, e: any, defaut: string) {
  if (e instanceof RefusValidation) return res.status(e.status).json({ error: e.message, ...(e.code ? { code: e.code } : {}) });
  if (e?.status === 403) return res.status(403).json({ error: e.message });
  console.error(e);
  return res.status(500).json({ error: defaut });
}

function texte(v: unknown, max: number): string | null {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

function lireDomaine(v: unknown): DomaineValidation {
  const d = v ?? 'visa';
  if (!estDomaine(d)) throw new RefusValidation(400, 'Domaine invalide : visa, facture ou situation.');
  return d;
}

export function registerValidationCircuitRoutes(app: Express, { supabaseAdmin: db, getTenantId, requireTenantAdmin, getUserName, isAdmin }: RouteDeps) {
  // ---------------------------------------------------------------- modèles
  app.get('/api/validation-circuits', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const domaine = lireDomaine(req.query.domaine);
      const { data, error } = await db.from('validation_circuits').select(COLONNES_CIRCUIT).eq('tenant_id', tenantId).eq('domaine', domaine);
      if (error) throw error;
      const circuits = ((data ?? []) as Row[]).sort((a, b) => Number(b.par_defaut) - Number(a.par_defaut) || String(a.nom).localeCompare(String(b.nom), 'fr'));
      res.json(circuits.map(c => ({ ...c, erreurs: validerGraphe(c.graphe) })));
    } catch (e) { gerer(res, e, 'Failed to fetch validation circuits'); }
  });

  /** Rôles tenus dans le cabinet, pour désigner une étape « par rôle ». */
  app.get('/api/validation-circuits/roles', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const membres = await membresCabinet(db, tenantId);
      const roles = new Map<string, number>();
      for (const m of membres) if (m.role?.trim()) roles.set(m.role.trim(), (roles.get(m.role.trim()) ?? 0) + 1);
      res.json([...roles.entries()].map(([role, membres]) => ({ role, membres })).sort((a, b) => a.role.localeCompare(b.role, 'fr')));
    } catch (e) { gerer(res, e, 'Failed to fetch roles'); }
  });

  /** Écrit les champs communs d'un modèle ; le graphe est nettoyé, il peut rester incomplet (brouillon). */
  function lireModele(corps: Row, existant?: Row) {
    const nom = texte(corps.nom ?? existant?.nom, 120);
    if (!nom) throw new RefusValidation(400, 'Le nom du circuit est obligatoire.');
    const graphe = corps.graphe !== undefined ? nettoyerGraphe(corps.graphe) : existant?.graphe;
    const erreurs = validerGraphe(graphe);
    const actif = corps.actif !== undefined ? !!corps.actif : (existant?.actif ?? true);
    const parDefaut = corps.par_defaut !== undefined ? !!corps.par_defaut : (existant?.par_defaut ?? false);
    // Un circuit incomplet s'enregistre comme brouillon : ni actif, ni proposé par défaut.
    return {
      nom,
      description: corps.description !== undefined ? texte(corps.description, 1000) : (existant?.description ?? null),
      graphe,
      actif: erreurs.length ? false : actif,
      par_defaut: erreurs.length ? false : parDefaut,
    };
  }

  async function retirerDefaut(tenantId: string, domaine: string, sauf?: string) {
    let q = db.from('validation_circuits').update({ par_defaut: false }).eq('tenant_id', tenantId).eq('domaine', domaine).eq('par_defaut', true);
    if (sauf) q = q.neq('id', sauf);
    const { error } = await q;
    if (error) throw error;
  }

  app.post('/api/validation-circuits', async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      const corps = req.body ?? {};
      const domaine = lireDomaine(corps.domaine);
      if (!domaineDisponible(domaine)) throw new RefusValidation(400, 'Ce type de document n’a pas encore de circuit de validation.');
      const champs = lireModele({ ...corps, graphe: corps.graphe ?? { nodes: [], edges: [] } });
      if (champs.par_defaut) await retirerDefaut(tenantId, domaine);
      const { data, error } = await db.from('validation_circuits')
        .insert({ tenant_id: tenantId, domaine, ...champs, revision: 1, created_by: req.user.id })
        .select(COLONNES_CIRCUIT).single();
      if (error) throw error;
      res.status(201).json({ ...data, erreurs: validerGraphe(data.graphe) });
    } catch (e) { gerer(res, e, 'Failed to create validation circuit'); }
  });

  app.put('/api/validation-circuits/:id', async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      const { data: existant } = await db.from('validation_circuits').select(COLONNES_CIRCUIT).eq('id', req.params.id).eq('tenant_id', tenantId).maybeSingle();
      if (!existant) throw new RefusValidation(404, 'Circuit introuvable pour ce cabinet.');
      const corps = req.body ?? {};
      // Concurrence optimiste : une autre personne a enregistré entre-temps.
      if (corps.revision !== undefined && Number(corps.revision) !== Number(existant.revision)) {
        return res.status(409).json({ error: 'Ce circuit a été modifié par quelqu’un d’autre. Rechargez-le.', code: 'DOC_STALE' });
      }
      const champs = lireModele(corps, existant);
      if (champs.par_defaut) await retirerDefaut(tenantId, existant.domaine, existant.id);
      const { data, error } = await db.from('validation_circuits')
        .update({ ...champs, revision: Number(existant.revision) + 1 })
        .eq('id', existant.id).eq('tenant_id', tenantId).eq('revision', existant.revision)
        .select(COLONNES_CIRCUIT).maybeSingle();
      if (error) throw error;
      if (!data) return res.status(409).json({ error: 'Ce circuit a été modifié par quelqu’un d’autre. Rechargez-le.', code: 'DOC_STALE' });
      res.json({ ...data, erreurs: validerGraphe(data.graphe) });
    } catch (e) { gerer(res, e, 'Failed to update validation circuit'); }
  });

  app.delete('/api/validation-circuits/:id', async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      const { data: existant } = await db.from('validation_circuits').select('id').eq('id', req.params.id).eq('tenant_id', tenantId).maybeSingle();
      if (!existant) throw new RefusValidation(404, 'Circuit introuvable pour ce cabinet.');
      // Les circuits déjà lancés gardent leur copie du graphe (circuit_id passe à null).
      const { error } = await db.from('validation_circuits').delete().eq('id', existant.id).eq('tenant_id', tenantId);
      if (error) throw error;
      res.json({ success: true });
    } catch (e) { gerer(res, e, 'Failed to delete validation circuit'); }
  });

  // ---------------------------------------------------------------- à traiter
  app.get('/api/validations/a-traiter', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data, error } = await db.from('validation_instances')
        .select('id, circuit_nom, domaine, objet_id, project_id, etapes_actives, attendus, lance_le, statut')
        .eq('tenant_id', tenantId).eq('statut', 'en_cours');
      if (error) throw error;
      res.json(((data ?? []) as Row[]).filter(i => Array.isArray(i.attendus) && i.attendus.includes(req.user.id)));
    } catch (e) { gerer(res, e, 'Failed to fetch pending validations'); }
  });

  // ---------------------------------------------------------------- circuits lancés
  const base = '/api/projects/:projectId/validations';

  async function verifierAffaire(projectId: string, tenantId: string) {
    const { data } = await db.from('projects').select('id').eq('id', projectId).eq('tenant_id', tenantId).maybeSingle();
    if (!data) throw new RefusValidation(404, 'Affaire introuvable pour ce cabinet.');
  }

  /** Sans objet_id : le dernier circuit de chaque document (badges de liste). Avec : le détail. */
  app.get(base, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { projectId } = req.params;
      await verifierAffaire(projectId, tenantId);
      const domaine = lireDomaine(req.query.domaine);
      let q = db.from('validation_instances').select('*').eq('tenant_id', tenantId).eq('project_id', projectId).eq('domaine', domaine);
      const objetId = texte(req.query.objet_id, 100);
      if (objetId) q = q.eq('objet_id', objetId);
      const { data, error } = await q;
      if (error) throw error;
      const lignes = ((data ?? []) as Row[]).sort((a, b) => String(b.lance_le).localeCompare(String(a.lance_le)));
      if (objetId) {
        const derniere = lignes[0];
        return res.json({
          courant: derniere ? await detailInstance(db, tenantId, derniere, req.user.id) : null,
          historique: lignes.slice(1).map(i => ({ id: i.id, circuit_nom: i.circuit_nom, statut: i.statut, lance_le: i.lance_le, termine_le: i.termine_le })),
        });
      }
      const parObjet = new Map<string, Row>();
      for (const i of lignes) if (!parObjet.has(i.objet_id)) parObjet.set(i.objet_id, i);
      res.json([...parObjet.values()].map(i => ({
        id: i.id, objet_id: i.objet_id, circuit_nom: i.circuit_nom, statut: i.statut,
        etapes_actives: i.etapes_actives ?? [], a_moi: Array.isArray(i.attendus) && i.attendus.includes(req.user.id),
      })));
    } catch (e) { gerer(res, e, 'Failed to fetch validations'); }
  });

  app.post(base, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { projectId } = req.params;
      await verifierAffaire(projectId, tenantId);
      const corps = req.body ?? {};
      const objetId = texte(corps.objet_id, 100);
      if (!objetId) throw new RefusValidation(400, 'Le document à valider est obligatoire.');
      const instance = await lancerCircuit(db, tenantId, req.user.id, {
        domaine: lireDomaine(corps.domaine), objet_id: objetId, project_id: projectId, circuit_id: texte(corps.circuit_id, 100),
      });
      res.status(201).json(await detailInstance(db, tenantId, instance, req.user.id));
    } catch (e) { gerer(res, e, 'Failed to start validation'); }
  });

  app.post(`${base}/:id/decision`, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const instance = await chargerInstance(db, tenantId, req.params.id, req.params.projectId);
      const nom = await getUserName(tenantId, req.user.id, req.user.email).catch(() => null);
      const corps = req.body ?? {};
      const apres = await deciderEtape(db, tenantId, req.user.id, nom, instance, {
        node_id: String(corps.node_id ?? ''), decision: String(corps.decision ?? ''), commentaire: corps.commentaire,
      });
      res.json(await detailInstance(db, tenantId, apres, req.user.id));
    } catch (e) { gerer(res, e, 'Failed to record decision'); }
  });

  /** Annuler : la personne qui a lancé le circuit ou un administrateur. */
  app.post(`${base}/:id/annuler`, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const instance = await chargerInstance(db, tenantId, req.params.id, req.params.projectId);
      if (instance.lance_par !== req.user.id && !(await isAdmin(tenantId, req.user.id))) {
        throw new RefusValidation(403, 'Seule la personne qui a lancé le circuit, ou un administrateur, peut l’annuler.');
      }
      await annulerCircuit(db, tenantId, instance);
      res.json(await detailInstance(db, tenantId, { ...instance, statut: 'annule' }, req.user.id));
    } catch (e) { gerer(res, e, 'Failed to cancel validation'); }
  });

  /** Relance manuelle des personnes attendues (une fois par jour et par étape au plus). */
  app.post(`${base}/:id/relancer`, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const instance = await chargerInstance(db, tenantId, req.params.id, req.params.projectId);
      const relancees = await relancerInstance(db, tenantId, instance, true);
      res.json({ relancees });
    } catch (e) { gerer(res, e, 'Failed to send reminders'); }
  });
}
