// Indices du RAO (ACT, F5) : table `act_rao_indices` (supabase/migrate_act_rao_indices.sql), logique dans src/lib/actRaoIndices.ts.
//
//  - Le RAO de travail est UN SEUL, modifié en place (consultation). Un indice n'existe qu'à la DIFFUSION (POST) : le serveur
//    relit lui-même le récapitulatif courant (jamais celui du client) et le fige. Indice (A, B, C...), auteur et date viennent
//    du SERVEUR ; le motif est écrit, d'au moins 10 caractères.
//  - Ajout seul : aucune route de modification ni de suppression (et un trigger en base le refuse).
//  - La comparaison (GET .../comparer) est une lecture seule : deux indices, ou un indice et le RAO de travail.
//  - Lecture en erreur = 500, jamais un récapitulatif vide présenté comme réel.
import type { Express } from 'express';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { assertTenantEntity } from '../assertTenantEntity';
import { motifValide } from '../../src/lib/actRegularite';
import { comparerRecapitulatifs, prochainIndice } from '../../src/lib/actRaoIndices';
import type { Recapitulatif } from '../../src/lib/actRecapitulatif';
import { lireRecapitulatifCourant } from './actRecapitulatif';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  getUserName: (tenantId: string, userId: string, email?: string) => Promise<string>;
}

const META = 'id, indice, motif, diffuse_le, diffuse_par';
const TRAVAIL = 'travail';

export function registerActRaoIndicesRoutes(app: Express, { supabaseAdmin, getTenantId, getUserName }: RouteDeps) {
  const affaireDuCabinet = async (req: any, res: any): Promise<string | null> => {
    const tenantId = await getTenantId(req.user.id);
    if (!(await assertTenantEntity(supabaseAdmin, 'projects', req.params.projectId, tenantId))) {
      res.status(404).json({ error: 'Affaire introuvable pour ce cabinet.' });
      return null;
    }
    return tenantId;
  };

  const lireIndices = async (tenantId: string, projectId: string, avecInstantane: boolean) => {
    const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'act_rao_indices')
      .select(avecInstantane ? `${META}, recapitulatif` : META)
      .eq('project_id', projectId)
      .order('indice', { ascending: true })
      .limit(26);
    if (error) throw error;
    const lignes = (data ?? []) as any[];
    // La liste ne porte jamais l'instantané : on le retire ici plutôt que de compter sur la seule sélection de colonnes.
    return avecInstantane ? lignes : lignes.map(({ id, indice, motif, diffuse_le, diffuse_par }) => ({ id, indice, motif, diffuse_le, diffuse_par }));
  };

  app.get('/api/projects/:projectId/act-rao-indices', async (req: any, res: any) => {
    try {
      const tenantId = await affaireDuCabinet(req, res);
      if (!tenantId) return;
      res.json(await lireIndices(tenantId, req.params.projectId, false));
    } catch (e: any) {
      console.error('[GET act-rao-indices]', e);
      res.status(500).json({ error: 'Lecture des indices du RAO impossible.' });
    }
  });

  app.post('/api/projects/:projectId/act-rao-indices', async (req: any, res: any) => {
    try {
      const tenantId = await affaireDuCabinet(req, res);
      if (!tenantId) return;
      const motif = req.body?.motif;
      if (!motifValide(motif)) {
        return res.status(400).json({ error: "Un motif écrit d'au moins 10 caractères est exigé pour diffuser un indice.", code: 'MOTIF_REQUIS' });
      }
      const courant = await lireRecapitulatifCourant(supabaseAdmin, tenantId, req.params.projectId);
      if (!courant) return res.status(409).json({ error: "Aucune consultation : il n'y a rien à diffuser.", code: 'CONSULTATION_ABSENTE' });

      const diffusePar = (await getUserName(tenantId, req.user.id, req.user.email)) || 'Utilisateur';
      // La réservation de l'indice se fait par l'insertion (index unique) : en cas de course, on relit et on réessaie.
      for (let essai = 0; essai < 3; essai += 1) {
        const existants = await lireIndices(tenantId, req.params.projectId, true);
        const dernier = existants[existants.length - 1];
        if (dernier && comparerRecapitulatifs(dernier.recapitulatif as Recapitulatif, courant).identique) {
          return res.status(409).json({ error: `Rien n'a changé depuis l'indice ${dernier.indice} : aucun nouvel indice n'est diffusé.`, code: 'AUCUN_CHANGEMENT' });
        }
        const indice = prochainIndice(existants.map(i => i.indice));
        if (!indice) return res.status(409).json({ error: 'Les 26 indices sont diffusés.', code: 'INDICES_EPUISES' });
        const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'act_rao_indices')
          .insert({
            project_id: req.params.projectId, indice, motif: String(motif).trim().slice(0, 2000),
            diffuse_par: diffusePar, diffuse_par_id: req.user.id, recapitulatif: courant,
          })
          .select(META)
          .single();
        if (!error) return res.status(201).json(data);
        if ((error as any).code !== '23505') throw error;
      }
      res.status(409).json({ error: 'Un autre indice vient d\'être diffusé : réessayez.', code: 'INDICE_CONCURRENT' });
    } catch (e: any) {
      console.error('[POST act-rao-indices]', e);
      res.status(500).json({ error: "Diffusion impossible : aucun indice n'a été créé." });
    }
  });

  // Comparaison en lecture seule : `de` et `vers` valent une lettre d'indice ou « travail » (le RAO de travail).
  app.get('/api/projects/:projectId/act-rao-indices/comparer', async (req: any, res: any) => {
    try {
      const tenantId = await affaireDuCabinet(req, res);
      if (!tenantId) return;
      const existants = await lireIndices(tenantId, req.params.projectId, true);
      const de = String(req.query.de ?? existants[existants.length - 1]?.indice ?? '').toUpperCase();
      const vers = String(req.query.vers ?? TRAVAIL);
      const recapitulatif = async (ref: string): Promise<Recapitulatif | 'inconnu' | 'absent'> => {
        if (ref.toLowerCase() === TRAVAIL) return (await lireRecapitulatifCourant(supabaseAdmin, tenantId, req.params.projectId)) ?? 'absent';
        return (existants.find(i => i.indice === ref.toUpperCase())?.recapitulatif as Recapitulatif | undefined) ?? 'inconnu';
      };
      if (!de) return res.status(404).json({ error: "Aucun indice n'a encore été diffusé.", code: 'AUCUN_INDICE' });
      const [a, b] = [await recapitulatif(de), await recapitulatif(vers)];
      if (a === 'inconnu' || b === 'inconnu') return res.status(404).json({ error: 'Indice introuvable.', code: 'INDICE_INCONNU' });
      if (a === 'absent' || b === 'absent') return res.status(409).json({ error: 'Aucune consultation à comparer.', code: 'CONSULTATION_ABSENTE' });
      res.json({ de, vers: vers.toLowerCase() === TRAVAIL ? TRAVAIL : vers.toUpperCase(), ...comparerRecapitulatifs(a, b) });
    } catch (e: any) {
      console.error('[GET act-rao-indices/comparer]', e);
      res.status(500).json({ error: 'Comparaison impossible.' });
    }
  });
}
