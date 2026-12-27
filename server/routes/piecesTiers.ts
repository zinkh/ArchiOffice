// Pièces administratives (entreprises, sous-traitants, cotraitants), côté
// cabinet : registre des sociétés suivies, vérification des pièces reçues,
// sollicitations, réglages. Le portail public est dans piecesTiersPublic.ts.
import crypto from 'crypto';
import type { Express } from 'express';
import { assertTenantEntity } from '../assertTenantEntity';
import { handleDocumentUpload } from '../documentUpload';
import { verifierFichierDoe } from '../doe/fileRules';
import { listTenantMemberIds } from '../tenantMemberships';
import { isValidEmail } from '../../src/lib/crDiffusion';
import {
  ROLES_TIERS, TYPES_PIECES, dateIso, echeance, normaliserReglages, piecesARemettre, prochaineRelance, typePiece,
  type RoleTiers,
} from '../../src/lib/piecesTiers';
import type { RemoveBusinessFile, StoreBusinessFile } from '../externalStorage/storeBusinessFile';
import {
  MIGRATION_ABSENTE, chargerDossiers, emettreDemande, emailContact, enregistrerPiece, nomContact, supprimerPiece,
  tableAbsente, type DossierTiers, type ModeDemande,
} from '../tiers/service';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  getUserName: (tenantId: string, userId: string, email?: string) => Promise<string>;
  checkQuota: (tenantId: string, resource: 'projects' | 'users' | 'documents') => Promise<void>;
  storeBusinessFile: StoreBusinessFile;
  removeBusinessFile: RemoveBusinessFile;
}

