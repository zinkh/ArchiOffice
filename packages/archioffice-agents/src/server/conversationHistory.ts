// Historique des échanges avec les agents, classé par affaire.
//
// Une conversation reste privée à la personne qui l'a tenue, dans le cabinet actif
// (aucune route ne lit celle d'un autre). La conversation COURANTE d'un agent est celle
// dont `archived_at` est NULL ; « Nouvelle discussion » l'archive au lieu de la supprimer,
// « Reprendre » rouvre une archive (la courante est alors archivée à son tour).
// Voir supabase/migrate_agent_conversation_history.sql.

/** Longueur du titre tiré du premier message, et de l'aperçu de la dernière réponse. */
export const TITLE_MAX = 80;
export const PREVIEW_MAX = 160;
const MAX_LIST = 500;
const MAX_MESSAGES = 500;

/** Une seule ligne, sans retour à la ligne, coupée proprement. */
export function oneLine(text: unknown, max: number): string {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

/** Titre automatique : le début du premier message de la personne. */
export function titleFromMessage(message: unknown): string {
  return oneLine(message, TITLE_MAX) || 'Discussion';
}

/** Colonne absente : instance dont la migration n'est pas encore jouée. */
function isMissingColumn(error: any): boolean {
  const code = String(error?.code || '');
  const msg = String(error?.message || '');
  return code === '42703' || code === 'PGRST204' || /archived_at|project_id|message_count|last_message_preview/.test(msg);
}

/**
 * Conversation courante (non archivée) d'une personne avec un agent. Sur une instance
 * dont la migration n'est pas jouée, repli sur l'ancienne règle (une seule ligne).
 */
export async function findCurrentConversation(db: any, agentId: string, userId: string, tenantId?: string): Promise<any | null> {
  const base = () => {
    let q = db.from('agent_conversations').select('*').eq('agent_id', agentId).eq('user_id', userId);
    if (tenantId) q = q.eq('tenant_id', tenantId);
    return q;
  };
  const { data, error } = await base().is('archived_at', null).maybeSingle();
  if (!error) return data || null;
  if (!isMissingColumn(error)) throw error;
  const legacy = await base().maybeSingle();
  if (legacy.error) throw legacy.error;
  return legacy.data || null;
}

/** Une discussion précise de la personne avec cet agent, courante ou archivée ; null si elle n'est pas à elle. */
export async function findConversationById(db: any, id: string, agentId: string, userId: string, tenantId: string): Promise<any | null> {
  const { data } = await db.from('agent_conversations').select('*')
    .eq('id', id).eq('agent_id', agentId).eq('tenant_id', tenantId).eq('user_id', userId).maybeSingle();
  return data || null;
}

/**
 * Les `limit` DERNIERS messages, dans l'ordre de lecture. (Un tri croissant limité rendrait les
 * premiers : une longue discussion perdait ses réponses récentes au rechargement.) Une question et
 * sa réponse enregistrées ensemble peuvent porter la même date : la question passe alors devant.
 */
export async function readRecentMessages(db: any, conversationId: string, tenantId: string, limit: number): Promise<any[]> {
  const { data, error } = await db.from('agent_messages').select('id, conversation_id, role, content, created_at')
    .eq('conversation_id', conversationId).eq('tenant_id', tenantId)
    .order('created_at', { ascending: false }).limit(limit);
  if (error) throw error;
  const rank = (m: any) => (m.role === 'user' ? 0 : 1);
  return [...(data || [])].sort((a, b) =>
    (new Date(a.created_at).getTime() || 0) - (new Date(b.created_at).getTime() || 0) || rank(a) - rank(b));
}

/** Discussions où un agent travaille encore, annoncées par le client : jamais retirées comme « vides ». */
function activeIdsOf(body: any): Set<string> {
  const ids = Array.isArray(body?.active_ids) ? body.active_ids : [];
  return new Set(ids.filter((id: unknown): id is string => typeof id === 'string').slice(0, 50));
}

type GetTenantId = (userId: string) => Promise<string>;

export function registerConversationHistoryRoutes(app: any, db: any, getTenantId: GetTenantId): void {
  /**
   * Archive la conversation courante d'un agent si elle contient des échanges ; sinon la supprime (vide).
   * Une première question encore en cours de traitement n'a pas de message enregistré : le titre, posé dès
   * son envoi, et `activeIds` évitent de supprimer la discussion sous les pieds de l'agent.
   */
  async function archiveCurrent(conv: any, tenantId: string, userId: string, activeIds: Set<string>): Promise<string | null> {
    if (!conv) return null;
    if ((conv.message_count ?? 0) <= 0 && !conv.title && !activeIds.has(conv.id)) {
      // Aucun échange à garder : une archive vide n'apporterait que du bruit dans la liste.
      const { count } = await db.from('agent_messages').select('id', { count: 'exact', head: true }).eq('conversation_id', conv.id);
      if (!count) {
        await db.from('agent_conversations').delete().eq('id', conv.id).eq('tenant_id', tenantId).eq('user_id', userId);
        return null;
      }
    }
    const { error } = await db.from('agent_conversations')
      .update({ archived_at: new Date().toISOString() })
      .eq('id', conv.id).eq('tenant_id', tenantId).eq('user_id', userId);
    if (error) throw error;
    return conv.id;
  }

  async function ownConversation(id: string, tenantId: string, userId: string): Promise<any | null> {
    const { data } = await db.from('agent_conversations').select('*')
      .eq('id', id).eq('tenant_id', tenantId).eq('user_id', userId).maybeSingle();
    return data || null;
  }

  // POST /api/agents/:id/conversation/new : « Nouvelle discussion » = archiver, puis repartir de zéro.
  app.post('/api/agents/:id/conversation/new', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const conv = await findCurrentConversation(db, req.params.id, req.user.id, tenantId);
      const archivedId = await archiveCurrent(conv, tenantId, req.user.id, activeIdsOf(req.body));
      res.json({ ok: true, archived_id: archivedId });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // GET /api/agent-conversations?project_id=&agent_id=&q=
  //   project_id : un identifiant d'affaire, ou « none » pour les échanges sans affaire.
  app.get('/api/agent-conversations', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { project_id, agent_id } = req.query;
      const q = String(req.query.q || '').trim().slice(0, 100);

      let query = db.from('agent_conversations').select('*').eq('tenant_id', tenantId).eq('user_id', req.user.id);
      if (agent_id) query = query.eq('agent_id', String(agent_id));
      if (project_id === 'none') query = query.is('project_id', null);
      else if (project_id) query = query.eq('project_id', String(project_id));
      const { data: rows, error } = await query.order('updated_at', { ascending: false }).limit(MAX_LIST);
      if (error) throw error;
      let convs: any[] = (rows || []).filter((c: any) => (c.message_count ?? 0) > 0 || c.archived_at || c.title);

      if (q && convs.length > 0) {
        const needle = q.toLowerCase();
        const hit = new Set<string>(convs.filter(c =>
          `${c.title || ''} ${c.last_message_preview || ''}`.toLowerCase().includes(needle)).map(c => c.id));
        const { data: msgs } = await db.from('agent_messages').select('conversation_id')
          .eq('tenant_id', tenantId).in('conversation_id', convs.map(c => c.id)).ilike('content', `%${q}%`).limit(MAX_LIST);
        for (const m of msgs || []) hit.add(m.conversation_id);
        convs = convs.filter(c => hit.has(c.id));
      }

      const agentIds = [...new Set(convs.map(c => c.agent_id))];
      const projectIds = [...new Set(convs.map(c => c.project_id).filter(Boolean))];
      const [agents, projects] = await Promise.all([
        agentIds.length ? db.from('agents').select('id, name, role_title').in('id', agentIds) : { data: [] },
        projectIds.length ? db.from('projects').select('id, name, project_code').eq('tenant_id', tenantId).in('id', projectIds) : { data: [] },
      ]);
      const agentById = new Map<string, any>((agents.data || []).map((a: any) => [a.id, a]));
      const projectById = new Map<string, any>((projects.data || []).map((p: any) => [p.id, p]));

      res.json(convs.map(c => ({
        id: c.id,
        agent_id: c.agent_id,
        agent_name: agentById.get(c.agent_id)?.name ?? null,
        agent_role_title: agentById.get(c.agent_id)?.role_title ?? null,
        project_id: c.project_id ?? null,
        project_name: projectById.get(c.project_id)?.name ?? null,
        project_code: projectById.get(c.project_id)?.project_code ?? null,
        title: c.title || null,
        message_count: c.message_count ?? 0,
        last_message_preview: c.last_message_preview || null,
        archived: !!c.archived_at,
        created_at: c.created_at,
        updated_at: c.updated_at,
      })));
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // GET /api/agent-conversations/:id : l'échange en entier, en lecture seule.
  app.get('/api/agent-conversations/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const conv = await ownConversation(req.params.id, tenantId, req.user.id);
      if (!conv) return res.status(404).json({ error: 'Discussion introuvable.' });
      res.json({ conversation: conv, messages: await readRecentMessages(db, conv.id, tenantId, MAX_MESSAGES) });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // PATCH /api/agent-conversations/:id : classer dans une affaire (null = sans affaire) ou renommer.
  app.patch('/api/agent-conversations/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const conv = await ownConversation(req.params.id, tenantId, req.user.id);
      if (!conv) return res.status(404).json({ error: 'Discussion introuvable.' });
      const body = req.body || {};
      const patch: Record<string, unknown> = {};

      if ('project_id' in body) {
        if (body.project_id === null || body.project_id === '') patch.project_id = null;
        else {
          // projects.id est un TEXT : la vraie vérification est l'appartenance au cabinet.
          const { data: project } = await db.from('projects').select('id')
            .eq('id', String(body.project_id)).eq('tenant_id', tenantId).maybeSingle();
          if (!project) return res.status(400).json({ error: 'Affaire introuvable.' });
          patch.project_id = project.id;
        }
      }
      if ('title' in body) {
        const title = oneLine(body.title, TITLE_MAX);
        if (!title) return res.status(400).json({ error: 'Le titre ne peut pas être vide.' });
        patch.title = title;
      }
      if (Object.keys(patch).length === 0) return res.status(400).json({ error: 'Rien à modifier.' });

      const { data, error } = await db.from('agent_conversations').update(patch)
        .eq('id', conv.id).eq('tenant_id', tenantId).eq('user_id', req.user.id).select().single();
      if (error) throw error;
      res.json(data);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // POST /api/agent-conversations/:id/resume : rouvre une archive comme conversation courante.
  app.post('/api/agent-conversations/:id/resume', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const conv = await ownConversation(req.params.id, tenantId, req.user.id);
      if (!conv) return res.status(404).json({ error: 'Discussion introuvable.' });
      if (conv.archived_at) {
        // La courante d'abord : un seul index unique (agent, personne) pour la conversation non archivée.
        const current = await findCurrentConversation(db, conv.agent_id, req.user.id, tenantId);
        await archiveCurrent(current, tenantId, req.user.id, activeIdsOf(req.body));
        // `updated_at` reste la date du dernier échange : ouvrir une discussion ne la fait pas remonter dans la liste.
        const { error } = await db.from('agent_conversations').update({ archived_at: null })
          .eq('id', conv.id).eq('tenant_id', tenantId).eq('user_id', req.user.id);
        if (error) throw error;
      }
      res.json({ ok: true, agent_id: conv.agent_id, conversation_id: conv.id });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // DELETE /api/agent-conversations/:id : suppression définitive d'UNE discussion (messages compris).
  app.delete('/api/agent-conversations/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const conv = await ownConversation(req.params.id, tenantId, req.user.id);
      if (!conv) return res.json({ ok: true });
      const { error: msgError } = await db.from('agent_messages').delete().eq('conversation_id', conv.id).eq('tenant_id', tenantId);
      if (msgError) throw msgError;
      const { error } = await db.from('agent_conversations').delete().eq('id', conv.id).eq('tenant_id', tenantId).eq('user_id', req.user.id);
      if (error) throw error;
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });
}
