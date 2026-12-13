// Dossiers libres sous les phases d'une affaire (GED). Table document_folders et colonne
// documents.folder_id, supabase/migrate_document_folders.sql. Un dossier est LOGIQUE : le fichier
// suit pourtant son chemin chez le fournisseur : renommer un dossier déplace les fichiers du dossier et de
// ses sous-dossiers (PUT ci-dessous). Voir ROADMAP.md, « Document management (GED) ».
import type { Express } from 'express';
import { tenantScopedFrom } from '../tenantScopedFrom';
import {
  DOCUMENT_PHASES, FOLDER_MAX_DEPTH, folderAndDescendantIds, folderDepth, folderNameKey, folderPath, normalizeFolderName, type DocFolder,
} from '../../src/lib/gedFolders';
import { normalizeFolderTemplate, templatePaths } from '../../src/lib/gedFolderTemplate';
import { blockedFolderIds, canSeeRestrictedFolders } from '../folderRestrictions';
import { buildDocumentFolderPath } from '../externalStorage/businessFolderPath';
import { createDocumentFolderResolver } from '../externalStorage/documentFolders';
import type { RelocateBusinessFile } from '../externalStorage/storeBusinessFile';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  /** Déplace un fichier chez le fournisseur de stockage externe (null : fichier hébergé ailleurs). */
  relocateBusinessFile?: RelocateBusinessFile;
  /** Rôle de l'appelant dans le cabinet : sans lui, les dossiers restreints sont invisibles et intouchables. */
  getSystemRole?: (tenantId: string, userId: string) => Promise<string | null>;
}

/** Table absente : instance dont la base n'a pas encore joué la migration. */
export function isMissingFoldersTable(error: any): boolean {
  const message = String(error?.message || '');
  return error?.code === '42P01' || (/document_folders/.test(message) && /does not exist|schema cache/i.test(message));
}

const MIGRATION_MISSING = 'Les dossiers ne sont pas encore disponibles sur cette instance (migration document_folders à appliquer).';

/**
 * Un dossier peut accueillir un document seulement s'il est de la même affaire et de la même phase.
 * Rend le dossier, ou un message d'erreur. Utilisé par POST et PUT /api/documents.
 */
export async function resolveFolderForDocument(
  supabaseAdmin: any, tenantId: string, folderId: string, projectId: string | null, phase: string | null,
): Promise<{ folder?: DocFolder; error?: string }> {
  const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'document_folders')
    .select('id, project_id, phase, parent_id, name').eq('id', folderId).maybeSingle();
  if (error) return { error: isMissingFoldersTable(error) ? MIGRATION_MISSING : 'Dossier illisible.' };
  const folder = data as DocFolder | null;
  if (!folder) return { error: 'Dossier introuvable pour ce cabinet.' };
  if (!projectId || folder.project_id !== projectId) return { error: 'Ce dossier appartient à une autre affaire.' };
  if (folder.phase !== (phase || 'Général')) return { error: 'Ce dossier appartient à une autre phase.' };
  return { folder };
}

export interface FolderResult { status: number; body: any }
const ok = (body: any, status = 200): FolderResult => ({ status, body });
const fail = (status: number, error: string, code?: string): FolderResult => ({ status, body: code ? { error, code } : { error } });
const UNAVAILABLE = () => fail(503, MIGRATION_MISSING, 'DOCUMENT_FOLDERS_UNAVAILABLE');

