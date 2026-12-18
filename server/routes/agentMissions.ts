// Authenticated mission API. All reads/writes are scoped to BOTH tenant and
// mission creator. Approval deliberately reuses POST /api/tasks and its schema.
import type { Express } from 'express';
import { enqueueAgentMission, missionEvent } from '../agentMissions';
import { getAgentMissionSettings, isAgentMissionEnabled } from '../agentMissionSettings';
import { filterStoredReferences, missionSourceLabel } from '../missionScope';
import { createMissionTask, registerAgentMissionActionRoutes } from './agentMissionActions';
import { recordMissionFeedback } from '../mailImportance';

export interface MissionRouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  baseUrl: string;
  requireRole: (...roles: string[]) => (req: any, res: any, next: any) => Promise<void>;
}
export function registerAgentMissionRoutes(app: Express, { supabaseAdmin: db, getTenantId, baseUrl, requireRole }: MissionRouteDeps) {
  async function owned(req: any) {
    const tenantId = await getTenantId(req.user.id);
    const { data, error } = await db.from('agent_missions').select('*')
      .eq('tenant_id', tenantId).eq('created_by', req.user.id)
      .eq('id', req.params.id).maybeSingle();
    if (error) throw error;
    return { tenantId, mission: data };
  }

  // Admin-only preferences: never accept client-supplied tenant IDs or roles.
  app.get('/api/agent-missions/settings', requireRole('admin'), async (req: any, res: any) => {
    try {
      res.json(await getAgentMissionSettings(db, await getTenantId(req.user.id)));
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.patch('/api/agent-missions/settings', requireRole('admin'), async (req: any, res: any) => {
    try {
      const map: Record<string, string> = {
        enabled: 'agent_missions_enabled',
        capture_mail: 'agent_missions_capture_mail',
        capture_mail_review: 'agent_missions_capture_mail_review',
      };
      const payload = req.body || {};
      const keys = Object.keys(payload);
      if (!keys.length || keys.some(key => !(key in map) || typeof payload[key] !== 'boolean')) {
        return res.status(400).json({ error: 'Réglages invalides : booléens attendus.' });
      }
      const tenantId = await getTenantId(req.user.id);
      const patch = Object.fromEntries(keys.map(key => [map[key], payload[key]]));
      const { data, error } = await db.from('tenants').update(patch)
        .eq('id', tenantId).select('id').maybeSingle();
      if (error) throw error;
      if (!data) return res.status(404).json({ error: 'Cabinet introuvable.' });
      res.json(await getAgentMissionSettings(db, tenantId));
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  async function projectLabels(tenantId: string, ids: Array<string | null | undefined>): Promise<Map<string, string>> {
    const wanted = [...new Set(ids.filter((id): id is string => !!id))];
    const out = new Map<string, string>();
    if (!wanted.length) return out;
    const { data, error } = await db.from('projects').select('id,name,project_code')
      .eq('tenant_id', tenantId).in('id', wanted);
    if (error) throw error;
    for (const p of (data || []) as any[]) {
      out.set(p.id, [p.project_code, p.name].map(v => String(v ?? '').trim()).filter(Boolean).join(' '));
    }
    return out;
  }

  // Après /settings (PATCH /:id la masquerait) et avant GET /:id : /options et /dossier-documents ne sont pas des identifiants.
  registerAgentMissionActionRoutes(app, { db, getTenantId, baseUrl });

  app.get('/api/agent-missions', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const columns = 'id,source_type,source_ref,source_excerpt,plan,coordinator_agent_id,delegate_agent_id,project_id,instruction,status,task_proposal,result_text,error_message,created_task_id,created_at,updated_at';
      const { data, error } = await db.from('agent_missions')
        .select(columns)
        .eq('tenant_id', tenantId).eq('created_by', req.user.id)
        .order('created_at', { ascending: false }).limit(100);
      if (error) throw error;
      // Une proposition à valider ne doit jamais sortir de la liste parce que 100 missions plus
      // récentes l'ont repoussée : le bandeau du tableau de bord les compte toutes (`/pending`).
      const recent: any[] = data || [];
      const seen = new Set(recent.map(r => r.id));
      const { data: olderReview, error: reviewError } = await db.from('agent_missions')
        .select(columns)
        .eq('tenant_id', tenantId).eq('created_by', req.user.id).eq('status', 'review')
        .order('created_at', { ascending: false }).limit(100);
      if (reviewError) throw reviewError;
      const extra = ((olderReview || []) as any[]).filter(r => !seen.has(r.id));
      const rows: any[] = [...recent, ...extra]
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      const projects = await projectLabels(tenantId, rows.map(r => r.project_id));
      // La source entière reste dans le détail : la liste n'en garde que l'objet et l'expéditeur.
      const missions = rows.map(({ source_excerpt, plan, ...m }) => {
        const label = missionSourceLabel(source_excerpt);
        return {
          ...m,
          dossier: plan?.dossier || null,
          action_kind: plan?.action?.kind || null,
          source_subject: label.subject,
          source_sender: label.sender,
          project_label: m.project_id ? projects.get(m.project_id) || null : null,
        };
      });
      res.json({ missions, processing_enabled: await isAgentMissionEnabled(db, tenantId) });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Missions qui attendent la validation de la personne : alimente le badge des agents,
  // le bandeau du tableau de bord et le toast. Même périmètre que la liste (cabinet ET
  // demandeur), lecture seule, volontairement légère pour être relue toutes les minutes.
  const PENDING_LIMIT = 50;
  app.get('/api/agent-missions/pending', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data, error } = await db.from('agent_missions')
        .select('id,coordinator_agent_id,project_id,instruction,task_proposal,created_at')
        .eq('tenant_id', tenantId).eq('created_by', req.user.id).eq('status', 'review')
        .order('created_at', { ascending: false }).limit(PENDING_LIMIT);
      if (error) throw error;
      const rows: any[] = data || [];
      const agentIds = [...new Set(rows.map(r => r.coordinator_agent_id).filter(Boolean))];
      const names = new Map<string, string>();
      if (agentIds.length) {
        const { data: agents, error: agentsError } = await db.from('agents')
          .select('id,name').eq('tenant_id', tenantId).in('id', agentIds);
        if (agentsError) throw agentsError;
        for (const a of agents || []) names.set(a.id, a.name);
      }
      res.json({
        review_count: rows.length,
        truncated: rows.length >= PENDING_LIMIT,
        items: rows.map(r => ({
          id: r.id,
          agent_id: r.coordinator_agent_id,
          agent_name: names.get(r.coordinator_agent_id) || null,
          project_id: r.project_id || null,
          instruction: r.instruction,
          task_title: r.task_proposal?.title || null,
          task_priority: r.task_proposal?.priority || null,
          task_due_date: r.task_proposal?.due_date || null,
          created_at: r.created_at,
        })),
      });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.get('/api/agent-missions/:id', async (req: any, res: any) => {
    try {
      const { tenantId, mission } = await owned(req);
      if (!mission) return res.status(404).json({ error: 'Mission introuvable.' });
      const { data, error } = await db.from('agent_mission_events').select('*')
        .eq('tenant_id', tenantId).eq('mission_id', mission.id)
        .order('created_at', { ascending: true });
      if (error) throw error;
      // Les missions enregistrées avant le correctif peuvent citer les documents d'autres
      // affaires : on ne rend que ceux du périmètre de la mission.
      const [ragReferences, specialistReferences, projects] = await Promise.all([
        filterStoredReferences(db, tenantId, mission.project_id, mission.rag_references),
        filterStoredReferences(db, tenantId, mission.project_id, mission.specialist_rag_references),
        projectLabels(tenantId, [mission.project_id]),
      ]);
      const label = missionSourceLabel(mission.source_excerpt);
      res.json({
        ...mission,
        rag_references: ragReferences,
        specialist_rag_references: specialistReferences,
        source_subject: label.subject,
        source_sender: label.sender,
        project_label: mission.project_id ? projects.get(mission.project_id) || null : null,
        events: data || [],
      });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Creating a mission never executes an external action. Document missions
  // use persisted metadata; documents analysed during upload have separately
  // verified extracted text, see server/routes/documents.ts.
  app.post('/api/agent-missions', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await isAgentMissionEnabled(db, tenantId))) return res.status(409).json({ error: 'Missions autonomes désactivées pour ce cabinet.' });
      const agentId = String(req.body?.agent_id || '');
      const { data: agent } = await db.from('agents').select('id').eq('id', agentId)
        .eq('tenant_id', tenantId).eq('is_active', true).maybeSingle();
      if (!agent) return res.status(400).json({ error: 'Agent inexistant ou inactif dans ce cabinet.' });

      const sourceType = req.body?.source_type === 'document' ? 'document' : 'manual';
      let sourceRef: string | null = null;
      let source = String(req.body?.source_excerpt || '').trim();
      let projectId: string | null = req.body?.project_id || null;
      if (sourceType === 'document') {
        sourceRef = String(req.body?.document_id || '');
        const { data: doc } = await db.from('documents')
          .select('id,name,project_id,file_url,mime_type,size_bytes').eq('id', sourceRef)
          .eq('tenant_id', tenantId).neq('resource_type', 'stagiaires').maybeSingle();
        if (!doc) return res.status(404).json({ error: 'Document introuvable dans ce cabinet.' });
        if (!doc.file_url || Number(doc.size_bytes || 0) > 25 * 1024 * 1024) {
          return res.status(422).json({ error: 'Document indisponible ou trop volumineux pour une lecture agentique.' });
        }
        projectId = doc.project_id || null;
        // A document mission must read ACTUAL bytes; file name / metadata
        // cannot support conclusions about contents or citations.
        const { readStorageObject, extractDocumentText, withTextExtractionTimeout } =
          await import('@zinkh/archioffice-agents/server');
        const file = await readStorageObject(db, tenantId, doc.file_url);
        if (!file || file.buffer.length > 25 * 1024 * 1024) {
          return res.status(422).json({ error: 'Contenu du document inaccessible ou trop volumineux.' });
        }
        const parsed = await withTextExtractionTimeout(
          extractDocumentText(doc.name || '', doc.mime_type || file.contentType, file.buffer)
        );
        if (!parsed.text?.trim()) {
          return res.status(422).json({ error: 'Aucun texte exploitable extrait du document ; mission non créée.' });
        }
        source = parsed.text.slice(0, 12000);
      }
      if (projectId) {
        const { data: project } = await db.from('projects').select('id')
          .eq('id', projectId).eq('tenant_id', tenantId).maybeSingle();
        if (!project) return res.status(400).json({ error: 'Affaire introuvable dans ce cabinet.' });
      }
      if (!source || source.length > 12000) return res.status(400).json({ error: 'Source requise (12 000 caractères maximum).' });
      const { mission, created } = await enqueueAgentMission(db, {
        tenantId, userId: req.user.id, agentId, projectId,
        sourceType, sourceRef, sourceExcerpt: source,
        instruction: String(req.body?.instruction || 'Repérer les actions à prévoir et proposer une tâche.'),
      });
      res.status(created ? 201 : 200).json({ mission, created, processing_enabled: true });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.post('/api/agent-missions/:id/cancel', async (req: any, res: any) => {
    try {
      const { tenantId, mission } = await owned(req);
      if (!mission) return res.status(404).json({ error: 'Mission introuvable.' });
      if (!['queued', 'delegated', 'running', 'review', 'failed'].includes(mission.status)) {
        return res.status(409).json({ error: 'Mission non annulable dans cet état.' });
      }
      const { data, error } = await db.from('agent_missions')
        .update({ status: 'cancelled', lease_until: null, updated_at: new Date().toISOString() })
        .eq('id', mission.id).eq('tenant_id', tenantId).eq('created_by', req.user.id)
        .eq('status', mission.status).select('*').maybeSingle();
      if (error) throw error;
      if (!data) return res.status(409).json({ error: 'La mission a changé entre-temps.' });
      await missionEvent(db, data, 'cancelled', 'Annulation par le demandeur.');
      // Une mission de la revue des mails annulée : la proposition était inutile pour cet expéditeur.
      await recordMissionFeedback(db, data, 'dismissed');
      res.json(data);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.post('/api/agent-missions/:id/retry', async (req: any, res: any) => {
    try {
      const { tenantId, mission } = await owned(req);
      if (!mission) return res.status(404).json({ error: 'Mission introuvable.' });
      if (mission.status !== 'failed') return res.status(409).json({ error: 'Seule une mission échouée peut être relancée.' });
      const { data, error } = await db.from('agent_missions').update({
        status: mission.plan ? 'delegated' : 'queued', attempts: 0, error_message: null,
        next_attempt_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      }).eq('id', mission.id).eq('tenant_id', tenantId).eq('created_by', req.user.id)
        .eq('status', 'failed').select('*').maybeSingle();
      if (error) throw error;
      if (!data) return res.status(409).json({ error: 'Mission modifiée entre-temps.' });
      await missionEvent(db, data, 'retry', 'Reprise demandée par le propriétaire.');
      res.json(data);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Durable approval: persist a task UUID BEFORE posting. If a request dies
  // between task creation and mission completion, retry checks that UUID.
  app.post('/api/agent-missions/:id/approve-task', async (req: any, res: any) => {
    try {
      const { tenantId, mission } = await owned(req);
      if (!mission) return res.status(404).json({ error: 'Mission introuvable.' });
      if (mission.status === 'completed' && mission.created_task_id) {
        return res.json({ task_id: mission.created_task_id, already_created: true });
      }
      if (!['review', 'applying'].includes(mission.status) || !mission.task_proposal?.title) {
        return res.status(409).json({ error: 'Aucune tâche en attente de validation.' });
      }
      const taskId = mission.created_task_id || crypto.randomUUID();
      if (mission.status === 'review') {
        const { data: claimed, error: claimError } = await db.from('agent_missions')
          .update({ status: 'applying', created_task_id: taskId, updated_at: new Date().toISOString() })
          .eq('id', mission.id).eq('tenant_id', tenantId).eq('created_by', req.user.id)
          .eq('status', 'review').select('id').maybeSingle();
        if (claimError) throw claimError;
        if (!claimed) return res.status(409).json({ error: 'Validation déjà en cours.' });
      }
      const { data: existing } = await db.from('tasks').select('id')
        .eq('tenant_id', tenantId).eq('id', taskId).maybeSingle();
      let task: any = existing;
      if (!task) {
        const created = await createMissionTask(baseUrl, req, tenantId, mission, taskId, false);
        if (!created.ok) {
          const { data: raced } = await db.from('tasks').select('id')
            .eq('tenant_id', tenantId).eq('id', taskId).maybeSingle();
          if (!raced) {
            await db.from('agent_missions').update({ status: 'review' })
              .eq('id', mission.id).eq('tenant_id', tenantId).eq('status', 'applying');
            return res.status(created.status).json({ error: created.error });
          }
          task = raced;
        } else task = created.task;
      }
      const { data: done, error } = await db.from('agent_missions').update({
        status: 'completed', completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(), created_task_id: taskId,
      }).eq('id', mission.id).eq('tenant_id', tenantId).eq('created_by', req.user.id)
        .eq('status', 'applying').select('*').maybeSingle();
      if (error) throw error;
      if (!done) return res.status(409).json({ error: 'Mission modifiée pendant la validation.' });
      await missionEvent(db, done, 'approved', 'Tâche ' + taskId + ' créée après accord explicite.');
      await recordMissionFeedback(db, done, 'answered');
      res.json({ task_id: taskId, task, mission: done });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });
}
