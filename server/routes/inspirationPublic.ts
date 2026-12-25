// Références publiques des autres cabinets, et préférence personnelle qui les affiche ou non.
// Seul chemin de lecture entre cabinets : la RLS de `inspiration_items` reste fermée, et `publicView` choisit les
// champs rendus. Ni cabinet, ni affaire, ni auteur, ni chemin de fichier ne sortent d'ici.
import type { Express } from 'express';
import { linkForTenantFile } from '../projectShares/fileAccess';
import { createInspirationStore, httpUrlOf, isVisibilityNotMigrated, VISIBILITY_NOT_MIGRATED } from '../inspirationStore';

const PUBLIC_LIMIT = 500;

interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
}

function publicView(item: any) {
  const sourceUrl = httpUrlOf(item.source_url);
  return {
    id: item.id,
    project_id: null,
    title: item.title,
    caption: item.caption,
    phase: item.phase,
    category: item.category,
    tags: item.tags ?? [],
    // Résolue en URL signée par src/lib/signedStorageUrl.ts, comme une référence de fichier ordinaire.
    file_url: item.file_url ? `/api/inspiration-public/${encodeURIComponent(item.id)}/file` : null,
    source_url: sourceUrl,
    origin_item_id: item.origin_item_id ?? null,
    created_at: item.created_at,
    visibility: 'public',
    shared: true,
  };
}

export function registerInspirationPublicRoutes(app: Express, { supabaseAdmin, getTenantId }: RouteDeps) {
  const { loadPublicItem } = createInspirationStore(supabaseAdmin);

  const listFor = async (tenantId: string) => {
    const { data, error } = await supabaseAdmin.from('inspiration_items').select('*')
      .eq('visibility', 'public')
      .neq('tenant_id', tenantId)
      .order('created_at', { ascending: false })
      .limit(PUBLIC_LIMIT + 1);
    if (error) throw error;
    const rows = data || [];
    return { items: rows.slice(0, PUBLIC_LIMIT).map(publicView), truncated: rows.length > PUBLIC_LIMIT };
  };

  const answer = async (tenantId: string, enabled: boolean) =>
    ({ enabled, ...(enabled ? await listFor(tenantId) : { items: [], truncated: false }) });

  const fail = (res: any, route: string, e: any) => {
    if (isVisibilityNotMigrated(e)) return res.status(503).json(VISIBILITY_NOT_MIGRATED);
    console.error(`[${route}]`, e);
    return res.status(e.status || 500).json({ error: 'Impossible de charger les références publiques.' });
  };

  app.get('/api/inspiration-public', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data, error } = await supabaseAdmin.from('profiles')
        .select('show_public_inspirations').eq('id', req.user.id).maybeSingle();
      if (error) throw error;
      res.json(await answer(tenantId, data?.show_public_inspirations ?? true));
    } catch (e: any) {
      fail(res, 'GET /api/inspiration-public', e);
    }
  });

  app.put('/api/inspiration-public', async (req: any, res: any) => {
    try {
      const enabled = req.body?.enabled;
      if (typeof enabled !== 'boolean') return res.status(400).json({ error: '`enabled` doit être un booléen.' });
      const tenantId = await getTenantId(req.user.id);
      const { error } = await supabaseAdmin.from('profiles')
        .update({ show_public_inspirations: enabled }).eq('id', req.user.id);
      if (error) throw error;
      res.json(await answer(tenantId, enabled));
    } catch (e: any) {
      fail(res, 'PUT /api/inspiration-public', e);
    }
  });

  app.get('/api/inspiration-public/:id/file', async (req: any, res: any) => {
    try {
      await getTenantId(req.user.id);
      const item = await loadPublicItem(req.params.id);
      if (!item?.file_url) return res.status(404).json({ error: 'Image introuvable.' });
      const link = await linkForTenantFile(supabaseAdmin, item.tenant_id, item.file_url);
      if (link.ok === false) return res.status(link.status).json({ error: link.error });
      res.json({ url: link.url, expiresIn: link.expiresIn });
    } catch (e: any) {
      fail(res, 'GET /api/inspiration-public/:id/file', e);
    }
  });
}