/** Création, renommage et suppression d'un dossier libre : partagés par l'API de l'application et par la synchronisation desktop. */
export function createDocumentFolderService({ supabaseAdmin, relocateBusinessFile }: Pick<RouteDeps, 'supabaseAdmin' | 'relocateBusinessFile'>) {
  const { loadFolderProject } = createDocumentFolderResolver(supabaseAdmin);

  const loadAll = async (tenantId: string, projectId?: string): Promise<{ rows?: DocFolder[]; error?: any }> => {
    let query = tenantScopedFrom(supabaseAdmin, tenantId, 'document_folders').select('id, project_id, phase, parent_id, name, restricted');
    if (projectId) query = query.eq('project_id', projectId);
    const { data, error } = await query;
    return error ? { error } : { rows: (data || []) as DocFolder[] };
  };

  async function create(tenantId: string, userId: string, body: any, blocked: ReadonlySet<string> = new Set()): Promise<FolderResult> {
    const { name, error: invalidName } = normalizeFolderName(body.name);
    if (invalidName) return fail(400, invalidName);
    if (!(DOCUMENT_PHASES as readonly string[]).includes(body.phase)) return fail(400, 'Phase inconnue.');
    if (typeof body.project_id !== 'string' || !body.project_id) return fail(400, 'Affaire obligatoire.');

    const { data: project } = await tenantScopedFrom(supabaseAdmin, tenantId, 'projects').select('id').eq('id', body.project_id).maybeSingle();
    if (!project) return fail(404, 'Affaire introuvable.');

    const { rows, error: readError } = await loadAll(tenantId, body.project_id);
    if (readError) {
      if (isMissingFoldersTable(readError)) return UNAVAILABLE();
      throw readError;
    }
    const siblings = rows || [];
    const parentId: string | null = body.parent_id || null;
    if (parentId) {
      const parent = siblings.find(f => f.id === parentId);
      if (!parent || blocked.has(parent.id)) return fail(404, 'Dossier parent introuvable.');
      if (parent.phase !== body.phase) return fail(400, 'Le dossier parent est dans une autre phase.');
      const depth = folderDepth(parentId, siblings);
      if (depth === null || depth >= FOLDER_MAX_DEPTH) return fail(400, `Les dossiers ne vont pas au-delà de ${FOLDER_MAX_DEPTH} niveaux.`);
    }
    const key = folderNameKey(name!);
    if (siblings.some(f => f.phase === body.phase && (f.parent_id || null) === parentId && folderNameKey(f.name) === key)) {
      return fail(409, 'Un dossier de ce nom existe déjà à cet endroit.');
    }

    const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'document_folders')
      .insert({ id: crypto.randomUUID(), project_id: body.project_id, phase: body.phase, parent_id: parentId, name, created_by: userId })
      .select().single();
    if (error) {
      if (error.code === '23505') return fail(409, 'Un dossier de ce nom existe déjà à cet endroit.');
      throw error;
    }
    return ok(data, 201);
  }

  async function rename(tenantId: string, folderId: string, rawName: unknown, blocked: ReadonlySet<string> = new Set()): Promise<FolderResult> {
    const { name, error: invalidName } = normalizeFolderName(rawName);
    if (invalidName) return fail(400, invalidName);
    const { rows, error: readError } = await loadAll(tenantId);
    if (readError) {
      if (isMissingFoldersTable(readError)) return UNAVAILABLE();
      throw readError;
    }
    const folder = (rows || []).find(f => f.id === folderId);
    if (!folder || blocked.has(folder.id)) return fail(404, 'Dossier introuvable.');
    const key = folderNameKey(name!);
    if ((rows || []).some(f => f.id !== folder.id && f.project_id === folder.project_id && f.phase === folder.phase
      && (f.parent_id || null) === (folder.parent_id || null) && folderNameKey(f.name) === key)) {
      return fail(409, 'Un dossier de ce nom existe déjà à cet endroit.');
    }
    // Les fichiers du dossier et de ses sous-dossiers suivent le nouveau nom chez le fournisseur. Tout est
    // déplacé AVANT d'écrire le nouveau nom : si le fournisseur refuse, rien ne change (ni nom, ni fichiers).
    const moved: Array<{ id: string; from: string; to: string; fileName: string; oldPath: string[] }> = [];
    const undoMoves = async () => {
      if (!relocateBusinessFile) return;
      for (const m of [...moved].reverse()) await relocateBusinessFile(tenantId, m.to, m.oldPath, m.fileName).catch(() => {});
    };
    if (relocateBusinessFile) {
      const ids = folderAndDescendantIds(folder.id, rows || []);
      const { data: docs, error: docsError } = await tenantScopedFrom(supabaseAdmin, tenantId, 'documents')
        .select('id, name, phase, folder_id, file_url').eq('project_id', folder.project_id);
      if (docsError) throw docsError;
      const renamed = (rows || []).map(f => (f.id === folder.id ? { ...f, name: name! } : f));
      const project = await loadFolderProject(folder.project_id, tenantId);
      try {
        for (const doc of (docs || []) as any[]) {
          if (!doc.file_url || !doc.folder_id || !ids.has(doc.folder_id)) continue;
          const oldPath = buildDocumentFolderPath(project, doc.phase || null, folderPath(doc.folder_id, rows || []));
          const newPath = buildDocumentFolderPath(project, doc.phase || null, folderPath(doc.folder_id, renamed));
          if (oldPath.join('/') === newPath.join('/')) continue;
          const fileName = doc.name || 'document';
          const to = await relocateBusinessFile(tenantId, doc.file_url, newPath, fileName);
          if (to && to !== doc.file_url) moved.push({ id: doc.id, from: doc.file_url, to, fileName, oldPath });
        }
      } catch (moveError: any) {
        await undoMoves();
        console.error('[renommage de dossier] déplacement refusé', moveError);
        return fail(moveError?.status || 502,
          `${moveError?.message || 'Le fournisseur de stockage a refusé le déplacement.'} Le dossier n'a pas été renommé.`, 'STORAGE_MOVE_FAILED');
      }
    }
    const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'document_folders').update({ name }).eq('id', folder.id);
    if (error) {
      await undoMoves();
      if (error.code === '23505') return fail(409, 'Un dossier de ce nom existe déjà à cet endroit.');
      throw error;
    }
    // Les références suivent : le document, et sa version courante qui pointe sur le même fichier (WebDAV
    // identifie par chemin). Les anciennes versions ne bougent pas.
    for (const m of moved) {
      const { error: urlError } = await supabaseAdmin.from('documents').update({ file_url: m.to }).eq('id', m.id).eq('tenant_id', tenantId);
      if (urlError) console.error('[renommage de dossier] référence du document non mise à jour', m.id, urlError);
      await supabaseAdmin.from('document_versions').update({ file_url: m.to })
        .eq('tenant_id', tenantId).eq('document_id', m.id).eq('file_url', m.from);
    }
    return ok({ ...folder, name });
  }

  // Un dossier non vide ne se supprime pas : ni documents, ni sous-dossiers. Rien n'est jamais déplacé en silence.
  async function remove(tenantId: string, folderId: string, blocked: ReadonlySet<string> = new Set()): Promise<FolderResult> {
    const { rows, error: readError } = await loadAll(tenantId);
    if (readError) {
      if (isMissingFoldersTable(readError)) return UNAVAILABLE();
      throw readError;
    }
    const folder = (rows || []).find(f => f.id === folderId);
    if (!folder || blocked.has(folder.id)) return fail(404, 'Dossier introuvable.');
    if ((rows || []).some(f => f.parent_id === folder.id)) {
      return fail(409, 'Ce dossier contient des sous-dossiers : videz-le avant de le supprimer.', 'FOLDER_NOT_EMPTY');
    }
    const { data: docs, error: docsError } = await tenantScopedFrom(supabaseAdmin, tenantId, 'documents').select('id').eq('folder_id', folder.id).limit(1);
    if (docsError) throw docsError;
    if ((docs || []).length > 0) {
      return fail(409, 'Ce dossier contient des documents : déplacez-les avant de le supprimer.', 'FOLDER_NOT_EMPTY');
    }
    const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'document_folders').delete().eq('id', folder.id);
    if (error) throw error;
    return ok({ success: true });
  }

  /** Restreint ou rouvre l'accès à un dossier (et à ce qu'il contient). Le rôle est vérifié par l'appelant. */
  async function setRestricted(tenantId: string, folderId: string, restricted: boolean): Promise<FolderResult> {
    const { rows, error: readError } = await loadAll(tenantId);
    if (readError) {
      if (isMissingFoldersTable(readError)) return UNAVAILABLE();
      throw readError;
    }
    const folder = (rows || []).find(f => f.id === folderId);
    if (!folder) return fail(404, 'Dossier introuvable.');
    const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'document_folders').update({ restricted }).eq('id', folder.id);
    if (error) {
      if (/restricted/.test(String(error.message || ''))) return fail(503, MIGRATION_MISSING, 'DOCUMENT_FOLDERS_UNAVAILABLE');
      throw error;
    }
    return ok({ ...folder, restricted });
  }

  /** Crée les dossiers du modèle du cabinet qui manquent encore sur l'affaire. Idempotent, ne supprime ni ne déplace rien. */
  async function applyTemplate(tenantId: string, userId: string, projectId: string, onlyPhase?: string): Promise<FolderResult> {
    const { data: project } = await tenantScopedFrom(supabaseAdmin, tenantId, 'projects').select('id').eq('id', projectId).maybeSingle();
    if (!project) return fail(404, 'Affaire introuvable.');
    const { data: settings, error: settingsError } = await supabaseAdmin.from('settings').select('ged_folder_template').eq('tenant_id', tenantId).maybeSingle();
    if (settingsError && !/ged_folder_template/.test(String(settingsError.message || ''))) throw settingsError;
    const template = normalizeFolderTemplate(settings?.ged_folder_template);
    const phases = Object.keys(template).filter(ph => !onlyPhase || ph === onlyPhase);
    if (phases.length === 0) return fail(409, "Aucun modèle de dossiers n'est défini pour le cabinet (Paramètres, Documents).", 'NO_FOLDER_TEMPLATE');
    const { rows, error: readError } = await loadAll(tenantId, projectId);
    if (readError) {
      if (isMissingFoldersTable(readError)) return UNAVAILABLE();
      throw readError;
    }
    const known = new Map<string, string>(); // « phase|parent|clé du nom » -> id
    for (const f of rows || []) known.set(`${f.phase}|${f.parent_id || ''}|${folderNameKey(f.name)}`, f.id);
    let created = 0;
    for (const phase of phases) {
      for (const segments of templatePaths(template, phase)) {
        let parent = '';
        for (let depth = 0; depth < segments.length; depth += 1) {
          const key = `${phase}|${parent}|${folderNameKey(segments[depth])}`;
          let id = known.get(key);
          if (!id) {
            const r = await create(tenantId, userId, { name: segments[depth], phase, project_id: projectId, parent_id: parent || undefined });
            if (r.status >= 400) return r;
            id = r.body.id as string;
            known.set(key, id);
            created += 1;
          }
          parent = id;
        }
      }
    }
    return ok({ created });
  }

  return { loadAll, create, rename, remove, setRestricted, applyTemplate };
}

