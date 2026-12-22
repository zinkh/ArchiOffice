// Modèles de documents du cabinet (Paramètres > Modèles), voir src/lib/documentModels.ts
// et supabase/migrate_document_models.sql.
//
// Lecture : tout membre du cabinet (un générateur de facture doit connaître le modèle à
// appliquer). Écriture : administrateurs seulement, comme l'apparence des documents.
// Le serveur n'enregistre jamais que la configuration normalisée ; une modification
// doit citer la révision lue (409 DOC_STALE sinon) : deux personnes qui règlent le même
// modèle ne s'écrasent pas en silence.
import type { Express } from 'express';
import { tenantScopedFrom } from '../tenantScopedFrom';
import {
  estBaseModele, estTypeModele, normaliserConfig, normaliserNomModele,
  type BaseModele, type TypeModele,
} from '../../src/lib/documentModels';

export interface DocumentModelRouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  requireRole: (...roles: string[]) => (req: any, res: any, next: any) => unknown;
}

const COLONNES = 'id, type, nom, base, config, est_defaut, revision, created_at, updated_at';
const MAX_MODELES_PAR_TYPE = 50;

/** Ligne relue : la configuration repasse par la normalisation (une ligne écrite à la main en base reste sûre). */
function versModele(row: any) {
  const type = row.type as TypeModele;
  const base: BaseModele = estBaseModele(row.base) ? row.base : 'classique';
  return { ...row, base, config: normaliserConfig(type, base, row.config) };
}

const introuvable = (res: any) => res.status(404).json({ error: 'Modèle introuvable.' });

