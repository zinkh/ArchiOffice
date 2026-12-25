// Catalogue d'inspirations du cabinet : toutes les références, celles des affaires et celles ajoutées sans
// affaire, plus la reprise d'une référence dans une autre affaire.
import type { Express } from 'express';
import { sanitizeFilename } from '../sanitizeFilename';
import { assertTenantEntity } from '../assertTenantEntity';
import { lireFichierStocke } from '../doe/storage';
import { buildInspirationFolderPath } from '../externalStorage/businessFolderPath';
import { isOwnStorageRef, parseExternalRef } from '../externalStorage/externalRef';
import { parseStorageRef } from '../storagePaths';
import {
  CATALOGUE_NOT_MIGRATED, cleanText, createInspirationStore, isCatalogueNotMigrated, isTagsNotMigrated, phaseOf,
} from '../inspirationStore';
import { countTags } from '../../src/lib/inspirationTags';
import type { RouteDeps } from './inspirations';

/** Les plus récentes d'abord ; au-delà, la réponse signale qu'elle est tronquée. */
const CATALOGUE_LIMIT = 1000;
const MAX_COPY_BYTES = 50 * 1024 * 1024;
const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', heic: 'image/heic',
};

/** Nom du fichier copié : le titre actuel de la référence, avec l'extension du fichier d'origine. */
function copiedFileName(item: { title?: string | null; file_url: string }): { fileName: string; mimetype: string } {
  const stored = parseExternalRef(item.file_url)?.fileName ?? parseStorageRef(item.file_url)?.path ?? '';
  const extension = (/\.([a-z0-9]{2,5})$/i.exec(stored)?.[1] || 'jpg').toLowerCase();
  const base = (item.title || 'inspiration').replace(/\.[a-z0-9]{2,5}$/i, '').trim() || 'inspiration';
  return { fileName: `${base}.${extension}`, mimetype: MIME_BY_EXTENSION[extension] || 'application/octet-stream' };
}

