// Portail public des pièces administratives : ce que voit une société avec son
// lien personnel. Aucun compte : le jeton (haché en base) est la seule clé.
// Elle voit ce qui est attendu et ne retire que ses propres dépôts non vérifiés.
import multer from 'multer';
import type { Express } from 'express';
import { depotReadLimiter, depotWriteLimiter } from '../rateLimit';
import { loadSuspendedTenants } from '../tenantSuspension';
import { listTenantAdminIds } from '../tenantMemberships';
import { notifyUsers } from '../push';
import { verifierFichierDoe } from '../doe/fileRules';
import { controlerFichiersDoe, DOE_ACCEPT, DOE_FORMATS_LIBELLE, formatDoeAutorise } from '../../src/lib/doeAtelier';
import { MAX_FICHIER_OCTETS, MAX_FICHIERS_PAR_DEPOT } from '../../src/lib/consultationDepot';
import { dateIso, typePiece } from '../../src/lib/piecesTiers';
import type { RemoveBusinessFile, StoreBusinessFile } from '../externalStorage/storeBusinessFile';
import { URL_ECRAN, chargerDossiers, enregistrerPiece, hacherJeton, jetonPlausible, supprimerPiece } from '../tiers/service';

export interface RouteDeps {
  supabaseAdmin: any;
  checkQuota: (tenantId: string, resource: 'projects' | 'users' | 'documents') => Promise<void>;
  storeBusinessFile: StoreBusinessFile;
  removeBusinessFile: RemoveBusinessFile;
}

const MSG_LIEN = 'Ce lien est invalide ou a expiré. Contactez le cabinet pour en obtenir un nouveau.';
const MSG_INDISPONIBLE = 'Le dépôt est momentanément indisponible. Merci de contacter le cabinet.';
const MAX_PIECES_PAR_SOCIETE = 200;

const televersement = multer({
  storage: multer.memoryStorage(),
  defParamCharset: 'utf8',
  limits: { fileSize: MAX_FICHIER_OCTETS, files: MAX_FICHIERS_PAR_DEPOT, fields: 10, fieldSize: 4096 },
  fileFilter: (_req, file, cb) => {
    if (!formatDoeAutorise(file.originalname)) {
      return cb(new Error(`« ${file.originalname} » : format non accepté. Formats admis : ${DOE_FORMATS_LIBELLE}.`));
    }
    cb(null, true);
  },
}).array('files', MAX_FICHIERS_PAR_DEPOT);