export function registerDocumentModelRoutes(app: Express, { supabaseAdmin, getTenantId, requireRole }: DocumentModelRouteDeps) {
  const lireModele = async (tenantId: string, id: string) => {
    const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'document_models').select(COLONNES).eq('id', id).maybeSingle();
    if (error) throw error;
    return data && estTypeModele(data.type) ? data : null;
  };

  app.get('/api/document_models', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const type = req.query.type;
      if (type !== undefined && !estTypeModele(type)) return res.status(400).json({ error: 'Type de document inconnu.' });
      let query = tenantScopedFrom(supabaseAdmin, tenantId, 'document_models').select(COLONNES);
      if (type) query = query.eq('type', type);
      const { data, error } = await query.order('created_at', { ascending: true });
      if (error) throw error;
      res.json((data || []).filter((r: any) => estTypeModele(r.type)).map(versModele));
    } catch (e: any) {
      console.error('[documentModels] lecture', e);
      res.status(500).json({ error: 'Lecture des modèles impossible.' });
    }
  });

  app.post('/api/document_models', requireRole('admin'), async (req: any, res: any) => {
    try {
      const tenantId = req.tenantId || await getTenantId(req.user.id);
      const { type, base: baseBrute, nom: nomBrut, config } = req.body || {};
      if (!estTypeModele(type)) return res.status(400).json({ error: 'Type de document inconnu.' });
      const base: BaseModele = estBaseModele(baseBrute) ? baseBrute : 'classique';
      const nom = normaliserNomModele(nomBrut);
      if (!nom) return res.status(400).json({ error: 'Le nom du modèle est requis.' });

      const { count } = await tenantScopedFrom(supabaseAdmin, tenantId, 'document_models')
        .select('id', { count: 'exact', head: true }).eq('type', type);
      if ((count ?? 0) >= MAX_MODELES_PAR_TYPE) return res.status(400).json({ error: `${MAX_MODELES_PAR_TYPE} modèles au plus par type de document.` });

      const now = new Date().toISOString();
      const row = {
        id: crypto.randomUUID(), type, nom, base, config: normaliserConfig(type, base, config),
        est_defaut: false, revision: 1, created_by: req.user.id, created_at: now, updated_at: now,
      };
      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'document_models').insert(row);
      if (error) throw error;
      res.status(201).json(versModele(row));
    } catch (e: any) {
      console.error('[documentModels] création', e);
      res.status(500).json({ error: 'Création du modèle impossible.' });
    }
  });

  app.put('/api/document_models/:id', requireRole('admin'), async (req: any, res: any) => {
    try {
      const tenantId = req.tenantId || await getTenantId(req.user.id);
      const existant = await lireModele(tenantId, req.params.id);
      if (!existant) return introuvable(res);
      const { nom: nomBrut, config, revision } = req.body || {};
      if (!Number.isInteger(revision)) return res.status(400).json({ error: 'La révision lue est requise.' });
      if (revision !== existant.revision) {
        return res.status(409).json({ error: 'Ce modèle a été modifié entre-temps. Rechargez-le avant d’enregistrer.', code: 'DOC_STALE', current: versModele(existant) });
      }
      const nom = nomBrut === undefined ? existant.nom : normaliserNomModele(nomBrut);
      if (!nom) return res.status(400).json({ error: 'Le nom du modèle est requis.' });
      const base: BaseModele = estBaseModele(existant.base) ? existant.base : 'classique';
      const maj = {
        nom,
        config: config === undefined ? normaliserConfig(existant.type, base, existant.config) : normaliserConfig(existant.type, base, config),
        revision: existant.revision + 1,
        updated_at: new Date().toISOString(),
      };
      // La révision fait partie du filtre : deux écritures parties de la même lecture, une seule passe.
      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'document_models')
        .update(maj).eq('id', existant.id).eq('revision', existant.revision).select(COLONNES);
      if (error) throw error;
      if (!data || data.length === 0) {
        const courant = await lireModele(tenantId, existant.id);
        return res.status(409).json({ error: 'Ce modèle a été modifié entre-temps. Rechargez-le avant d’enregistrer.', code: 'DOC_STALE', current: courant ? versModele(courant) : null });
      }
      res.json(versModele(data[0]));
    } catch (e: any) {
      console.error('[documentModels] modification', e);
      res.status(500).json({ error: 'Enregistrement du modèle impossible.' });
    }
  });

  app.post('/api/document_models/:id/duplicate', requireRole('admin'), async (req: any, res: any) => {
    try {
      const tenantId = req.tenantId || await getTenantId(req.user.id);
      const source = await lireModele(tenantId, req.params.id);
      if (!source) return introuvable(res);
      const now = new Date().toISOString();
      const base: BaseModele = estBaseModele(source.base) ? source.base : 'classique';
      const row = {
        id: crypto.randomUUID(), type: source.type, nom: normaliserNomModele(`${source.nom} (copie)`) || 'Copie',
        base, config: normaliserConfig(source.type, base, source.config),
        est_defaut: false, revision: 1, created_by: req.user.id, created_at: now, updated_at: now,
      };
      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'document_models').insert(row);
      if (error) throw error;
      res.status(201).json(versModele(row));
    } catch (e: any) {
      console.error('[documentModels] duplication', e);
      res.status(500).json({ error: 'Duplication du modèle impossible.' });
    }
  });

  // Modèle par défaut d'un type : `id` null rétablit le modèle standard intégré.
  app.put('/api/document_models/defaut/:type', requireRole('admin'), async (req: any, res: any) => {
    try {
      const tenantId = req.tenantId || await getTenantId(req.user.id);
      const { type } = req.params;
      if (!estTypeModele(type)) return res.status(400).json({ error: 'Type de document inconnu.' });
      const id = req.body?.id ?? null;
      if (id !== null) {
        const cible = await lireModele(tenantId, String(id));
        if (!cible || cible.type !== type) return introuvable(res);
      }
      // D'abord retirer l'ancien défaut : l'index unique partiel n'en tolère qu'un.
      const { error: retraitErr } = await tenantScopedFrom(supabaseAdmin, tenantId, 'document_models')
        .update({ est_defaut: false }).eq('type', type).eq('est_defaut', true);
      if (retraitErr) throw retraitErr;
      if (id !== null) {
        const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'document_models').update({ est_defaut: true }).eq('id', String(id));
        if (error) throw error;
      }
      res.json({ success: true, id });
    } catch (e: any) {
      console.error('[documentModels] défaut', e);
      res.status(500).json({ error: 'Choix du modèle par défaut impossible.' });
    }
  });

  app.delete('/api/document_models/:id', requireRole('admin'), async (req: any, res: any) => {
    try {
      const tenantId = req.tenantId || await getTenantId(req.user.id);
      const existant = await lireModele(tenantId, req.params.id);
      if (!existant) return introuvable(res);
      // Les factures qui le retenaient repassent au modèle par défaut (ON DELETE SET NULL en base).
      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'document_models').delete().eq('id', existant.id);
      if (error) throw error;
      res.json({ success: true });
    } catch (e: any) {
      console.error('[documentModels] suppression', e);
      res.status(500).json({ error: 'Suppression du modèle impossible.' });
    }
  });
}
