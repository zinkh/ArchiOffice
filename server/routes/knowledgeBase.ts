// « Base de données » du cabinet (mini-Notion) : pages imbriquées, bases à propriétés typées et vues.
// Tables kb_pages, kb_properties et kb_views, supabase/migrate_kb_pages.sql. Une ligne de base est une
// page dont le parent est la base ; ses valeurs sont dans `properties` (clé = id de propriété).
// DELETE met en corbeille ; la suppression définitive est réservée aux rôles admin, manager et pm.
import type { Express } from 'express';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { firstForeignRelation } from '../assertTenantEntity';
import {
  KB_MAX_DEPTH, isKbPropertyType, kbContentToText, kbDepth, kbIsPlainContent, kbTextToContent, kbWouldCycle,
  sanitizeKbOptions, sanitizeKbValue, type KbProperty,
} from '../../src/lib/kb';
import { planKbImport } from '../../src/lib/kbImportPlan';
import { isTagsNotMigrated } from '../inspirationStore';
import { parseTags, tagKey } from '../../src/lib/inspirationTags';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  requireRole: (...roles: string[]) => (req: any, res: any, next: any) => Promise<void>;
}

/** Table absente : instance dont la base n'a pas encore joué la migration. */
export function isMissingKbTable(error: any): boolean {
  const message = String(error?.message || '');
  return error?.code === '42P01' || (/kb_(pages|properties|views)/.test(message) && /does not exist|schema cache/i.test(message));
}

const MIGRATION_MISSING = 'La base de données du cabinet n\'est pas encore disponible sur cette instance (migration kb_pages à appliquer).';
const LIST_COLUMNS = 'id, parent_id, kind, title, icon, position, is_favorite, project_id, updated_at, trashed_at';
const LIST_COLUMNS_WITH_TAGS = `${LIST_COLUMNS}, tags`;
const TAGS_MIGRATION_MISSING = 'Les tags des pages ne sont pas encore disponibles sur cette instance (migration kb_pages_tags à appliquer).';
const MAX_CONTENT_BYTES = 2_000_000;
const KB_LIST_LIMIT = 500;
const SEARCH_LIMIT = 20;
const KB_LIST_TEXT_CHARS = 4_000;

const cleanTitle = (value: unknown): string => (typeof value === 'string' ? value.slice(0, 200) : '');