export function registerPiecesTiersPublicRoutes(app: Express, deps: RouteDeps) {
  const { supabaseAdmin, checkQuota, storeBusinessFile, removeBusinessFile } = deps;

  const garde = async (req: any, res: any, next: any) => {
    try {
      const jeton = req.params.token;
      if (!jetonPlausible(jeton)) return res.status(404).json({ error: MSG_LIEN });
      const { data: suivi } = await supabaseAdmin.from('tiers_suivis').select('*').eq('token_hash', hacherJeton(jeton)).maybeSingle();
      if (!suivi || !suivi.expires_at || new Date(suivi.expires_at).getTime() <= Date.now()) return res.status(404).json({ error: MSG_LIEN });
      if ((await loadSuspendedTenants(supabaseAdmin)).has(suivi.tenant_id)) return res.status(503).json({ error: MSG_INDISPONIBLE });
      const etat = await chargerDossiers(supabaseAdmin, suivi.tenant_id, suivi.id);
      if (!etat.dossiers[0]) return res.status(404).json({ error: MSG_LIEN });
      req.tiers = { dossier: etat.dossiers[0], reglages: etat.reglages };
      next();
    } catch (e: any) {
      console.error('[public pieces] garde', e?.message);
      res.status(500).json({ error: MSG_INDISPONIBLE });
    }
  };

  app.get('/api/public/pieces/:token', depotReadLimiter, garde, async (req: any, res: any) => {
    try {
      const { dossier, reglages } = req.tiers;
      const { suivi } = dossier;
      const { data: agence } = await supabaseAdmin.from('settings')
        .select('agency_name, logo_url, address, email, phone').eq('tenant_id', suivi.tenant_id).maybeSingle();
      if (!suivi.last_opened_at || Date.now() - new Date(suivi.last_opened_at).getTime() > 10 * 60 * 1000) {
        await supabaseAdmin.from('tiers_suivis').update({ last_opened_at: new Date().toISOString() })
          .eq('id', suivi.id).eq('tenant_id', suivi.tenant_id);
      }
      res.json({
        societe: dossier.nom,
        cabinet: {
          nom: agence?.agency_name || null, logo: agence?.logo_url || null, adresse: agence?.address || null,
          email: agence?.email || null, telephone: agence?.phone || null,
        },
        instructions: reglages.instructions,
        pieces: dossier.pieces.map((p: any) => ({
          type: p.type, label: p.label, description: typePiece(p.type)?.description ?? '', requise: p.requise,
          statut: p.statut, expire_le: p.expire_le, commentaire: p.commentaire,
        })),
        documents: dossier.documents.filter((d: any) => d.source === 'tiers').map((d: any) => ({
          id: d.id, type: d.doc_type, nom: d.name, statut: d.statut, recu_le: d.uploaded_at,
          peut_retirer: d.statut === 'a_verifier',
        })),
        accept: DOE_ACCEPT, formats: DOE_FORMATS_LIBELLE,
      });
    } catch (e: any) {
      console.error('[GET /api/public/pieces/:token]', e?.message);
      res.status(500).json({ error: MSG_INDISPONIBLE });
    }
  });

  app.post('/api/public/pieces/:token/fichiers', depotWriteLimiter, garde, (req: any, res: any, next: any) => {
    televersement(req, res, (err: any) => {
      if (!err) return next();
      const trop = err?.code === 'LIMIT_FILE_SIZE';
      res.status(trop ? 413 : 400).json({
        error: trop ? `Un fichier dépasse la taille maximale de ${Math.round(MAX_FICHIER_OCTETS / 1024 / 1024)} Mo.` : (err.message || 'Envoi invalide.'),
      });
    });
  }, async (req: any, res: any) => {
    const { dossier } = req.tiers;
    const { suivi } = dossier;
    const fichiers: Express.Multer.File[] = req.files || [];
    try {
      const controle = controlerFichiersDoe(fichiers.map(f => ({ name: f.originalname, size: f.size })));
      if (controle.ok === false) return res.status(400).json({ error: controle.raison });
      const type = req.body?.doc_type;
      if (!typePiece(type)) return res.status(400).json({ error: 'Choisissez la pièce concernée.' });
      if (dossier.documents.length + fichiers.length > MAX_PIECES_PAR_SOCIETE) {
        return res.status(409).json({ error: 'Trop de fichiers déjà déposés. Contactez le cabinet.' });
      }
      // Contrôle des octets AVANT tout dépôt : un seul fichier refusé arrête le lot.
      const mimes: string[] = [];
      for (const f of fichiers) {
        const v = verifierFichierDoe(f.originalname, f.buffer);
        if (v.ok === false) return res.status(400).json({ error: v.raison });
        mimes.push(v.mime);
      }
      try {
        await checkQuota(suivi.tenant_id, 'documents');
      } catch {
        return res.status(503).json({ error: 'Le cabinet ne peut pas recevoir de documents pour le moment. Merci de le contacter.' });
      }
      for (let i = 0; i < fichiers.length; i += 1) {
        const f = fichiers[i];
        await enregistrerPiece({ supabaseAdmin, storeBusinessFile }, {
          tenantId: suivi.tenant_id, contactId: suivi.contact_id, societe: dossier.nom, type,
          dateEmission: dateIso(req.body?.date_emission), dateExpiration: dateIso(req.body?.date_expiration),
          source: 'tiers', deposePar: `${dossier.nom} (lien de dépôt)`,
          fichier: { originalname: f.originalname, buffer: f.buffer, mimetype: mimes[i] },
        });
      }
      // Meilleur effort : un dépôt enregistré ne se perd pas pour une notification ratée.
      try {
        const destinataires = suivi.responsible_id ? [suivi.responsible_id] : await listTenantAdminIds(supabaseAdmin, suivi.tenant_id);
        await notifyUsers(supabaseAdmin, suivi.tenant_id, destinataires, {
          title: 'Pièce administrative à vérifier',
          body: `${dossier.nom} a déposé : ${typePiece(type)!.label}.`,
          url: URL_ECRAN,
          category: 'Tâches',
          tag: `tiers-depot:${suivi.id}`,
        });
      } catch { /* meilleur effort */ }
      res.status(201).json({ ok: true, recus: fichiers.length });
    } catch (e: any) {
      console.error('[POST /api/public/pieces/:token/fichiers]', e?.message);
      res.status(500).json({ error: "Le dépôt n'a pas pu être enregistré. Merci de réessayer." });
    }
  });

  app.delete('/api/public/pieces/:token/documents/:id', depotWriteLimiter, garde, async (req: any, res: any) => {
    const { dossier } = req.tiers;
    try {
      const doc = dossier.documents.find((d: any) => d.id === req.params.id && d.source === 'tiers');
      if (!doc) return res.status(404).json({ error: 'Document introuvable.' });
      if (doc.statut !== 'a_verifier') return res.status(409).json({ error: 'Ce document a déjà été vérifié : il ne peut plus être retiré.' });
      await supprimerPiece({ supabaseAdmin, removeBusinessFile }, dossier.suivi.tenant_id, doc);
      res.json({ ok: true });
    } catch (e: any) {
      console.error('[DELETE /api/public/pieces/:token/documents/:id]', e?.message);
      res.status(500).json({ error: 'Le retrait a échoué.' });
    }
  });
}