export function registerDocumentFolderRoutes(app: Express, { supabaseAdmin, getTenantId, relocateBusinessFile, getSystemRole }: RouteDeps) {
  const service = createDocumentFolderService({ supabaseAdmin, relocateBusinessFile });
  const roleOf = async (tenantId: string, userId: string) => (getSystemRole ? getSystemRole(tenantId, userId) : null);
  const blockedFor = async (tenantId: string, userId: string) => blockedFolderIds(supabaseAdmin, tenantId, await roleOf(tenantId, userId));

  app.get('/api/document-folders', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const projectId = typeof req.query.project_id === 'string' ? req.query.project_id : undefined;
      const { rows, error } = await service.loadAll(tenantId, projectId);
      if (error) {
        if (isMissingFoldersTable(error)) return res.json([]);
        throw error;
      }
      const blocked = await blockedFor(tenantId, req.user.id);
      res.json((rows || []).filter(f => !blocked.has(f.id)));
    } catch (e: any) {
      console.error('[GET /api/document-folders]', e);
      res.status(500).json({ error: 'Impossible de lire les dossiers.' });
    }
  });

  app.post('/api/document-folders', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const r = await service.create(tenantId, req.user.id, req.body || {}, await blockedFor(tenantId, req.user.id));
      res.status(r.status).json(r.body);
    } catch (e: any) {
      console.error('[POST /api/document-folders]', e);
      res.status(500).json({ error: 'Impossible de créer le dossier.' });
    }
  });

  app.post('/api/projects/:id/document-folders/apply-template', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const phase = typeof (req.body || {}).phase === 'string' ? req.body.phase : undefined;
      const r = await service.applyTemplate(tenantId, req.user.id, req.params.id, phase);
      res.status(r.status).json(r.body);
    } catch (e: any) {
      console.error('[POST /api/projects/:id/document-folders/apply-template]', e);
      res.status(500).json({ error: "Impossible d'appliquer le modèle de dossiers." });
    }
  });

  app.put('/api/document-folders/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const r = await service.rename(tenantId, req.params.id, (req.body || {}).name, await blockedFor(tenantId, req.user.id));
      res.status(r.status).json(r.body);
    } catch (e: any) {
      console.error('[PUT /api/document-folders/:id]', e);
      res.status(500).json({ error: 'Impossible de renommer le dossier.' });
    }
  });

  // Restreindre un dossier : réservé aux rôles de direction (admin, manager, chef de projet).
  app.put('/api/document-folders/:id/restricted', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!canSeeRestrictedFolders(await roleOf(tenantId, req.user.id))) {
        return res.status(403).json({ error: "Seuls le gérant, les managers et les chefs de projet gèrent l'accès des dossiers.", code: 'FORBIDDEN' });
      }
      if (typeof (req.body || {}).restricted !== 'boolean') return res.status(400).json({ error: 'Valeur « restricted » attendue (vrai ou faux).' });
      const r = await service.setRestricted(tenantId, req.params.id, req.body.restricted);
      res.status(r.status).json(r.body);
    } catch (e: any) {
      console.error('[PUT /api/document-folders/:id/restricted]', e);
      res.status(500).json({ error: "Impossible de modifier l'accès du dossier." });
    }
  });

  app.delete('/api/document-folders/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const r = await service.remove(tenantId, req.params.id, await blockedFor(tenantId, req.user.id));
      res.status(r.status).json(r.body);
    } catch (e: any) {
      console.error('[DELETE /api/document-folders/:id]', e);
      res.status(500).json({ error: 'Impossible de supprimer le dossier.' });
    }
  });
}
