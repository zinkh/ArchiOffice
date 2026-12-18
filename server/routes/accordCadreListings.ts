// Listings des titulaires d'un accord-cadre (tables `accord_cadre_listings` et `accord_cadre_listing_titulaires`,
// supabase/migrate_act_titulaires_journal.sql). Un listing = « qui a le droit de répondre, pour quel lot et quel secteur ».
//
//  - Le SERVEUR relit toujours les lignes du fichier (`lireListing`) : l'écran n'envoie jamais de titulaires déjà
//    interprétés, donc rien n'est inséré sans être passé par la même lecture que l'aperçu.
//  - Aperçu (`/preview`) : ne crée rien.
//  - Un listing utilisé par une consultation (`consultation.accord_cadre_listing_id`) ne se supprime pas.
//  - Tout est borné au cabinet (`tenantScopedFrom`), un listing étranger répond 404.
import type { Express } from 'express';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { lireListing, normaliserNom, type LigneListingLue } from '../../src/lib/accordCadreTitulaires';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
}

const MAX_LIGNES = 5000;
const texte = (v: unknown, max = 200): string | null => String(v ?? '').trim().slice(0, max) || null;

/** Lignes du fichier : tableau de tableaux, borné. Autre forme = null (400). */
function lignesDuCorps(corps: any): unknown[][] | null {
  const l = corps?.lignes;
  if (!Array.isArray(l) || l.length > MAX_LIGNES) return null;
  if (!l.every((r: unknown) => Array.isArray(r))) return null;
  return l as unknown[][];
}

const empreinte = (t: { siret?: string | null; nom_normalise: string; lot: string; secteur: string }) =>
  [t.siret || t.nom_normalise, t.lot, t.secteur].join('|');

const versLigneBase = (t: LigneListingLue, listingId: string) => ({
  listing_id: listingId,
  entreprise_nom: t.entreprise_nom,
  nom_normalise: normaliserNom(t.entreprise_nom),
  siret: t.siret || null,
  lot: t.lot,
  secteur: t.secteur || '',
});

