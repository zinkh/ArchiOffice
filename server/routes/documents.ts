// Phase 7 extraction — moved out of server.ts's Document Routes section
// (CRUD, versioning, statut transitions, diffusions to external contacts).
// Distinct from documentTemplates.ts (lot 4, generated documents from a
// template) — this is the general document repository.
//
// Les fichiers passent par storeBusinessFile/removeBusinessFile
// (server/externalStorage/storeBusinessFile.ts) et non plus par
// uploadToStorage/deleteFromStorage : c'est cette couche qui décide, selon le
// cabinet, entre Supabase Storage et l'espace de stockage qu'il a branché
// (Google Drive, Dropbox, Nextcloud, kDrive). C'est elle aussi qui porte
// désormais le contrôle de quota, qui était appelé ici avant même qu'on sache
// où le fichier irait.
import { enqueueAutoContribution } from '../knowledge/autoContribution';
import { isAgentMissionEnabled } from '../agentMissionSettings';
import type { Express } from 'express';
import { sanitizeFilename } from '../sanitizeFilename';
import { safeSegment } from '../storageKey';
import { handleDocumentUpload } from '../documentUpload';
import { assertTenantEntity } from '../assertTenantEntity';
import { isOwnStorageRef } from '../externalStorage/externalRef';
import { isProjectArchived } from './projectArchive';
import { peutGererStagiaires, RESOURCE_TYPE_STAGIAIRES } from '../../src/lib/stagiairesAccess';
import { buildDocumentFolderPath } from '../externalStorage/businessFolderPath';
import { createDocumentFolderResolver } from '../externalStorage/documentFolders';
import { resolveFolderForDocument } from './documentFolders';
import { blockedFolderIds, isDocumentBlocked } from '../folderRestrictions';
import { diffusionMailContent, prepareDiffusionFile, sendDiffusionMail } from '../documentDiffusionMail';
import type { RelocateBusinessFile, RemoveBusinessFile, StoreBusinessFile } from '../externalStorage/storeBusinessFile';

// Ressources auxquelles une pièce jointe peut se rattacher au-delà d'un
// projet (resource_type/resource_id, voir migrate_documents_attachments.sql).
// Liste explicite plutôt qu'un import d'AGENT_RESOURCES : plusieurs clés de
// ce jeu-là (ex. "references", "articles_type") ont un basePath qui ne
// correspond PAS au nom réel de leur table, et assertTenantEntity() prend le
// nom de table tel quel — mieux vaut une liste vérifiée à la main que de
// risquer un `.from()` sur une table inexistante ou, pire, sur la mauvaise.
// 'agents' porte la bibliothèque de connaissances d'un agent IA (voir
// migrate_agent_knowledge.sql, capabilities.knowledge dans
// packages/archioffice-agents) : réglementation, DTU, notices — auto-injectés
// dans le prompt de CET agent à chaque tour (buildAgentContext), jamais
// affichés comme un document de projet.
// 'agency_library' porte la bibliothèque documentaire du cabinet servant à la
// rédaction assistée des notes méthodologiques d'appel d'offres (plan
// Enterprise, voir server/routes/tenderAi.ts) : présentation du cabinet,
// exemples de notes déjà rédigées, présentation des cotraitants habituels...
// Une seule ligne logique par cabinet plutôt qu'une par fiche : resource_id
// est toujours le tenant_id lui-même, donc aucune table à interroger pour
// vérifier son appartenance — voir le cas spécial dans POST /api/documents
// ci-dessous, assertTenantEntity ne pouvant pas viser 'tenants.id' avec la
// colonne tenant_id qu'il compare par ailleurs.
export const ATTACHABLE_RESOURCE_TYPES: string[] = [
  'projects', 'contacts', 'proposals', 'tenders', 'permits', 'meetings',
  'receptions', 'reserves', 'contrats_moe', 'ordres_de_service', 'visas', 'visa_documents',
  'notes_honoraires', 'marches_entreprises', 'tasks', 'milestones', 'agents',
  'agency_library', 'custom_references', 'ftm', 'devis_travaux_modificatifs', 'kb_pages',
  'stagiaires',
];

/** Type MIME porté par les pièces jointes qui sont des liens web (aucun fichier derrière). */
export const LINK_MIME_TYPE = 'text/uri-list';

/** Adresse web http(s) normalisée, ou null : jamais de javascript:, data:, file:... */
export function normalizeWebLink(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let value = raw.trim();
  if (!value || value.length > 2000) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) value = `https://${value}`;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname.includes('.')) return null;
    return parsed.toString();
  } catch { return null; }
}