export function registerKnowledgeBaseRoutes(app: Express, { supabaseAdmin, getTenantId, requireRole }: RouteDeps) {
  const table = (tenantId: string, name: 'kb_pages' | 'kb_properties' | 'kb_views') => tenantScopedFrom(supabaseAdmin, tenantId, name);

  const fail = (res: any, label: string, e: any, message: string) => {
    // Avant le test de table absente, dont le motif reconnaît aussi « column kb_pages.tags does not exist ».
    if (isTagsNotMigrated(e)) return res.status(503).json({ error: TAGS_MIGRATION_MISSING, code: 'KB_TAGS_NOT_MIGRATED' });
    if (isMissingKbTable(e)) return res.status(503).json({ error: MIGRATION_MISSING, code: 'KB_UNAVAILABLE' });
    console.error(label, e);
    return res.status(500).json({ error: message });
  };

  // Base sans migrate_kb_pages_tags.sql : les pages se lisent comme avant, sans le champ `tags`.
  const selectWithTags = async (run: (withTags: boolean) => PromiseLike<any>) => {
    const result = await run(true);
    return isTagsNotMigrated(result.error) ? run(false) : result;
  };

  const loadTree = async (tenantId: string) => {
    const { data, error } = await selectWithTags(withTags =>
      table(tenantId, 'kb_pages').select(withTags ? LIST_COLUMNS_WITH_TAGS : LIST_COLUMNS));
    if (error) throw error;
    return (data || []) as any[];
  };

  /** Tags reçus d'un écran (tableau) ou d'un agent (tableau ou saisie à virgules). `null` les efface tous. */
  const readTags = (raw: unknown): { value?: string[]; error?: string } =>
    raw === null || typeof raw === 'string' || Array.isArray(raw) ? { value: parseTags(raw) } : { error: 'Liste de tags attendue.' };

  const loadProperties = async (tenantId: string, databaseId: string): Promise<KbProperty[]> => {
    const { data, error } = await table(tenantId, 'kb_properties').select('*').eq('database_id', databaseId);
    if (error) throw error;
    return ((data || []) as KbProperty[]).sort((a, b) => a.position - b.position);
  };

  /** Valide un objet `properties` (clé = id de propriété) contre les propriétés de la base parente. */
  const sanitizeRowProperties = async (tenantId: string, databaseId: string, raw: unknown): Promise<{ value?: Record<string, unknown>; error?: string }> => {
    if (raw === undefined) return { value: undefined };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'Valeurs de propriétés invalides.' };
    const properties = await loadProperties(tenantId, databaseId);
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      const property = properties.find(p => p.id === key);
      if (!property || property.type === 'title') return { error: 'Propriété inconnue.' };
      const checked = sanitizeKbValue(property, value);
      if (checked.error) return { error: `${property.name} : ${checked.error}` };
      out[key] = checked.value;
    }
    return { value: out };
  };

  // Liste légère de l'arbre (sans contenu). La corbeille est incluse pour l'écran dédié.
  app.get('/api/kb/tree', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      res.json(await loadTree(tenantId));
    } catch (e: any) {
      if (isMissingKbTable(e)) return res.json([]);
      fail(res, '[GET /api/kb/tree]', e, 'Impossible de lire la base de données.');
    }
  });

  app.get('/api/kb/search', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const q = typeof req.query.q === 'string' ? req.query.q.replace(/[,()\\%_]/g, ' ').trim().slice(0, 100) : '';
      if (q.length < 2) return res.json([]);
      const { data, error } = await table(tenantId, 'kb_pages').select(LIST_COLUMNS)
        .is('trashed_at', null).or(`title.ilike.%${q}%,content_text.ilike.%${q}%`).limit(SEARCH_LIMIT);
      if (error) throw error;
      // Pages dont un tag contient la recherche, sans tenir compte des accents ni de la casse.
      const key = tagKey(q.replace(/^#/, ''));
      const tagged = (await loadTree(tenantId)).filter(p =>
        !p.trashed_at && ((p.tags || []) as string[]).some(tag => tagKey(tag).includes(key)));
      const byId = new Map([...tagged, ...((data || []) as any[])].map(p => [p.id, p]));
      res.json([...byId.values()].slice(0, SEARCH_LIMIT));
    } catch (e: any) {
      if (isMissingKbTable(e)) return res.json([]);
      fail(res, '[GET /api/kb/search]', e, 'Recherche impossible.');
    }
  });

  // Liste des pages hors corbeille, pour les agents IA et le MCP (search_records, get_record : ils lisent la
  // liste de la ressource puis filtrent). Le contenu Tiptap n'y figure pas : `texte` en est le texte brut,
  // coupé au-delà de KB_LIST_TEXT_CHARS (`texte_tronque`), la page entière restant à `GET /pages/:id`.
  app.get('/api/kb/pages', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data, error } = await selectWithTags(withTags => table(tenantId, 'kb_pages')
        .select(`id, parent_id, kind, title, icon, project_id, updated_at, content_text${withTags ? ', tags' : ''}`)
        .is('trashed_at', null).limit(KB_LIST_LIMIT));
      if (error) throw error;
      // Champs choisis un à un : la réponse ne dépend pas de ce que la requête a laissé passer.
      res.json(((data || []) as any[]).map(page => {
        const text = typeof page.content_text === 'string' ? page.content_text : '';
        return {
          id: page.id, parent_id: page.parent_id, kind: page.kind, title: page.title, icon: page.icon,
          project_id: page.project_id, updated_at: page.updated_at,
          ...(page.tags ? { tags: page.tags } : {}),
          texte: text.slice(0, KB_LIST_TEXT_CHARS),
          ...(text.length > KB_LIST_TEXT_CHARS ? { texte_tronque: true } : {}),
        };
      }));
    } catch (e: any) {
      if (isMissingKbTable(e)) return res.json([]);
      fail(res, '[GET /api/kb/pages]', e, 'Impossible de lire les pages.');
    }
  });

  app.get('/api/kb/pages/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data, error } = await table(tenantId, 'kb_pages').select('*').eq('id', req.params.id).maybeSingle();
      if (error) throw error;
      if (!data) return res.status(404).json({ error: 'Page introuvable.' });
      res.json(data);
    } catch (e: any) {
      fail(res, '[GET /api/kb/pages/:id]', e, 'Impossible de lire la page.');
    }
  });

  app.post('/api/kb/pages', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const body = req.body || {};
      const kind = body.kind === 'database' ? 'database' : 'page';
      const parentId: string | null = typeof body.parent_id === 'string' && body.parent_id ? body.parent_id : null;

      const foreign = await firstForeignRelation(supabaseAdmin, tenantId, [
        { table: 'kb_pages', id: parentId, label: 'Page parente' },
        { table: 'projects', id: body.project_id, label: 'Affaire' },
      ]);
      if (foreign) return res.status(400).json({ error: foreign });

      const tree = await loadTree(tenantId);
      let parent: any = null;
      if (parentId) {
        parent = tree.find(p => p.id === parentId);
        if (!parent || parent.trashed_at) return res.status(400).json({ error: 'Page parente introuvable pour ce cabinet.' });
        const depth = kbDepth(parentId, tree);
        if (depth === null || depth >= KB_MAX_DEPTH) return res.status(400).json({ error: `Les pages ne vont pas au-delà de ${KB_MAX_DEPTH} niveaux.` });
      }

      const isRow = parent?.kind === 'database';
      if (kind === 'database' && isRow) return res.status(400).json({ error: 'Une base ne se place pas dans une autre base.' });
      let properties: Record<string, unknown> = {};
      if (isRow && body.properties !== undefined) {
        const checked = await sanitizeRowProperties(tenantId, parentId!, body.properties);
        if (checked.error) return res.status(400).json({ error: checked.error });
        properties = checked.value || {};
      }
      const siblings = tree.filter(p => (p.parent_id || null) === parentId && !p.trashed_at);
      const position = siblings.length ? Math.max(...siblings.map(s => Number(s.position) || 0)) + 1 : 0;

      const tags = body.tags === undefined ? null : readTags(body.tags);
      if (tags?.error) return res.status(400).json({ error: tags.error });

      const id = crypto.randomUUID();
      // `texte` (agents IA) : texte brut converti en paragraphes ; `content` (écran) : document Tiptap tel quel.
      const content = body.content && typeof body.content === 'object'
        ? body.content
        : (typeof body.texte === 'string' && body.texte.trim() ? kbTextToContent(body.texte) : null);
      if (content && JSON.stringify(content).length > MAX_CONTENT_BYTES) return res.status(413).json({ error: 'Contenu trop volumineux.' });
      const { data, error } = await table(tenantId, 'kb_pages').insert({
        id, parent_id: parentId, kind, title: cleanTitle(body.title),
        icon: typeof body.icon === 'string' ? body.icon.slice(0, 16) : null,
        content, content_text: content ? kbContentToText(content) : '', properties, position,
        project_id: typeof body.project_id === 'string' && body.project_id ? body.project_id : null,
        created_by: req.user.id,
        // Absents quand il n'y en a pas : une base sans la colonne crée toujours ses pages.
        ...(tags?.value?.length ? { tags: tags.value } : {}),
      }).select().single();
      if (error) throw error;

      // Une nouvelle base démarre avec sa colonne titre et une vue tableau.
      if (kind === 'database') {
        const { error: propError } = await table(tenantId, 'kb_properties').insert({
          id: crypto.randomUUID(), database_id: id, name: 'Nom', type: 'title', options: [], position: 0,
        });
        if (propError) throw propError;
        const { error: viewError } = await table(tenantId, 'kb_views').insert({
          id: crypto.randomUUID(), database_id: id, name: 'Tableau', type: 'table', config: {}, position: 0,
        });
        if (viewError) throw viewError;
      }
      res.status(201).json(data);
    } catch (e: any) {
      fail(res, '[POST /api/kb/pages]', e, 'Impossible de créer la page.');
    }
  });

  // Enregistrement automatique : seuls les champs présents dans le corps sont modifiés.
  app.put('/api/kb/pages/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const body = req.body || {};
      const { data: current, error: readError } = await table(tenantId, 'kb_pages').select('id, parent_id, kind, content').eq('id', req.params.id).maybeSingle();
      if (readError) throw readError;
      if (!current) return res.status(404).json({ error: 'Page introuvable.' });

      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (body.title !== undefined) patch.title = cleanTitle(body.title);
      if (body.icon !== undefined) patch.icon = typeof body.icon === 'string' && body.icon ? body.icon.slice(0, 16) : null;
      if (body.tags !== undefined) {
        const tags = readTags(body.tags);
        if (tags.error) return res.status(400).json({ error: tags.error });
        patch.tags = tags.value;
      }
      if (body.is_favorite !== undefined) patch.is_favorite = body.is_favorite === true;
      if (body.content !== undefined) {
        if (body.content !== null && typeof body.content !== 'object') return res.status(400).json({ error: 'Contenu invalide.' });
        if (body.content && JSON.stringify(body.content).length > MAX_CONTENT_BYTES) return res.status(413).json({ error: 'Contenu trop volumineux.' });
        patch.content = body.content;
        patch.content_text = body.content ? kbContentToText(body.content) : '';
      }
      // `texte` remplace le contenu par du texte brut, seulement si la page n'en a pas d'enrichi : une page
      // avec titres, tableaux, fichiers ou images ne serait plus qu'un texte plat. L'agent crée alors une page.
      if (body.content === undefined && typeof body.texte === 'string') {
        if (!kbIsPlainContent((current as any).content)) {
          return res.status(409).json({
            error: 'Cette page contient des blocs enrichis (titres, listes, tableaux, fichiers...) : la réécrire en texte brut les ferait disparaître. Ajoutez le texte dans une nouvelle page.',
            code: 'KB_RICH_CONTENT',
          });
        }
        const converted = kbTextToContent(body.texte);
        if (JSON.stringify(converted).length > MAX_CONTENT_BYTES) return res.status(413).json({ error: 'Contenu trop volumineux.' });
        patch.content = converted;
        patch.content_text = kbContentToText(converted);
      }
      if (body.project_id !== undefined) {
        const foreign = await firstForeignRelation(supabaseAdmin, tenantId, [{ table: 'projects', id: body.project_id, label: 'Affaire' }]);
        if (foreign) return res.status(400).json({ error: foreign });
        patch.project_id = body.project_id || null;
      }
      if (body.properties !== undefined) {
        const parent = current.parent_id ? (await loadTree(tenantId)).find(p => p.id === current.parent_id) : null;
        if (parent?.kind !== 'database') return res.status(400).json({ error: 'Cette page n\'est pas une ligne de base de données.' });
        const checked = await sanitizeRowProperties(tenantId, parent.id, body.properties);
        if (checked.error) return res.status(400).json({ error: checked.error });
        // Fusion : seules les clés envoyées changent, les autres valeurs restent.
        const { data: existing } = await table(tenantId, 'kb_pages').select('properties').eq('id', current.id).maybeSingle();
        patch.properties = { ...((existing as any)?.properties || {}), ...(checked.value || {}) };
      }
      const { data, error } = await table(tenantId, 'kb_pages').update(patch).eq('id', current.id).select().single();
      if (error) throw error;
      res.json(data);
    } catch (e: any) {
      fail(res, '[PUT /api/kb/pages/:id]', e, 'Impossible d\'enregistrer la page.');
    }
  });

  app.patch('/api/kb/pages/:id/move', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const body = req.body || {};
      const parentId: string | null = typeof body.parent_id === 'string' && body.parent_id ? body.parent_id : null;
      const tree = await loadTree(tenantId);
      const page = tree.find(p => p.id === req.params.id);
      if (!page) return res.status(404).json({ error: 'Page introuvable.' });
      if (parentId) {
        const parent = tree.find(p => p.id === parentId);
        if (!parent || parent.trashed_at) return res.status(400).json({ error: 'Page parente introuvable pour ce cabinet.' });
        if (kbWouldCycle(page.id, parentId, tree)) return res.status(400).json({ error: 'Une page ne peut pas être placée dans l\'une de ses sous-pages.' });
        if (page.kind === 'database' && parent.kind === 'database') return res.status(400).json({ error: 'Une base ne se place pas dans une autre base.' });
        const depth = kbDepth(parentId, tree);
        if (depth === null || depth >= KB_MAX_DEPTH) return res.status(400).json({ error: `Les pages ne vont pas au-delà de ${KB_MAX_DEPTH} niveaux.` });
      }
      const position = Number.isFinite(Number(body.position)) ? Number(body.position) : Date.now();
      const { data, error } = await table(tenantId, 'kb_pages')
        .update({ parent_id: parentId, position }).eq('id', page.id).select().single();
      if (error) throw error;
      res.json(data);
    } catch (e: any) {
      fail(res, '[PATCH /api/kb/pages/:id/move]', e, 'Impossible de déplacer la page.');
    }
  });

  // Corbeille : la page et ses sous-pages disparaissent de l'arbre sans être effacées.
  const setTrashed = async (tenantId: string, id: string, trashedAt: string | null) => {
    const tree = await loadTree(tenantId);
    if (!tree.some(p => p.id === id)) return false;
    const ids = new Set<string>([id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const p of tree) if (p.parent_id && ids.has(p.parent_id) && !ids.has(p.id)) { ids.add(p.id); grew = true; }
    }
    const { error } = await table(tenantId, 'kb_pages').update({ trashed_at: trashedAt }).in('id', Array.from(ids));
    if (error) throw error;
    return true;
  };

  app.delete('/api/kb/pages/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await setTrashed(tenantId, req.params.id, new Date().toISOString()))) return res.status(404).json({ error: 'Page introuvable.' });
      res.json({ success: true });
    } catch (e: any) {
      fail(res, '[DELETE /api/kb/pages/:id]', e, 'Impossible de mettre la page à la corbeille.');
    }
  });

  app.post('/api/kb/pages/:id/restore', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await setTrashed(tenantId, req.params.id, null))) return res.status(404).json({ error: 'Page introuvable.' });
      res.json({ success: true });
    } catch (e: any) {
      fail(res, '[POST /api/kb/pages/:id/restore]', e, 'Impossible de restaurer la page.');
    }
  });

  app.delete('/api/kb/pages/:id/permanent', requireRole('admin', 'manager', 'pm'), async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data: page, error: readError } = await table(tenantId, 'kb_pages').select('id, trashed_at').eq('id', req.params.id).maybeSingle();
      if (readError) throw readError;
      if (!page) return res.status(404).json({ error: 'Page introuvable.' });
      if (!(page as any).trashed_at) return res.status(409).json({ error: 'Mettez d\'abord la page à la corbeille.', code: 'KB_NOT_TRASHED' });
      const { error } = await table(tenantId, 'kb_pages').delete().eq('id', req.params.id);
      if (error) throw error;
      res.json({ success: true });
    } catch (e: any) {
      fail(res, '[DELETE /api/kb/pages/:id/permanent]', e, 'Impossible de supprimer la page.');
    }
  });

  // ─── Propriétés d'une base ────────────────────────────────────────────────
  const requireDatabase = async (tenantId: string, id: string) => {
    const { data, error } = await table(tenantId, 'kb_pages').select('id, kind').eq('id', id).maybeSingle();
    if (error) throw error;
    return (data as any)?.kind === 'database' ? (data as any) : null;
  };

  app.get('/api/kb/databases/:id/properties', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await requireDatabase(tenantId, req.params.id))) return res.status(404).json({ error: 'Base de données introuvable.' });
      res.json(await loadProperties(tenantId, req.params.id));
    } catch (e: any) {
      fail(res, '[GET /api/kb/databases/:id/properties]', e, 'Impossible de lire les propriétés.');
    }
  });

  // Lignes d'une base avec leurs valeurs de colonnes (l'arbre, lui, n'en porte pas).
  app.get('/api/kb/databases/:id/rows', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await requireDatabase(tenantId, req.params.id))) return res.status(404).json({ error: 'Base de données introuvable.' });
      const { data, error } = await table(tenantId, 'kb_pages')
        .select('id, parent_id, kind, title, icon, properties, position, is_favorite, project_id, updated_at')
        .eq('parent_id', req.params.id).is('trashed_at', null);
      if (error) throw error;
      res.json(((data || []) as any[]).sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0)));
    } catch (e: any) {
      fail(res, '[GET /api/kb/databases/:id/rows]', e, 'Impossible de lire les lignes.');
    }
  });

  // Import en lot (CSV, classeur, export Notion lus dans le navigateur) : une fiche par ligne. Tout ou rien :
  // les lignes sont validées avant la moindre écriture (planKbImport) ; au moindre refus, 422 et rien n'est créé.
  // `dry_run` rend le même rapport sans écrire (aperçu). Au plus 500 lignes et 30 colonnes par appel.
  app.post('/api/kb/databases/:id/import', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await requireDatabase(tenantId, req.params.id))) return res.status(404).json({ error: 'Base de données introuvable.' });
      const body = req.body || {};
      const existing = await loadProperties(tenantId, req.params.id);
      const plan = planKbImport(body, existing, () => crypto.randomUUID(), { maxContentBytes: MAX_CONTENT_BYTES });
      if (plan.fatal) return res.status(400).json({ error: plan.fatal });

      const summary = {
        properties_created: plan.newProperties.map(p => p.name),
        options_created: plan.optionsCreated,
        errors: plan.errors,
      };
      if (body.dry_run === true) return res.json({ created: 0, would_create: plan.errors.length ? 0 : plan.rows.length, ...summary });
      if (plan.errors.length > 0) {
        return res.status(422).json({ error: 'Des lignes sont refusées : rien n\'a été importé.', code: 'KB_IMPORT_REFUSED', created: 0, ...summary });
      }

      const previousOptions = new Map(plan.optionUpdates.map(update => [update.propertyId, existing.find(p => p.id === update.propertyId)?.options ?? []]));
      const createdPropertyIds: string[] = [];
      const rollback = async () => {
        // Retour arrière au mieux : les colonnes créées disparaissent, les étiquettes ajoutées sont retirées.
        for (const propertyId of createdPropertyIds) await table(tenantId, 'kb_properties').delete().eq('id', propertyId);
        for (const [propertyId, options] of previousOptions) await table(tenantId, 'kb_properties').update({ options }).eq('id', propertyId);
      };

      try {
        const basePosition = existing.length ? Math.max(...existing.map(p => p.position)) + 1 : 0;
        for (const [index, property] of plan.newProperties.entries()) {
          const { error } = await table(tenantId, 'kb_properties').insert({
            id: property.id, database_id: req.params.id, name: property.name, type: property.type, options: property.options, position: basePosition + index,
          });
          if (error) throw error;
          createdPropertyIds.push(property.id);
        }
        for (const update of plan.optionUpdates) {
          const { error } = await table(tenantId, 'kb_properties').update({ options: update.options }).eq('id', update.propertyId);
          if (error) throw error;
        }
        const { data: siblings, error: readError } = await table(tenantId, 'kb_pages').select('position').eq('parent_id', req.params.id);
        if (readError) throw readError;
        const start = (siblings || []).length ? Math.max(...(siblings as any[]).map(s => Number(s.position) || 0)) + 1 : 0;
        const records = plan.rows.map((row, index) => ({
          id: crypto.randomUUID(), parent_id: req.params.id, kind: 'page', title: row.title, icon: null,
          content: row.content, content_text: row.content ? kbContentToText(row.content) : '',
          properties: row.properties, position: start + index, created_by: req.user.id,
        }));
        const { error } = await table(tenantId, 'kb_pages').insert(records);
        if (error) throw error;
      } catch (e) {
        await rollback().catch(() => {});
        throw e;
      }
      res.status(201).json({ created: plan.rows.length, ...summary });
    } catch (e: any) {
      fail(res, '[POST /api/kb/databases/:id/import]', e, 'Impossible d\'importer les lignes.');
    }
  });

  app.post('/api/kb/databases/:id/properties', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await requireDatabase(tenantId, req.params.id))) return res.status(404).json({ error: 'Base de données introuvable.' });
      const body = req.body || {};
      const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
      if (!name) return res.status(400).json({ error: 'Nom de propriété obligatoire.' });
      if (!isKbPropertyType(body.type) || body.type === 'title') return res.status(400).json({ error: 'Type de propriété inconnu.' });
      const existing = await loadProperties(tenantId, req.params.id);
      if (existing.some(p => p.name.toLowerCase() === name.toLowerCase())) return res.status(409).json({ error: 'Une propriété porte déjà ce nom.' });
      const { data, error } = await table(tenantId, 'kb_properties').insert({
        id: crypto.randomUUID(), database_id: req.params.id, name, type: body.type,
        options: sanitizeKbOptions(body.options, () => crypto.randomUUID()),
        position: existing.length ? Math.max(...existing.map(p => p.position)) + 1 : 0,
      }).select().single();
      if (error) throw error;
      res.status(201).json(data);
    } catch (e: any) {
      fail(res, '[POST /api/kb/databases/:id/properties]', e, 'Impossible de créer la propriété.');
    }
  });

  app.put('/api/kb/databases/:id/properties/:propertyId', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const props = await loadProperties(tenantId, req.params.id);
      const property = props.find(p => p.id === req.params.propertyId);
      if (!property) return res.status(404).json({ error: 'Propriété introuvable.' });
      const body = req.body || {};
      const patch: Record<string, unknown> = {};
      if (body.name !== undefined) {
        const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
        if (!name) return res.status(400).json({ error: 'Nom de propriété obligatoire.' });
        if (props.some(p => p.id !== property.id && p.name.toLowerCase() === name.toLowerCase())) return res.status(409).json({ error: 'Une propriété porte déjà ce nom.' });
        patch.name = name;
      }
      if (body.options !== undefined) {
        if (property.type !== 'select' && property.type !== 'multi_select') return res.status(400).json({ error: 'Cette propriété n\'a pas d\'options.' });
        patch.options = sanitizeKbOptions(body.options, () => crypto.randomUUID());
      }
      if (body.position !== undefined && Number.isFinite(Number(body.position))) patch.position = Number(body.position);
      if (body.width !== undefined) patch.width = Number.isFinite(Number(body.width)) ? Math.min(800, Math.max(60, Math.round(Number(body.width)))) : null;
      const { data, error } = await table(tenantId, 'kb_properties').update(patch).eq('id', property.id).select().single();
      if (error) throw error;
      res.json(data);
    } catch (e: any) {
      fail(res, '[PUT /api/kb/databases/:id/properties/:propertyId]', e, 'Impossible de modifier la propriété.');
    }
  });

  app.delete('/api/kb/databases/:id/properties/:propertyId', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const props = await loadProperties(tenantId, req.params.id);
      const property = props.find(p => p.id === req.params.propertyId);
      if (!property) return res.status(404).json({ error: 'Propriété introuvable.' });
      if (property.type === 'title') return res.status(400).json({ error: 'La colonne titre ne se supprime pas.' });
      const { error } = await table(tenantId, 'kb_properties').delete().eq('id', property.id);
      if (error) throw error;
      res.json({ success: true });
    } catch (e: any) {
      fail(res, '[DELETE /api/kb/databases/:id/properties/:propertyId]', e, 'Impossible de supprimer la propriété.');
    }
  });

  // ─── Vues enregistrées ────────────────────────────────────────────────────
  app.get('/api/kb/databases/:id/views', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await requireDatabase(tenantId, req.params.id))) return res.status(404).json({ error: 'Base de données introuvable.' });
      const { data, error } = await table(tenantId, 'kb_views').select('*').eq('database_id', req.params.id);
      if (error) throw error;
      res.json(((data || []) as any[]).sort((a, b) => a.position - b.position));
    } catch (e: any) {
      fail(res, '[GET /api/kb/databases/:id/views]', e, 'Impossible de lire les vues.');
    }
  });

  app.put('/api/kb/databases/:id/views/:viewId', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const body = req.body || {};
      const { data: view, error: readError } = await table(tenantId, 'kb_views').select('id').eq('id', req.params.viewId).eq('database_id', req.params.id).maybeSingle();
      if (readError) throw readError;
      if (!view) return res.status(404).json({ error: 'Vue introuvable.' });
      const patch: Record<string, unknown> = {};
      if (body.name !== undefined) {
        const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
        if (!name) return res.status(400).json({ error: 'Nom de vue obligatoire.' });
        patch.name = name;
      }
      if (body.config !== undefined) {
        if (!body.config || typeof body.config !== 'object' || Array.isArray(body.config) || JSON.stringify(body.config).length > 50_000) {
          return res.status(400).json({ error: 'Configuration de vue invalide.' });
        }
        patch.config = body.config;
      }
      const { data, error } = await table(tenantId, 'kb_views').update(patch).eq('id', req.params.viewId).select().single();
      if (error) throw error;
      res.json(data);
    } catch (e: any) {
      fail(res, '[PUT /api/kb/databases/:id/views/:viewId]', e, 'Impossible d\'enregistrer la vue.');
    }
  });
}