export function registerAccordCadreListingsRoutes(app: Express, { supabaseAdmin, getTenantId }: RouteDeps) {
  const table = (tenantId: string, nom: string) => tenantScopedFrom(supabaseAdmin, tenantId, nom);

  async function trouver(tenantId: string, id: string) {
    const { data, error } = await table(tenantId, 'accord_cadre_listings')
      .select('id, nom, maitre_ouvrage, reference, source_fichier, created_at, updated_at').eq('id', id).maybeSingle();
    if (error) throw error;
    return data ?? null;
  }

  /** Insère les titulaires qui ne sont pas déjà dans le listing (même entreprise ou SIRET, lot et secteur). */
  async function ajouter(tenantId: string, listingId: string, lues: LigneListingLue[]) {
    const { data: existants, error } = await table(tenantId, 'accord_cadre_listing_titulaires')
      .select('siret, nom_normalise, lot, secteur').eq('listing_id', listingId);
    if (error) throw error;
    const vus = new Set((existants ?? []).map((t: any) => empreinte(t)));
    const aInserer: any[] = [];
    for (const l of lues) {
      const ligne = versLigneBase(l, listingId);
      const cle = empreinte(ligne);
      if (vus.has(cle)) continue;
      vus.add(cle);
      aInserer.push(ligne);
    }
    if (aInserer.length) {
      const { error: errIns } = await table(tenantId, 'accord_cadre_listing_titulaires').insert(aInserer);
      if (errIns) throw errIns;
    }
    return { importes: aInserer.length, doublons: lues.length - aInserer.length };
  }

  app.get('/api/accord-cadre-listings', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data, error } = await table(tenantId, 'accord_cadre_listings')
        .select('id, nom, maitre_ouvrage, reference, source_fichier, created_at, updated_at').order('created_at', { ascending: false });
      if (error) throw error;
      res.json(data ?? []);
    } catch (e) {
      console.error('[GET /api/accord-cadre-listings]', e);
      res.status(500).json({ error: 'Lecture des listings impossible.' });
    }
  });

  app.get('/api/accord-cadre-listings/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const listing = await trouver(tenantId, req.params.id);
      if (!listing) return res.status(404).json({ error: 'Listing introuvable.' });
      const { data, error } = await table(tenantId, 'accord_cadre_listing_titulaires')
        .select('id, entreprise_nom, siret, lot, secteur').eq('listing_id', req.params.id);
      if (error) throw error;
      res.json({ ...listing, titulaires: data ?? [] });
    } catch (e) {
      console.error('[GET /api/accord-cadre-listings/:id]', e);
      res.status(500).json({ error: 'Lecture du listing impossible.' });
    }
  });

  // Aperçu : lit le fichier, ne crée rien.
  app.post('/api/accord-cadre-listings/preview', async (req: any, res: any) => {
    const lignes = lignesDuCorps(req.body);
    if (!lignes) return res.status(400).json({ error: 'Lignes du fichier invalides.', code: 'LIGNES_INVALIDES' });
    res.json(lireListing(lignes));
  });

  app.post('/api/accord-cadre-listings', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const nom = texte(req.body?.nom);
      if (!nom) return res.status(400).json({ error: 'Le nom du listing est requis.', code: 'NOM_REQUIS' });
      const lignes = lignesDuCorps(req.body);
      if (!lignes) return res.status(400).json({ error: 'Lignes du fichier invalides.', code: 'LIGNES_INVALIDES' });
      const lu = lireListing(lignes);
      if (!lu.titulaires.length) {
        return res.status(400).json({ error: 'Aucun titulaire lisible dans le fichier.', code: 'LISTING_VIDE', anomalies: lu.anomalies });
      }
      const { data: listing, error } = await table(tenantId, 'accord_cadre_listings').insert({
        nom, maitre_ouvrage: texte(req.body?.maitre_ouvrage), reference: texte(req.body?.reference),
        source_fichier: texte(req.body?.source_fichier), created_by: req.user.id,
      }).select('id, nom').single();
      if (error) throw error;
      const { importes } = await ajouter(tenantId, listing.id, lu.titulaires);
      res.status(201).json({ id: listing.id, nom: listing.nom, importes, anomalies: lu.anomalies });
    } catch (e) {
      console.error('[POST /api/accord-cadre-listings]', e);
      res.status(500).json({ error: 'Création du listing impossible.' });
    }
  });

  app.post('/api/accord-cadre-listings/:id/titulaires', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await trouver(tenantId, req.params.id))) return res.status(404).json({ error: 'Listing introuvable.' });
      const lignes = lignesDuCorps(req.body);
      if (!lignes) return res.status(400).json({ error: 'Lignes du fichier invalides.', code: 'LIGNES_INVALIDES' });
      const lu = lireListing(lignes);
      const r = await ajouter(tenantId, req.params.id, lu.titulaires);
      res.status(201).json({ ...r, anomalies: lu.anomalies });
    } catch (e) {
      console.error('[POST /api/accord-cadre-listings/:id/titulaires]', e);
      res.status(500).json({ error: 'Ajout des titulaires impossible.' });
    }
  });

  app.put('/api/accord-cadre-listings/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await trouver(tenantId, req.params.id))) return res.status(404).json({ error: 'Listing introuvable.' });
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (req.body?.nom !== undefined) {
        const nom = texte(req.body.nom);
        if (!nom) return res.status(400).json({ error: 'Le nom du listing est requis.', code: 'NOM_REQUIS' });
        patch.nom = nom;
      }
      if (req.body?.reference !== undefined) patch.reference = texte(req.body.reference);
      if (req.body?.maitre_ouvrage !== undefined) patch.maitre_ouvrage = texte(req.body.maitre_ouvrage);
      const { error } = await table(tenantId, 'accord_cadre_listings').update(patch).eq('id', req.params.id);
      if (error) throw error;
      res.json({ ok: true });
    } catch (e) {
      console.error('[PUT /api/accord-cadre-listings/:id]', e);
      res.status(500).json({ error: 'Modification du listing impossible.' });
    }
  });

  app.delete('/api/accord-cadre-listings/:id/titulaires/:titulaireId', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await trouver(tenantId, req.params.id))) return res.status(404).json({ error: 'Listing introuvable.' });
      const { error } = await table(tenantId, 'accord_cadre_listing_titulaires').delete()
        .eq('listing_id', req.params.id).eq('id', req.params.titulaireId);
      if (error) throw error;
      res.json({ ok: true });
    } catch (e) {
      console.error('[DELETE /api/accord-cadre-listings/:id/titulaires/:titulaireId]', e);
      res.status(500).json({ error: 'Suppression du titulaire impossible.' });
    }
  });

  app.delete('/api/accord-cadre-listings/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await trouver(tenantId, req.params.id))) return res.status(404).json({ error: 'Listing introuvable.' });
      const { data: actes, error: errActes } = await table(tenantId, 'act_data').select('project_id, consultation');
      if (errActes) throw errActes;
      const utilise = (actes ?? []).some((a: any) => a?.consultation?.accord_cadre_listing_id === req.params.id);
      if (utilise) {
        return res.status(409).json({ error: 'Ce listing est utilisé par une consultation.', code: 'LISTING_UTILISE' });
      }
      const { error } = await table(tenantId, 'accord_cadre_listings').delete().eq('id', req.params.id);
      if (error) throw error;
      res.json({ ok: true });
    } catch (e) {
      console.error('[DELETE /api/accord-cadre-listings/:id]', e);
      res.status(500).json({ error: 'Suppression du listing impossible.' });
    }
  });
}