const isValidEmailAddress = (v: unknown): v is string => typeof v === 'string' && /^[^\s@,;<>\r\n]+@[^\s@,;<>\r\n]+\.[^\s@,;<>\r\n]+$/.test(v.trim());

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  getUserName: (tenantId: string, userId: string, email?: string) => Promise<string>;
  logActivity: (tenantId: string, userId: string, userName: string, action: string, target: string, targetId: string, targetType: string, category: string) => void;
  checkQuota: (tenantId: string, resource: 'projects' | 'users' | 'documents') => Promise<void>;
  storeBusinessFile: StoreBusinessFile;
  removeBusinessFile: RemoveBusinessFile;
  /** Facultatif : sans lui (tests anciens), un classement ne déplace pas le fichier. */
  relocateBusinessFile?: RelocateBusinessFile;
  requireRole: (...roles: string[]) => (req: any, res: any, next: any) => Promise<void>;
  /** Rôle système de l'appelant : réserve les pièces des stagiaires (données personnelles) aux rôles autorisés. Sans lui, elles sont refusées. */
  getSystemRole?: (tenantId: string, userId: string) => Promise<string | null>;
}

export function registerDocumentRoutes(app: Express, { supabaseAdmin, getTenantId, getUserName, logActivity, checkQuota, storeBusinessFile, removeBusinessFile, relocateBusinessFile, requireRole, getSystemRole }: RouteDeps) {
  /** Pièces des fiches de stagiaires : conventions, attestations... visibles des seuls rôles qui gèrent les stagiaires. */
  async function peutVoirStagiaires(tenantId: string, userId: string): Promise<boolean> {
    if (!getSystemRole) return false;
    return peutGererStagiaires(await getSystemRole(tenantId, userId));
  }

  /** Dossiers restreints interdits à l'appelant (vide pour la direction et sans rôle connu : la restriction ne joue que si elle existe). */
  const blockedFor = async (tenantId: string, userId: string) =>
    blockedFolderIds(supabaseAdmin, tenantId, getSystemRole ? await getSystemRole(tenantId, userId) : null);

  // Toute route d'un document précis : une pièce de stagiaire n'existe pas (404) pour les autres rôles.
  app.use('/api/documents/:id', async (req: any, res: any, next: any) => {
    try {
      if (!req.user) return next();
      const tenantId = await getTenantId(req.user.id);
      const { data: doc } = await supabaseAdmin.from('documents').select('resource_type, folder_id').eq('id', req.params.id).eq('tenant_id', tenantId).maybeSingle();
      if (doc?.resource_type === RESOURCE_TYPE_STAGIAIRES && !(await peutVoirStagiaires(tenantId, req.user.id))) {
        return res.status(404).json({ error: 'Document introuvable.' });
      }
      // Un document d'un dossier restreint n'existe pas non plus pour les rôles sans accès.
      if (doc?.folder_id && isDocumentBlocked(doc, await blockedFor(tenantId, req.user.id))) {
        return res.status(404).json({ error: 'Document introuvable.' });
      }
      next();
    } catch (e: any) { console.error(e); res.status(500).json({ error: 'Failed to verify document access' }); }
  });

  // Dossier d'un document selon son rattachement (affaire, phase, ressource) :
  // règle partagée avec la migration des fichiers existants, voir
  // server/externalStorage/documentFolders.ts.
  const { loadFolderProject, folderPathForResource, loadFolderNames } = createDocumentFolderResolver(supabaseAdmin);

  app.get("/api/documents", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { project_id, resource_type, resource_id, id } = req.query;
      const query = supabaseAdmin.from('documents').select('*').eq('tenant_id', tenantId);
      // Un seul document par identifiant (outil agent de remplissage de modèle) :
      // évite de relire toute la GED pour retrouver une pièce déjà connue.
      if (typeof id === 'string' && id) query.eq('id', id);
      // resource_type/resource_id (fiche permis, devis, appel d'offres...)
      // et project_id (l'onglet Documents d'une affaire) filtrent
      // indépendamment — aucun des deux n'implique l'autre, puisque
      // resource_type vaut 'projects' par défaut sur toute ligne existante.
      if (resource_type) query.eq('resource_type', resource_type as string);
      if (resource_id) query.eq('resource_id', resource_id as string);
      if (project_id) query.eq('project_id', project_id as string);
      const { data, error } = await query;
      if (error) throw error;
      const visible = (await peutVoirStagiaires(tenantId, req.user.id)) ? data : (data || []).filter((d: any) => d.resource_type !== RESOURCE_TYPE_STAGIAIRES);
      const blocked = await blockedFor(tenantId, req.user.id);
      res.json(blocked.size ? (visible || []).filter((d: any) => !isDocumentBlocked(d, blocked)) : visible);
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Failed to fetch documents" }); }
  });

  app.post("/api/documents", handleDocumentUpload('file'), async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const file = req.file;
      if (!file) return res.status(400).json({ error: "No file uploaded" });
      await checkQuota(tenantId, 'documents');
      const { project_id, name, phase, description } = req.body;
      // `documents.category` est NOT NULL : une pièce déposée sans catégorie (bibliothèque du cabinet,
      // pièces d'OS ou de FTM) retombe sur « Autre » plutôt que d'échouer.
      const category = typeof req.body.category === 'string' && req.body.category.trim() ? req.body.category.trim() : 'Autre';
      // Envoi multipart : le corps n'est lu qu'ici, le garde d'affaire archivée
      // (server/archivedProjectGuard.ts) n'a pas pu le voir.
      if (project_id && await isProjectArchived(supabaseAdmin, tenantId, String(project_id))) {
        return res.status(409).json({ error: 'Affaire archivée : rouvrez-la pour la modifier.', code: 'PROJECT_ARCHIVED' });
      }
      // Derived from the authenticated caller, never trusted from the request
      // body — the client used to be able to submit any uploaded_by value and
      // falsify a document's apparent author (security audit finding).
      const uploaded_by = await getUserName(tenantId, req.user.id, req.user.email);
      const projectIdVal = project_id === '' || project_id === 'null' ? null : project_id;
      if (projectIdVal && !(await assertTenantEntity(supabaseAdmin, 'projects', projectIdVal, tenantId))) {
        return res.status(400).json({ error: "Projet introuvable pour ce cabinet." });
      }
      const { indice, emetteur, doc_type, contact_id, contact_name } = req.body;
      if (contact_id && !(await assertTenantEntity(supabaseAdmin, 'contacts', contact_id, tenantId))) {
        return res.status(400).json({ error: "Contact introuvable pour ce cabinet." });
      }

      // Rattachement générique (voir migrate_documents_attachments.sql) : par
      // défaut une pièce jointe reste rattachée à un projet comme avant.
      // resource_type/resource_id (le permis, l'appel d'offres... visé) prend
      // le relais quand le formulaire (ou un outil MCP) en fournit un autre —
      // resource_id retombe sur project_id pour ne pas casser l'onglet
      // Documents existant, qui n'envoie jamais ces deux champs.
      const resourceTypeRaw = req.body.resource_type;
      if (resourceTypeRaw && !ATTACHABLE_RESOURCE_TYPES.includes(resourceTypeRaw)) {
        return res.status(400).json({ error: `resource_type "${resourceTypeRaw}" non pris en charge.` });
      }
      const resourceType = resourceTypeRaw || 'projects';
      if (resourceType === RESOURCE_TYPE_STAGIAIRES && !(await peutVoirStagiaires(tenantId, req.user.id))) {
        return res.status(403).json({ error: 'Réservé aux administrateurs, managers et au profil administratif.' });
      }
      const resourceIdVal = req.body.resource_id || (resourceType === 'projects' ? projectIdVal : null);
      if (resourceType === 'agency_library') {
        // Pas de table à interroger : c'est le cabinet lui-même la
        // ressource, donc resource_id ne peut être que son propre tenant_id.
        if (resourceIdVal !== tenantId) return res.status(400).json({ error: 'resource_id invalide pour la bibliothèque du cabinet.' });
      } else if (resourceType !== 'projects') {
        if (!resourceIdVal) return res.status(400).json({ error: 'resource_id est requis avec resource_type.' });
        if (!(await assertTenantEntity(supabaseAdmin, resourceType, resourceIdVal, tenantId))) {
          return res.status(400).json({ error: `Fiche "${resourceType}" introuvable pour ce cabinet.` });
        }
      }

      const phaseVal = phase || null;
      // Dossier libre sous la phase (GED) : facultatif, de la même affaire et de la même phase.
      const folderIdVal: string | null = req.body.folder_id || null;
      if (folderIdVal) {
        const resolved = await resolveFolderForDocument(supabaseAdmin, tenantId, folderIdVal, projectIdVal, phaseVal);
        if (resolved.error || (await blockedFor(tenantId, req.user.id)).has(folderIdVal)) return res.status(400).json({ error: resolved.error || 'Dossier introuvable pour ce cabinet.' });
      }
      const id = crypto.randomUUID();
      const phaseSegment = phaseVal ? `${safeSegment(phaseVal)}/` : '';
      const stored = await storeBusinessFile({
        tenantId,
        bucket: 'documents',
        folderPath: resourceType === 'projects'
          ? buildDocumentFolderPath(await loadFolderProject(projectIdVal, tenantId), phaseVal, await loadFolderNames(folderIdVal, tenantId))
          : await folderPathForResource(resourceType, resourceIdVal, tenantId),
        fileName: file.originalname,
        supabasePath: `${tenantId}/${projectIdVal || resourceIdVal || 'general'}/${phaseSegment}${id}/${sanitizeFilename(file.originalname)}`,
      }, file.buffer, file.mimetype);
      const file_url = stored.fileUrl;
      const uploaded_at = new Date().toISOString();
      const { error: e1 } = await supabaseAdmin.from('documents').insert({ id, tenant_id: tenantId, project_id: projectIdVal, resource_type: resourceType, resource_id: resourceIdVal, name, category, phase: phaseVal, version: 1, file_url, storage_backend: stored.storageBackend, mime_type: file.mimetype, size_bytes: stored.sizeBytes, uploaded_by, uploaded_at, description, indice: indice || 'A', doc_statut: 'en_cours', emetteur: emetteur || null, doc_type: doc_type || null, contact_id: contact_id || null, contact_name: contact_name || null, validation_status: 'pending', ...(folderIdVal ? { folder_id: folderIdVal } : {}) });
      if (e1) throw e1;
      await supabaseAdmin.from('document_versions').insert({ id: crypto.randomUUID(), tenant_id: tenantId, document_id: id, version: 1, file_url, storage_backend: stored.storageBackend, uploaded_by, uploaded_at, description, size_bytes: stored.sizeBytes });
      // Partage automatique (si le cabinet l'a demandé pour ce type de document) : en
      // arrière-plan et sans jamais retarder ni faire échouer le dépôt.
      if (resourceType !== RESOURCE_TYPE_STAGIAIRES) void enqueueAutoContribution(supabaseAdmin, tenantId, {
        id, name, file_url, size_bytes: stored.sizeBytes, mime_type: file.mimetype, doc_type: doc_type || null,
      });
      // Explicit per-upload opt-in. Analyse actual uploaded bytes, not a
      // guessed summary from the file name. A failure must not undo storage.
      if (resourceType !== RESOURCE_TYPE_STAGIAIRES && String(req.body.analyze_with_agents || '') === 'true' &&
          await isAgentMissionEnabled(supabaseAdmin, tenantId)) {
        try {
          const agentId = String(req.body.mission_agent_id || '');
          const { data: agent } = await supabaseAdmin.from('agents')
            .select('id').eq('tenant_id', tenantId).eq('id', agentId)
            .eq('is_active', true).maybeSingle();
          if (!agent) throw new Error('Agent de mission introuvable ou inactif.');
          const { extractDocumentText, withTextExtractionTimeout } =
            await import('@zinkh/archioffice-agents/server');
          const extracted = await withTextExtractionTimeout(
            extractDocumentText(file.originalname, file.mimetype, file.buffer)
          );
          if (!extracted.text?.trim()) throw new Error('Document sans texte exploitable pour cette mission.');
          const { enqueueAgentMission } = await import('../agentMissions');
          await enqueueAgentMission(supabaseAdmin, {
            tenantId, userId: req.user.id, agentId: agent.id,
            projectId: projectIdVal, sourceType: 'document', sourceRef: id,
            sourceExcerpt: extracted.text,
            instruction: String(req.body.mission_instruction || 'Identifier les décisions et tâches à prévoir à partir de ce document.'),
          });
        } catch (missionError: any) {
          console.error('[agentMissions] Document déposé mais mission non créée:', missionError?.message);
        }
      }
      logActivity(tenantId, req.user.id, uploaded_by, `Ajout du document "${name}"`, name, id, 'document', 'Documents');
      res.status(201).json({ id, file_url, size_bytes: stored.sizeBytes, uploaded_at });
    } catch (e: any) { console.error(e); res.status(e.status || 500).json({ error: e.message || "Failed to upload document", ...(e.code === 'EXTERNAL_STORAGE_REQUIRED' ? { code: e.code } : {}) }); }
  });

  // Lien vers un site web rattaché à une fiche (pièce jointe sans fichier) :
  // une ligne `documents` avec storage_backend='link' et mime_type=LINK_MIME_TYPE,
  // file_url portant l'adresse elle-même. Aucun fichier stocké, donc ni version,
  // ni quota, ni nettoyage de stockage à la suppression.
  app.post("/api/documents/link", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const resourceType = String(req.body?.resource_type || '');
      const resourceId = String(req.body?.resource_id || '');
      if (!ATTACHABLE_RESOURCE_TYPES.includes(resourceType) || resourceType === 'projects') {
        return res.status(400).json({ error: `resource_type "${resourceType}" non pris en charge pour un lien.` });
      }
      if (resourceType === RESOURCE_TYPE_STAGIAIRES && !(await peutVoirStagiaires(tenantId, req.user.id))) {
        return res.status(403).json({ error: 'Réservé aux administrateurs, managers et au profil administratif.' });
      }
      const url = normalizeWebLink(req.body?.url);
      if (!url) return res.status(400).json({ error: "Adresse invalide : saisissez un lien commençant par http:// ou https://." });
      if (resourceType === 'agency_library') {
        if (resourceId !== tenantId) return res.status(400).json({ error: 'resource_id invalide pour la bibliothèque du cabinet.' });
      } else {
        if (!resourceId) return res.status(400).json({ error: 'resource_id est requis.' });
        if (!(await assertTenantEntity(supabaseAdmin, resourceType, resourceId, tenantId))) {
          return res.status(400).json({ error: `Fiche "${resourceType}" introuvable pour ce cabinet.` });
        }
      }
      const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const name = (rawName || new URL(url).hostname.replace(/^www\./, '')).slice(0, 200);
      const category = typeof req.body?.category === 'string' && req.body.category.trim() ? req.body.category.trim() : 'Lien';
      const uploaded_by = await getUserName(tenantId, req.user.id, req.user.email);
      const id = crypto.randomUUID();
      const uploaded_at = new Date().toISOString();
      const { error } = await supabaseAdmin.from('documents').insert({
        id, tenant_id: tenantId, project_id: null, resource_type: resourceType, resource_id: resourceId,
        name, category, phase: null, version: 1, file_url: url, storage_backend: 'link', mime_type: LINK_MIME_TYPE,
        size_bytes: null, uploaded_by, uploaded_at, description: null, indice: 'A', doc_statut: 'en_cours', validation_status: 'pending',
      });
      if (error) throw error;
      logActivity(tenantId, req.user.id, uploaded_by, `Ajout du lien "${name}"`, name, id, 'document', 'Documents');
      res.status(201).json({ id, name, file_url: url, mime_type: LINK_MIME_TYPE, uploaded_at });
    } catch (e: any) { console.error(e); res.status(e.status || 500).json({ error: "Failed to add link" }); }
  });

  // admin/manager/pm only — any authenticated tenant member (including the
  // base 'user' role) could previously delete any document (security audit
  // finding); there's no per-document ownership/project-membership model
  // yet to check against, so this is the narrowest fix available today.
  const requireDeleteRole = async (req: any, res: any, next: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data: doc } = await supabaseAdmin.from('documents').select('resource_type').eq('id', req.params.id).eq('tenant_id', tenantId).maybeSingle();
      // Une pièce de stagiaire se supprime par les rôles qui gèrent les stagiaires, les autres documents par ceux d'avant.
      const roles = doc?.resource_type === RESOURCE_TYPE_STAGIAIRES ? ['admin', 'manager', 'administratif'] : ['admin', 'manager', 'pm'];
      return requireRole(...roles)(req, res, next);
    } catch (e: any) { console.error(e); res.status(500).json({ error: 'Failed to verify role' }); }
  };
  app.delete("/api/documents/:id", requireDeleteRole, async (req: any, res: any) => {
    try {
      const tenantId = req.tenantId as string;
      const { id } = req.params;
      // Fetch all version URLs before deleting DB rows
      const { data: doc } = await supabaseAdmin.from('documents').select('name').eq('id', id).eq('tenant_id', tenantId).maybeSingle();
      const { data: versions } = await supabaseAdmin.from('document_versions').select('file_url').eq('document_id', id).eq('tenant_id', tenantId);
      await supabaseAdmin.from('document_versions').delete().eq('document_id', id).eq('tenant_id', tenantId);
      const { error } = await supabaseAdmin.from('documents').delete().eq('id', id).eq('tenant_id', tenantId);
      if (error) throw error;
      // Delete storage files (best-effort, don't fail if storage cleanup fails).
      // isOwnStorageRef reconnaît les deux formes de référence : un document
      // déposé sur l'espace du cabinet doit y être supprimé aussi, sans quoi il
      // y resterait orphelin, sans plus rien pour le désigner.
      if (versions?.length) {
        for (const v of versions) {
          if (isOwnStorageRef(v.file_url, 'documents')) {
            removeBusinessFile(tenantId, 'documents', v.file_url).catch(() => {});
          }
        }
      }
      const docName = (doc as any)?.name || '';
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, `Suppression du document "${docName}"`, docName, id, 'document', 'Documents');
      res.json({ success: true });
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Failed to delete document" }); }
  });

  app.put("/api/documents/:id", handleDocumentUpload('file'), async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const { name, category, phase, description, indice, emetteur, doc_type, contact_id, contact_name, validation_status, validation_comments } = req.body;
      if (contact_id && !(await assertTenantEntity(supabaseAdmin, 'contacts', contact_id, tenantId))) {
        return res.status(400).json({ error: "Contact introuvable pour ce cabinet." });
      }
      const file = req.file;
      const phaseVal = phase || null;
      if (file) {
        // Derived from the authenticated caller, not the request body — see the
        // same fix on POST /api/documents above.
        const uploaded_by = await getUserName(tenantId, req.user.id, req.user.email);
        // `select('*')` : folder_id n'existe pas sur une instance dont la base n'a pas la migration des dossiers.
        const { data: doc } = await supabaseAdmin.from('documents').select('*').eq('id', id).eq('tenant_id', tenantId).single();
        const newVersion = ((doc as any)?.version || 1) + 1;
        const currentIndice = (doc as any)?.indice || 'A';
        const nextIndice = String.fromCharCode(currentIndice.charCodeAt(0) + 1);
        const existingPhase = phaseVal || (doc as any)?.phase || null;
        const projectId = (doc as any)?.project_id || 'general';
        const phaseSegment = existingPhase ? `${safeSegment(existingPhase)}/` : '';
        // Une nouvelle version rejoint le dossier de sa phase, à côté des
        // précédentes — le « v2- » du chemin Supabase n'a pas d'équivalent ici :
        // les fournisseurs versionnent eux-mêmes un fichier de même nom.
        const stored = await storeBusinessFile({
          tenantId,
          bucket: 'documents',
          // Une nouvelle version rejoint le dossier libre du document, tant que la phase ne change pas.
          folderPath: buildDocumentFolderPath(
            await loadFolderProject((doc as any)?.project_id || null, tenantId), existingPhase,
            (doc as any)?.folder_id && (phaseVal || null) === ((doc as any)?.phase || null)
              ? await loadFolderNames((doc as any).folder_id, tenantId) : [],
          ),
          fileName: file.originalname,
          supabasePath: `${tenantId}/${projectId}/${phaseSegment}${id}/v${newVersion}-${sanitizeFilename(file.originalname)}`,
        }, file.buffer, file.mimetype);
        const file_url = stored.fileUrl;
        const uploaded_at = new Date().toISOString();
        const updateFields: any = { name, category, description, version: newVersion, file_url, storage_backend: stored.storageBackend, uploaded_at, indice: nextIndice, doc_statut: 'en_cours', emetteur: emetteur || null, doc_type: doc_type || null };
        if (phaseVal !== undefined) updateFields.phase = phaseVal;
        // Un dossier libre ne vaut que pour sa phase : changer de phase en déposant une version en sort le document.
        if ((doc as any)?.folder_id && (phaseVal || null) !== ((doc as any)?.phase || null)) updateFields.folder_id = null;
        if (contact_id !== undefined) updateFields.contact_id = contact_id || null;
        if (contact_name !== undefined) updateFields.contact_name = contact_name || null;
        if (validation_status !== undefined) updateFields.validation_status = validation_status;
        if (validation_comments !== undefined) updateFields.validation_comments = validation_comments || null;
        const { error } = await supabaseAdmin.from('documents').update(updateFields).eq('id', id).eq('tenant_id', tenantId);
        if (error) throw error;
        await supabaseAdmin.from('document_versions').insert({ id: crypto.randomUUID(), tenant_id: tenantId, document_id: id, version: newVersion, file_url, storage_backend: stored.storageBackend, uploaded_by, uploaded_at, description, size_bytes: stored.sizeBytes });
      } else {
        const updateFields: any = { name, category, description, emetteur: emetteur || null, doc_type: doc_type || null };
        if (indice !== undefined) updateFields.indice = indice;
        if (phaseVal !== undefined) updateFields.phase = phaseVal;
        // Classement par glisser-déposer : rattacher le document à une autre affaire
        // (ou le détacher avec une chaîne vide). Le fichier ne bouge pas chez le fournisseur.
        if (req.body.project_id !== undefined) {
          const newProjectId = req.body.project_id || null;
          if (newProjectId && !(await assertTenantEntity(supabaseAdmin, 'projects', newProjectId, tenantId))) {
            return res.status(400).json({ error: "Affaire introuvable pour ce cabinet." });
          }
          updateFields.project_id = newProjectId;
          if (newProjectId) { updateFields.resource_type = 'projects'; updateFields.resource_id = newProjectId; }
        }
        if (contact_id !== undefined) updateFields.contact_id = contact_id || null;
        if (contact_name !== undefined) updateFields.contact_name = contact_name || null;
        if (validation_status !== undefined) updateFields.validation_status = validation_status;
        if (validation_comments !== undefined) updateFields.validation_comments = validation_comments || null;

        // Dossier libre sous la phase : choisi explicitement (folder_id, vide pour le retirer), sinon
        // retiré tout seul quand le document change d'affaire ou de phase (un dossier ne vaut que
        // pour son affaire et sa phase). Une instance non migrée n'a pas la colonne : rien n'est écrit.
        {
          const { data: curDoc } = await supabaseAdmin.from('documents').select('*').eq('id', id).eq('tenant_id', tenantId).maybeSingle();
          const current = curDoc as any;
          if (current) {
            const nextProject = 'project_id' in updateFields ? updateFields.project_id : (current.project_id || null);
            const nextPhase = 'phase' in updateFields ? updateFields.phase : (current.phase || null);
            const requested = req.body.folder_id !== undefined ? (req.body.folder_id || null) : undefined;
            if (requested) {
              const resolved = await resolveFolderForDocument(supabaseAdmin, tenantId, requested, nextProject || null, nextPhase || null);
              if (resolved.error || (await blockedFor(tenantId, req.user.id)).has(requested)) return res.status(400).json({ error: resolved.error || 'Dossier introuvable pour ce cabinet.' });
              updateFields.folder_id = requested;
            } else if (requested === null) {
              if (current.folder_id) updateFields.folder_id = null;
            } else if (current.folder_id && ((nextProject || null) !== (current.project_id || null) || (nextPhase || 'Général') !== (current.phase || 'Général'))) {
              updateFields.folder_id = null;
            }
          }
        }

        // Classement : un fichier hébergé sur l'espace du cabinet suit son document dans
        // l'arborescence du drive. Si le fournisseur refuse, rien n'est changé en base
        // (jamais un document rangé ici et stocké là).
        let relocated: { from: string; to: string; fromFolder: string[]; fileName: string } | null = null;
        if (relocateBusinessFile) {
          const { data: current } = await supabaseAdmin.from('documents')
            .select('*').eq('id', id).eq('tenant_id', tenantId).maybeSingle();
          const cur = current as any;
          const targetProject = 'project_id' in updateFields ? updateFields.project_id : (cur?.project_id || null);
          // Le dossier libre fait partie du chemin : changer de dossier déplace le fichier chez le fournisseur,
          // comme changer de phase. (updateFields.folder_id est posé plus haut quand le dossier change.)
          const targetFolder: string | null = 'folder_id' in updateFields ? updateFields.folder_id : (cur?.folder_id || null);
          const moved = cur?.file_url && ((targetProject || null) !== (cur.project_id || null) || (phaseVal || null) !== (cur.phase || null)
            || (targetFolder || null) !== (cur.folder_id || null));
          if (moved) {
            const folderPath = buildDocumentFolderPath(await loadFolderProject(targetProject || null, tenantId), phaseVal, await loadFolderNames(targetFolder, tenantId));
            const fileName = cur.name || name || 'document';
            const newUrl = await relocateBusinessFile(tenantId, cur.file_url, folderPath, fileName);
            if (newUrl && newUrl !== cur.file_url) {
              updateFields.file_url = newUrl;
              relocated = { from: cur.file_url, to: newUrl, fileName, fromFolder: buildDocumentFolderPath(await loadFolderProject(cur.project_id || null, tenantId), cur.phase || null, await loadFolderNames(cur.folder_id, tenantId)) };
            }
          }
        }
        const { error } = await supabaseAdmin.from('documents').update(updateFields).eq('id', id).eq('tenant_id', tenantId);
        if (error) {
          // Le fichier a déjà bougé : on le remet à sa place plutôt que de le laisser orphelin.
          if (relocated && relocateBusinessFile) await relocateBusinessFile(tenantId, relocated.to, relocated.fromFolder, relocated.fileName).catch(() => {});
          throw error;
        }
        if (relocated) {
          // La version courante pointe sur le même fichier : sa référence suit (WebDAV
          // identifie par chemin). Les anciennes versions ne bougent pas.
          await supabaseAdmin.from('document_versions').update({ file_url: relocated.to })
            .eq('tenant_id', tenantId).eq('document_id', id).eq('file_url', relocated.from);
        }
      }
      res.json({ success: true });
    } catch (e: any) { console.error(e); res.status(e.code === 'EXTERNAL_STORAGE_REQUIRED' ? 409 : 500).json({ error: e.code === 'EXTERNAL_STORAGE_REQUIRED' ? e.message : "Failed to update document: " + e.message, ...(e.code === 'EXTERNAL_STORAGE_REQUIRED' ? { code: e.code } : {}) }); }
  });

  app.get("/api/documents/:id/versions", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const { data, error } = await supabaseAdmin.from('document_versions').select('*').eq('tenant_id', tenantId).eq('document_id', id).order('version', { ascending: false });
      if (error) throw error;
      res.json(data);
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Failed to fetch document versions" }); }
  });

  // PATCH statut d'un document
  app.patch("/api/documents/:id/statut", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const { doc_statut, approbateur } = req.body;
      if (!['en_cours', 'approuve', 'perime'].includes(doc_statut)) {
        return res.status(400).json({ error: 'Invalid statut' });
      }
      const updateData: any = { doc_statut };
      if (doc_statut === 'approuve') {
        updateData.approbateur = approbateur || null;
        updateData.date_approbation = new Date().toISOString();
      }
      const { error } = await supabaseAdmin.from('documents').update(updateData).eq('id', id).eq('tenant_id', tenantId);
      if (error) throw error;
      res.json({ success: true });
    } catch (e: any) { console.error(e); res.status(500).json({ error: e.message }); }
  });

  // GET diffusions d'un document
  app.get("/api/documents/:id/diffusions", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const { data, error } = await supabaseAdmin.from('document_diffusions').select('*').eq('tenant_id', tenantId).eq('document_id', id).order('sent_at', { ascending: false });
      if (error) throw error;
      res.json(data || []);
    } catch (e: any) { console.error(e); res.status(500).json({ error: e.message }); }
  });

  // POST diffusion (send to recipient)
  app.post("/api/documents/:id/diffusions", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const { contact_name, contact_email, notes } = req.body;
      if (!contact_name) return res.status(400).json({ error: 'contact_name required' });
      const diffusion = { id: crypto.randomUUID(), tenant_id: tenantId, document_id: id, contact_name, contact_email: contact_email || null, sent_at: new Date().toISOString(), notes: notes || null };
      const { error } = await supabaseAdmin.from('document_diffusions').insert(diffusion);
      if (error) throw error;

      // Envoi réel par e-mail (facultatif) : petit fichier en pièce jointe, gros fichier par lien temporaire. La diffusion
      // reste enregistrée même si l'envoi échoue : la réponse dit ce qui s'est passé.
      let email: { sent: boolean; mode?: 'attachment' | 'link'; via?: string; error?: string } | undefined;
      if (req.body.send === true) {
        try {
          if (!isValidEmailAddress(contact_email)) throw new Error("Cette personne n'a pas d'adresse e-mail valide.");
          const { data: doc } = await supabaseAdmin.from('documents').select('name, file_url, mime_type, size_bytes, indice').eq('id', id).eq('tenant_id', tenantId).maybeSingle();
          if (!doc?.file_url) throw new Error("Ce document n'a pas de fichier à envoyer (lien externe).");
          const [{ data: settings }, { data: profile }] = await Promise.all([
            supabaseAdmin.from('settings').select('agency_name').eq('tenant_id', tenantId).maybeSingle(),
            supabaseAdmin.from('profiles').select('name').eq('id', req.user.id).maybeSingle(),
          ]);
          const file = await prepareDiffusionFile(supabaseAdmin, tenantId, doc);
          const content = diffusionMailContent({ recipient: contact_name, documentName: doc.name, indice: doc.indice, agencyName: settings?.agency_name, senderName: profile?.name, notes, file });
          const sent = await sendDiffusionMail(supabaseAdmin, { tenantId, userId: req.user.id, to: contact_email, ...content, file });
          email = { sent: true, mode: file.kind, via: sent.via };
        } catch (mailError: any) {
          console.error('[POST /api/documents/:id/diffusions] envoi impossible', mailError);
          email = { sent: false, error: mailError?.message || "L'e-mail n'a pas pu être envoyé." };
        }
      }
      res.status(201).json(email ? { ...diffusion, email } : diffusion);
    } catch (e: any) { console.error(e); res.status(500).json({ error: e.message }); }
  });

  // PATCH acknowledge
  app.patch("/api/documents/:id/diffusions/:diffId/acknowledge", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { diffId } = req.params;
      const { error } = await supabaseAdmin.from('document_diffusions').update({ acknowledged_at: new Date().toISOString() }).eq('id', diffId).eq('tenant_id', tenantId);
      if (error) throw error;
      res.json({ success: true });
    } catch (e: any) { console.error(e); res.status(500).json({ error: e.message }); }
  });
}