export function registerInspirationCatalogueRoutes(
  app: Express,
  { supabaseAdmin, getTenantId, storeBusinessFile, removeBusinessFile }: RouteDeps,
) {
  const { loadProject, loadBoard, loadItem, loadPublicItem, ensurePlacement } = createInspirationStore(supabaseAdmin);

  app.get('/api/inspiration-catalogue', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const [itemsResult, projectsResult] = await Promise.all([
        supabaseAdmin.from('inspiration_items').select('*')
          .eq('tenant_id', tenantId)
          .order('created_at', { ascending: false })
          .limit(CATALOGUE_LIMIT + 1),
        supabaseAdmin.from('projects').select('id, name, project_code').eq('tenant_id', tenantId),
      ]);
      if (itemsResult.error) throw itemsResult.error;
      if (projectsResult.error) throw projectsResult.error;
      const rows = itemsResult.data || [];
      const items = rows.slice(0, CATALOGUE_LIMIT);
      const used = new Set(items.map((item: any) => item.project_id).filter(Boolean));
      res.json({
        items,
        projects: (projectsResult.data || [])
          .filter((project: any) => used.has(project.id))
          .map(({ id, name, project_code }: any) => ({ id, name, project_code })),
        truncated: rows.length > CATALOGUE_LIMIT,
      });
    } catch (e: any) {
      console.error('[GET /api/inspiration-catalogue]', e);
      res.status(e.status || 500).json({ error: e.message || 'Impossible de charger le catalogue.' });
    }
  });

  // Tags déjà posés dans le cabinet, pour les proposer à la saisie (extension navigateur).
  app.get('/api/inspiration-tags', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data, error } = await supabaseAdmin.from('inspiration_items').select('tags')
        .eq('tenant_id', tenantId)
        .order('created_at', { ascending: false })
        .limit(CATALOGUE_LIMIT);
      if (error && !isTagsNotMigrated(error)) throw error;
      res.json({ enabled: !error, tags: countTags(data || []) });
    } catch (e: any) {
      console.error('[GET /api/inspiration-tags]', e);
      res.status(e.status || 500).json({ error: 'Impossible de charger les tags.' });
    }
  });

  // La copie a son propre fichier : supprimer l'original, ou son affaire, ne casse aucune planche.
  app.post('/api/inspiration-items/:id/copy', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const projectId = String(req.body?.project_id || '');
      if (!projectId || !(await assertTenantEntity(supabaseAdmin, 'projects', projectId, tenantId))) {
        return res.status(400).json({ error: 'Projet introuvable pour ce cabinet.' });
      }
      const boardId = cleanText(req.body?.board_id, 100);
      if (boardId) {
        const board = await loadBoard(boardId, tenantId);
        if (!board || board.project_id !== projectId) {
          return res.status(400).json({ error: 'Planche introuvable pour ce projet.' });
        }
      }
      // À défaut d'une référence du cabinet, une référence publique d'un autre : la copie est privée et garde son lien.
      const source = await loadItem(req.params.id, tenantId) ?? await loadPublicItem(req.params.id);
      if (!source) return res.status(404).json({ error: 'Inspiration introuvable.' });

      const place = (itemId: string) => boardId
        ? ensurePlacement(tenantId, projectId, boardId, itemId, cleanText(req.body?.placement_id, 100), Number(req.body?.z_index || 0))
        : null;

      // Déjà dans l'affaire (la même référence, ou une copie de la même origine) : rien à dupliquer.
      const originId = source.origin_item_id || source.id;
      const { data: inProject, error: readError } = await supabaseAdmin.from('inspiration_items')
        .select('*').eq('tenant_id', tenantId).eq('project_id', projectId);
      if (readError) throw readError;
      const already = (inProject || []).find((item: any) => (item.origin_item_id || item.id) === originId);
      if (already) return res.status(200).json({ item: already, placement: await place(already.id) });

      const id = cleanText(req.body?.id, 100) || crypto.randomUUID();
      if (await loadItem(id, tenantId)) {
        return res.status(409).json({ error: 'Identifiant d’inspiration déjà utilisé.' });
      }
      const phase = phaseOf(req.body?.phase || source.phase);
      let fileUrl: string | null = null;
      let storageBackend: string | null = null;
      if (source.file_url) {
        const buffer = await lireFichierStocke(supabaseAdmin, source.tenant_id, source.file_url, MAX_COPY_BYTES);
        if (!buffer) return res.status(502).json({ error: 'L’image d’origine ne peut pas être lue. Réessayez plus tard.' });
        const { fileName, mimetype } = copiedFileName(source);
        const stored = await storeBusinessFile({
          tenantId,
          bucket: 'documents',
          folderPath: buildInspirationFolderPath(await loadProject(projectId, tenantId), phase),
          fileName,
          supabasePath: `${tenantId}/${projectId}/inspiration/${phase}/${id}-${sanitizeFilename(fileName)}`,
        }, buffer, mimetype);
        fileUrl = stored.fileUrl;
        storageBackend = stored.storageBackend;
      }

      const now = new Date().toISOString();
      const { data: item, error } = await supabaseAdmin.from('inspiration_items').insert({
        id, tenant_id: tenantId, project_id: projectId,
        title: source.title, caption: source.caption, phase, category: source.category,
        file_url: fileUrl, source_url: source.source_url, storage_backend: storageBackend,
        ...(source.tags?.length ? { tags: source.tags } : {}),
        origin_item_id: originId, created_by: req.user.id, created_at: now, updated_at: now,
      }).select().single();
      if (error) {
        if (isOwnStorageRef(fileUrl, 'documents')) removeBusinessFile(tenantId, 'documents', fileUrl as string).catch(() => {});
        throw error;
      }
      res.status(201).json({ item, placement: await place(id) });
    } catch (e: any) {
      console.error('[POST /api/inspiration-items/:id/copy]', e);
      if (isCatalogueNotMigrated(e)) return res.status(503).json(CATALOGUE_NOT_MIGRATED);
      res.status(e.status || 500).json({ error: e.message || 'Impossible de reprendre cette référence.' });
    }
  });
}