const MODES: ModeDemande[] = ['sollicitation', 'relance', 'lien'];
const role = (v: unknown): RoleTiers | null => (ROLES_TIERS.includes(v as RoleTiers) ? (v as RoleTiers) : null);
const normaliser = (s: unknown): string => String(s || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');

const docPublic = (d: any) => ({
  id: d.id, doc_type: d.doc_type, name: d.name, statut: d.statut, commentaire: d.commentaire ?? null,
  date_emission: d.date_emission ?? null, date_expiration: d.date_expiration ?? null,
  echeance: echeance(d.doc_type, dateIso(d.date_emission), dateIso(d.date_expiration)),
  source: d.source, uploaded_at: d.uploaded_at, deposited_by: d.deposited_by ?? null,
  file_url: d.file_url, size_bytes: d.size_bytes ?? null,
});

export function registerPiecesTiersRoutes(app: Express, deps: RouteDeps) {
  const { supabaseAdmin, getTenantId, getUserName, checkQuota, storeBusinessFile, removeBusinessFile } = deps;

  const echec = (res: any, e: any, message: string) => {
    if (tableAbsente(e)) return res.status(503).json({ error: MIGRATION_ABSENTE, code: 'pieces_indisponibles' });
    console.error('[pieces-tiers]', e?.message);
    return res.status(500).json({ error: message });
  };

  /** Le dossier demandé, ou une réponse déjà envoyée. */
  async function dossier(req: any, res: any, tenantId: string): Promise<{ d: DossierTiers; etat: Awaited<ReturnType<typeof chargerDossiers>> } | null> {
    const etat = await chargerDossiers(supabaseAdmin, tenantId, req.params.id);
    if (!etat.disponible) { res.status(503).json({ error: MIGRATION_ABSENTE, code: 'pieces_indisponibles' }); return null; }
    if (!etat.dossiers[0]) { res.status(404).json({ error: 'Société introuvable.' }); return null; }
    return { d: etat.dossiers[0], etat };
  }

  const responsableValide = async (tenantId: string, id: unknown): Promise<string | null> =>
    typeof id === 'string' && (await listTenantMemberIds(supabaseAdmin, tenantId)).includes(id) ? id : null;

  app.get('/api/pieces-tiers', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { disponible, reglages, dossiers } = await chargerDossiers(supabaseAdmin, tenantId);
      const membres = await Promise.all((await listTenantMemberIds(supabaseAdmin, tenantId))
        .map(async id => ({ id, name: await getUserName(tenantId, id) })));
      res.json({
        disponible, reglages, membres,
        types: TYPES_PIECES.map(t => ({ key: t.key, label: t.label, validiteMois: t.validiteMois })),
        societes: dossiers.map(d => ({
          id: d.suivi.id, contact_id: d.suivi.contact_id, nom: d.nom, email: d.email, role: d.suivi.role,
          responsible_id: d.suivi.responsible_id ?? null, exigees: d.exigees,
          statut: d.statut, pieces: d.pieces, documents: d.documents.map(docPublic),
          sent_at: d.suivi.sent_at ?? null, reminder_count: d.suivi.reminder_count ?? 0,
          last_reminder_at: d.suivi.last_reminder_at ?? null, last_opened_at: d.suivi.last_opened_at ?? null,
          prochaine_relance: d.email ? prochaineRelance(d.suivi, reglages, piecesARemettre(d.pieces).length)?.toISOString() ?? null : null,
        })),
      });
    } catch (e: any) { echec(res, e, 'Lecture des pièces impossible.'); }
  });

  app.put('/api/pieces-tiers/settings', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const payload = { ...normaliserReglages(req.body), updated_at: new Date().toISOString() };
      const { data: existant, error } = await supabaseAdmin.from('tiers_reglages').select('id').eq('tenant_id', tenantId).maybeSingle();
      if (error) throw error;
      const ecriture = existant
        ? await supabaseAdmin.from('tiers_reglages').update(payload).eq('id', existant.id).eq('tenant_id', tenantId)
        : await supabaseAdmin.from('tiers_reglages').insert({ id: crypto.randomUUID(), tenant_id: tenantId, ...payload });
      if (ecriture.error) throw ecriture.error;
      res.json(payload);
    } catch (e: any) { echec(res, e, "Les réglages n'ont pas pu être enregistrés."); }
  });

  /** Ajoute une société suivie ; rend false si elle l'est déjà. */
  async function suivre(tenantId: string, contactId: string, r: RoleTiers, userId: string): Promise<boolean> {
    const { data, error } = await supabaseAdmin.from('tiers_suivis').select('id').eq('tenant_id', tenantId).eq('contact_id', contactId).limit(1);
    if (error) throw error;
    if (data?.length) return false;
    const { error: errInsert } = await supabaseAdmin.from('tiers_suivis').insert({
      id: crypto.randomUUID(), tenant_id: tenantId, contact_id: contactId, role: r,
      responsible_id: userId, reminder_count: 0, created_by: userId, created_at: new Date().toISOString(),
    });
    if (errInsert) throw errInsert;
    return true;
  }

  app.post('/api/pieces-tiers', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const contactId = typeof req.body?.contact_id === 'string' ? req.body.contact_id : '';
      const r = role(req.body?.role ?? 'entreprise');
      if (!contactId || !r) return res.status(400).json({ error: 'Choisissez un contact et un rôle.' });
      if (!(await assertTenantEntity(supabaseAdmin, 'contacts', contactId, tenantId))) return res.status(400).json({ error: 'Contact introuvable pour ce cabinet.' });
      if (!(await suivre(tenantId, contactId, r, req.user.id))) return res.status(409).json({ error: 'Cette société est déjà suivie.' });
      res.status(201).json({ ok: true });
    } catch (e: any) { echec(res, e, "La société n'a pas pu être ajoutée."); }
  });

  // Reprend les intervenants d'une affaire : titulaires des lots, cotraitants et
  // sous-traitants (rapprochés d'une fiche contact par SIRET ou raison sociale).
  app.post('/api/pieces-tiers/import-affaire', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const projectId = typeof req.body?.project_id === 'string' ? req.body.project_id : '';
      if (!projectId || !(await assertTenantEntity(supabaseAdmin, 'projects', projectId, tenantId))) {
        return res.status(404).json({ error: 'Affaire introuvable.' });
      }
      const lire = (table: string) => supabaseAdmin.from(table).select('*').eq('tenant_id', tenantId).eq('project_id', projectId);
      const [lots, cotraitants, sousTraitants, contacts] = await Promise.all([
        lire('project_lots'), lire('project_cotraitants'), lire('marche_sous_traitants'),
        supabaseAdmin.from('contacts').select('*').eq('tenant_id', tenantId),
      ]);
      for (const r of [lots, cotraitants, contacts]) if (r.error) throw r.error;
      if (sousTraitants.error && !tableAbsente(sousTraitants.error)) throw sousTraitants.error;
      const fiches: any[] = contacts.data || [];
      const connues = new Set(fiches.map(c => c.id));
      const aSuivre = new Map<string, RoleTiers>();
      const nonRapproches: string[] = [];
      for (const l of lots.data || []) if (l.contact_id && connues.has(l.contact_id)) aSuivre.set(l.contact_id, 'entreprise');
      for (const c of cotraitants.data || []) if (c.contact_id && connues.has(c.contact_id)) aSuivre.set(c.contact_id, 'cotraitant');
      for (const s of sousTraitants.data || []) {
        const siret = String(s.siret || '').replace(/\s/g, '');
        const fiche = fiches.find(c => (siret && String(c.siret || '').replace(/\s/g, '') === siret) || normaliser(nomContact(c)) === normaliser(s.nom));
        if (fiche) { if (!aSuivre.has(fiche.id)) aSuivre.set(fiche.id, 'sous_traitant'); }
        else nonRapproches.push(s.nom);
      }
      let ajoutees = 0;
      for (const [contactId, r] of aSuivre) if (await suivre(tenantId, contactId, r, req.user.id)) ajoutees += 1;
      res.json({
        ajoutees, deja_suivies: aSuivre.size - ajoutees, non_rapproches: [...new Set(nonRapproches)],
        sans_email: fiches.filter(c => aSuivre.has(c.id) && !emailContact(c)).map(nomContact),
      });
    } catch (e: any) { echec(res, e, "L'import de l'affaire a échoué."); }
  });

  app.put('/api/pieces-tiers/societes/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const trouve = await dossier(req, res, tenantId);
      if (!trouve) return;
      const b = req.body || {};
      const patch: Record<string, unknown> = {};
      if (b.role !== undefined) {
        if (!role(b.role)) return res.status(400).json({ error: 'Rôle inconnu.' });
        patch.role = b.role;
      }
      if (b.email !== undefined) {
        const email = String(b.email || '').trim();
        if (email && !isValidEmail(email)) return res.status(400).json({ error: 'Adresse e-mail invalide.' });
        patch.email = email || null;
      }
      if (b.responsible_id !== undefined) patch.responsible_id = await responsableValide(tenantId, b.responsible_id);
      if (b.required_types !== undefined) {
        patch.required_types = Array.isArray(b.required_types) ? b.required_types.filter((t: unknown) => typePiece(t)) : null;
      }
      if (Object.keys(patch).length) {
        const { error } = await supabaseAdmin.from('tiers_suivis').update(patch).eq('id', trouve.d.suivi.id).eq('tenant_id', tenantId);
        if (error) throw error;
      }
      res.json({ ok: true });
    } catch (e: any) { echec(res, e, "La fiche n'a pas pu être modifiée."); }
  });

  // Arrêter le suivi : le lien cesse de fonctionner, les pièces reçues sont conservées.
  app.delete('/api/pieces-tiers/societes/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const trouve = await dossier(req, res, tenantId);
      if (!trouve) return;
      const { error } = await supabaseAdmin.from('tiers_suivis').delete().eq('id', trouve.d.suivi.id).eq('tenant_id', tenantId);
      if (error) throw error;
      res.json({ ok: true });
    } catch (e: any) { echec(res, e, "Le suivi n'a pas pu être arrêté."); }
  });

  app.post('/api/pieces-tiers/societes/:id/demande', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const mode = req.body?.mode as ModeDemande;
      if (!MODES.includes(mode)) return res.status(400).json({ error: 'Type de demande inconnu.' });
      const trouve = await dossier(req, res, tenantId);
      if (!trouve) return;
      const r = await emettreDemande(supabaseAdmin, { tenantId, dossier: trouve.d, reglages: trouve.etat.reglages, mode });
      if (r.ok === false) return res.status(r.status).json({ error: r.raison });
      res.json({ envoye: r.envoye, url: r.url });
    } catch (e: any) { echec(res, e, "La demande n'a pas pu être envoyée."); }
  });

  app.post('/api/pieces-tiers/societes/:id/documents', handleDocumentUpload('file'), async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const trouve = await dossier(req, res, tenantId);
      if (!trouve) return;
      const b = req.body || {};
      if (!req.file) return res.status(400).json({ error: 'Aucun fichier reçu.' });
      if (!typePiece(b.doc_type)) return res.status(400).json({ error: 'Type de pièce inconnu.' });
      const controle = verifierFichierDoe(req.file.originalname, req.file.buffer);
      if (controle.ok === false) return res.status(400).json({ error: controle.raison });
      await checkQuota(tenantId, 'documents');
      const doc = await enregistrerPiece({ supabaseAdmin, storeBusinessFile }, {
        tenantId, contactId: trouve.d.suivi.contact_id, societe: trouve.d.nom, type: b.doc_type,
        dateEmission: dateIso(b.date_emission), dateExpiration: dateIso(b.date_expiration),
        source: 'cabinet', deposePar: await getUserName(tenantId, req.user.id, req.user.email),
        fichier: { originalname: req.file.originalname, buffer: req.file.buffer, mimetype: controle.mime },
      });
      res.status(201).json(docPublic(doc));
    } catch (e: any) {
      if (e?.status && e.status < 500) return res.status(e.status).json({ error: e.message });
      echec(res, e, "La pièce n'a pas pu être enregistrée.");
    }
  });

  const lireDocument = async (tenantId: string, id: string) => {
    const { data, error } = await supabaseAdmin.from('tiers_documents').select('*').eq('id', id).eq('tenant_id', tenantId).maybeSingle();
    if (error) throw error;
    return data;
  };

  app.put('/api/pieces-tiers/documents/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const doc = await lireDocument(tenantId, req.params.id);
      if (!doc) return res.status(404).json({ error: 'Pièce introuvable.' });
      const b = req.body || {};
      if (!['a_verifier', 'valide', 'refuse'].includes(b.statut)) return res.status(400).json({ error: 'Avis inconnu.' });
      const emission = b.date_emission !== undefined ? dateIso(b.date_emission) : dateIso(doc.date_emission);
      const expiration = b.date_expiration !== undefined ? dateIso(b.date_expiration) : dateIso(doc.date_expiration);
      const commentaire = typeof b.commentaire === 'string' && b.commentaire.trim() ? b.commentaire.trim().slice(0, 2000) : null;
      if (b.statut === 'refuse' && !commentaire) return res.status(400).json({ error: 'Indiquez le motif du refus.' });
      if (b.statut === 'valide' && typePiece(doc.doc_type)?.validiteMois && !echeance(doc.doc_type, emission, expiration)) {
        return res.status(400).json({ error: "Indiquez la date d'émission ou d'expiration avant de valider." });
      }
      const { error } = await supabaseAdmin.from('tiers_documents').update({
        statut: b.statut, commentaire, date_emission: emission, date_expiration: expiration,
        validated_at: b.statut === 'a_verifier' ? null : new Date().toISOString(),
        validated_by: b.statut === 'a_verifier' ? null : await getUserName(tenantId, req.user.id, req.user.email),
      }).eq('id', doc.id).eq('tenant_id', tenantId);
      if (error) throw error;
      res.json({ ok: true });
    } catch (e: any) { echec(res, e, "L'avis n'a pas pu être enregistré."); }
  });

  app.delete('/api/pieces-tiers/documents/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const doc = await lireDocument(tenantId, req.params.id);
      if (!doc) return res.status(404).json({ error: 'Pièce introuvable.' });
      await supprimerPiece({ supabaseAdmin, removeBusinessFile }, tenantId, doc);
      res.json({ ok: true });
    } catch (e: any) { echec(res, e, "La pièce n'a pas pu être supprimée."); }
  });
}
