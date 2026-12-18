// Correction d'une mission avant validation, et exécution de l'action proposée.
//
// Correction : la personne rectifie la tâche (titre, description, priorité, échéance,
// attribution), le dossier (affaire, proposition, appel d'offres) et le mail proposé.
// Exécution : seule une personne, d'un clic, fait partir le mail depuis SA boîte ;
// l'agent n'envoie jamais rien lui-même. Le mail part au plus une fois (plan.execution).
import type { Express } from 'express';
import { missionEventAfterAction } from '../agentMissions';
import { recordMissionFeedback } from '../mailImportance';
import {
  DOSSIER_LABEL, type DossierRef, type DossierType, dossierDocuments, missionTeam, scoreDossier,
} from '../missionDossier';

interface Deps {
  db: any;
  getTenantId: (userId: string) => Promise<string>;
  baseUrl: string;
}

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
const MAX_ATTACHMENTS_BYTES = 25 * 1024 * 1024;
const clean = (v: unknown) => String(v ?? '').trim();
/** Pièces jamais jointes à un mail : réservées aux agents ou aux stagiaires. */
const HIDDEN_RESOURCE_TYPES = ['agents', 'stagiaires'];

/** Libellé et existence d'un dossier du cabinet. */
export async function loadDossier(db: any, tenantId: string, type: DossierType, id: string): Promise<DossierRef | null> {
  const table = type === 'project' ? 'projects' : type === 'proposal' ? 'proposals' : 'tenders';
  const cols = type === 'project' ? 'id,name,project_code' : type === 'proposal' ? 'id,title,reference' : 'id,title';
  const { data } = await db.from(table).select(cols).eq('tenant_id', tenantId).eq('id', id).maybeSingle();
  if (!data) return null;
  const label = type === 'project'
    ? [clean(data.project_code), clean(data.name)].filter(Boolean).join(' ')
    : type === 'proposal' ? [clean(data.reference), clean(data.title)].filter(Boolean).join(' ') : clean(data.title);
  return { type, id: String(data.id), label };
}

/** Crée la tâche de la mission par POST /api/tasks (mêmes validations que l'écran des tâches). */
export async function createMissionTask(
  baseUrl: string, req: any, tenantId: string, mission: any, taskId: string, done: boolean,
): Promise<{ ok: true; task: any } | { ok: false; status: number; error: string }> {
  const proposal = mission.task_proposal || {};
  const today = new Date().toISOString().slice(0, 10);
  const due = proposal.due_date || null;
  const response = await fetch(baseUrl + '/api/tasks', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: req.headers.authorization || '',
      'X-Tenant-Id': req.activeTenantId || tenantId,
    },
    body: JSON.stringify({
      id: taskId,
      title: proposal.title,
      description: (proposal.description || '') + (proposal.evidence ? '\n\nSource vérifiée : ' + proposal.evidence : ''),
      project_id: mission.project_id,
      assignee_id: proposal.assignee_id || null,
      start_date: today, end_date: due && due >= today ? due : today,
      due_date: due, status: done ? 'done' : 'todo', priority: proposal.priority || 'normal',
      ...(done ? { progress: 100 } : {}),
    }),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) return { ok: false, status: response.status, error: json.error || 'Création refusée par la validation des tâches.' };
  return { ok: true, task: json };
}

export function registerAgentMissionActionRoutes(app: Express, { db, getTenantId, baseUrl }: Deps) {
  async function owned(req: any) {
    const tenantId = await getTenantId(req.user.id);
    const { data, error } = await db.from('agent_missions').select('*')
      .eq('tenant_id', tenantId).eq('created_by', req.user.id)
      .eq('id', req.params.id).maybeSingle();
    if (error) throw error;
    return { tenantId, mission: data };
  }

  // Choix proposés à la correction : membres du cabinet et dossiers qui répondent à la recherche.
  app.get('/api/agent-missions/options', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const q = clean(req.query.q).slice(0, 80);
      const team = await missionTeam(db, tenantId, req.user.id, null);
      const dossiers: Array<DossierRef & { score: number }> = [];
      if (q.length >= 2) {
        const [projects, proposals, tenders] = await Promise.all([
          db.from('projects').select('id,name,project_code').eq('tenant_id', tenantId).limit(1000),
          db.from('proposals').select('id,title,reference').eq('tenant_id', tenantId).limit(1000),
          db.from('tenders').select('id,title,archived').eq('tenant_id', tenantId).limit(1000),
        ]);
        const push = (type: DossierType, id: string, label: string, codes: string[]) => {
          const score = scoreDossier(q, codes, label) || (label.toLowerCase().includes(q.toLowerCase()) ? 1 : 0);
          if (score > 0) dossiers.push({ type, id, label, score });
        };
        for (const p of (projects.data || []) as any[]) push('project', String(p.id), [clean(p.project_code), clean(p.name)].filter(Boolean).join(' '), [clean(p.project_code)]);
        for (const p of (proposals.data || []) as any[]) push('proposal', String(p.id), [clean(p.reference), clean(p.title)].filter(Boolean).join(' '), [clean(p.reference)]);
        for (const t of (tenders.data || []) as any[]) if (!t.archived) push('tender', String(t.id), clean(t.title), []);
      }
      const { resolveSenderSignature } = await import('../mailSignature');
      res.json({
        members: team.members.map(m => ({ id: m.id, name: m.name })),
        // Aperçu de la signature ajoutée sous le mail à l'envoi.
        signature: await resolveSenderSignature(db, tenantId, req.user.id).catch(() => ''),
        dossiers: dossiers.sort((a, b) => b.score - a.score).slice(0, 15)
          .map(d => ({ type: d.type, id: d.id, label: d.label, kind: DOSSIER_LABEL[d.type] })),
      });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Documents d'un dossier, pour choisir les pièces jointes du mail.
  app.get('/api/agent-missions/dossier-documents', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const type = clean(req.query.type) as DossierType;
      if (!['project', 'proposal', 'tender'].includes(type)) return res.status(400).json({ error: 'Type de dossier inconnu.' });
      const dossier = await loadDossier(db, tenantId, type, clean(req.query.id));
      if (!dossier) return res.status(404).json({ error: 'Dossier introuvable.' });
      const docs = await dossierDocuments(db, tenantId, [dossier]);
      res.json({ documents: docs.map(d => ({ id: d.id, name: d.name, version: d.version })) });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Recherche d'un document du cabinet par son nom (bibliothèque, autre affaire...),
  // pour joindre au mail une pièce qui n'est pas dans le dossier retenu.
  app.get('/api/agent-missions/document-search', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const q = clean(req.query.q).replace(/[%_,()*\\]/g, ' ').trim().slice(0, 80);
      if (q.length < 2) return res.json({ documents: [] });
      const { data, error } = await db.from('documents')
        .select('id,name,version,resource_type,project_id,mime_type,uploaded_at')
        .eq('tenant_id', tenantId).ilike('name', '%' + q + '%')
        .order('uploaded_at', { ascending: false }).limit(60);
      if (error) throw error;
      const rows = ((data || []) as any[])
        .filter(d => !HIDDEN_RESOURCE_TYPES.includes(d.resource_type) && d.mime_type !== 'text/uri-list')
        .slice(0, 20);
      const projects = new Map<string, string>();
      const ids = [...new Set(rows.map(d => d.project_id).filter(Boolean))];
      if (ids.length) {
        const { data: p } = await db.from('projects').select('id,name,project_code').eq('tenant_id', tenantId).in('id', ids);
        for (const row of (p || []) as any[]) projects.set(String(row.id), [clean(row.project_code), clean(row.name)].filter(Boolean).join(' '));
      }
      res.json({
        documents: rows.map(d => ({
          id: String(d.id), name: clean(d.name), version: d.version ?? null,
          origin: d.resource_type === 'agency_library' ? 'Bibliothèque du cabinet' : (d.project_id ? projects.get(String(d.project_id)) || null : null),
        })),
      });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Correction de la proposition, tant qu'elle attend la validation.
  app.patch('/api/agent-missions/:id', async (req: any, res: any) => {
    try {
      const { tenantId, mission } = await owned(req);
      if (!mission) return res.status(404).json({ error: 'Mission introuvable.' });
      if (mission.status !== 'review') return res.status(409).json({ error: 'Seule une proposition à valider se corrige.' });
      const body = req.body || {};
      const plan = { ...(mission.plan || {}) };
      const task = { ...(mission.task_proposal || {}) };
      let projectId = mission.project_id || null;
      const changed: string[] = [];

      if (body.task && typeof body.task === 'object') {
        const t = body.task;
        if (t.title !== undefined) {
          const title = clean(t.title).slice(0, 180);
          if (!title) return res.status(400).json({ error: 'Le titre de la tâche est requis.' });
          task.title = title; changed.push('titre');
        }
        if (t.description !== undefined) { task.description = clean(t.description).slice(0, 2500); changed.push('description'); }
        if (t.priority !== undefined) {
          if (!PRIORITIES.includes(t.priority)) return res.status(400).json({ error: 'Priorité inconnue.' });
          task.priority = t.priority; changed.push('priorité');
        }
        if (t.due_date !== undefined) {
          const due = clean(t.due_date);
          if (due && !DATE_RE.test(due)) return res.status(400).json({ error: 'Échéance invalide (AAAA-MM-JJ).' });
          task.due_date = due || null; changed.push('échéance');
        }
        if (t.assignee_id !== undefined) {
          const id = clean(t.assignee_id);
          if (id) {
            const team = await missionTeam(db, tenantId, req.user.id, null);
            const member = team.members.find(m => m.id === id);
            if (!member) return res.status(400).json({ error: 'Cette personne ne fait pas partie du cabinet.' });
            task.assignee_id = member.id; task.assignee_name = member.name;
          } else { task.assignee_id = null; task.assignee_name = null; }
          changed.push('attribution');
        }
      }

      if (body.dossier !== undefined) {
        if (body.dossier === null) {
          plan.dossier = null;
        } else {
          const type = clean(body.dossier.type) as DossierType;
          if (!['project', 'proposal', 'tender'].includes(type)) return res.status(400).json({ error: 'Type de dossier inconnu.' });
          const dossier = await loadDossier(db, tenantId, type, clean(body.dossier.id));
          if (!dossier) return res.status(400).json({ error: 'Dossier introuvable dans ce cabinet.' });
          plan.dossier = dossier;
          if (type === 'project') projectId = dossier.id;
        }
        if (!plan.dossier || plan.dossier.type !== 'project') projectId = null;
        changed.push('dossier');
      }

      if (body.action !== undefined) {
        if (body.action === null || body.action?.kind === 'task') {
          plan.action = { kind: 'task', to: null, subject: null, body: null, documents: [] };
        } else {
          const a = body.action;
          const to = clean(a.to).toLowerCase();
          if (to && !EMAIL_RE.test(to)) return res.status(400).json({ error: 'Adresse du destinataire invalide.' });
          const ids: string[] = Array.isArray(a.document_ids) ? [...new Set(a.document_ids.map((x: unknown) => clean(x)))].slice(0, 10) as string[] : [];
          let documents: Array<{ id: string; name: string }> = [];
          if (ids.length) {
            const { data } = await db.from('documents').select('id,name,resource_type')
              .eq('tenant_id', tenantId).in('id', ids);
            documents = ((data || []) as any[])
              .filter(d => !HIDDEN_RESOURCE_TYPES.includes(d.resource_type))
              .map(d => ({ id: String(d.id), name: clean(d.name) }));
            if (documents.length !== ids.length) return res.status(400).json({ error: 'Un document joint est introuvable dans ce cabinet.' });
          }
          plan.action = {
            kind: 'reply_email', to: to || null,
            subject: clean(a.subject).slice(0, 250) || null,
            body: clean(a.body).slice(0, 6000) || null,
            documents,
          };
        }
        changed.push('action');
      }

      if (!changed.length) return res.status(400).json({ error: 'Aucune correction transmise.' });
      const { data, error } = await db.from('agent_missions').update({
        plan, task_proposal: task, project_id: projectId, updated_at: new Date().toISOString(),
      }).eq('id', mission.id).eq('tenant_id', tenantId).eq('created_by', req.user.id)
        .eq('status', 'review').select('*').maybeSingle();
      if (error) throw error;
      if (!data) return res.status(409).json({ error: 'La mission a changé entre-temps.' });
      await missionEventAfterAction(db, data, 'edited', 'Corrigé : ' + [...new Set(changed)].join(', ') + '.');
      res.json({ mission: data });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Exécution : envoi du mail proposé depuis la boîte de la personne, puis tâche close.
  app.post('/api/agent-missions/:id/execute', async (req: any, res: any) => {
    try {
      const { tenantId, mission } = await owned(req);
      if (!mission) return res.status(404).json({ error: 'Mission introuvable.' });
      const action = mission.plan?.action;
      if (mission.status !== 'review' || action?.kind !== 'reply_email') {
        return res.status(409).json({ error: 'Aucune action à exécuter pour cette mission.' });
      }
      if (!action.to || !EMAIL_RE.test(action.to)) return res.status(400).json({ error: 'Choisissez le destinataire du mail avant de l\'envoyer.' });
      if (!clean(action.subject) || !clean(action.body)) return res.status(400).json({ error: 'L\'objet et le texte du mail sont requis.' });

      // Réservation : un double clic ou deux onglets n'envoient pas deux fois.
      const taskId = mission.created_task_id || crypto.randomUUID();
      const { data: claimed, error: claimError } = await db.from('agent_missions')
        .update({ status: 'applying', created_task_id: taskId, updated_at: new Date().toISOString() })
        .eq('id', mission.id).eq('tenant_id', tenantId).eq('created_by', req.user.id)
        .eq('status', 'review').select('*').maybeSingle();
      if (claimError) throw claimError;
      if (!claimed) return res.status(409).json({ error: 'Exécution déjà en cours.' });
      const release = () => db.from('agent_missions').update({ status: 'review' })
        .eq('id', mission.id).eq('tenant_id', tenantId).eq('status', 'applying');

      let execution = claimed.plan?.execution || null;
      if (!execution?.sent_at) {
        try {
          execution = await sendMissionMail(db, tenantId, req.user.id, claimed);
        } catch (e: any) {
          await release();
          return res.status(502).json({ error: e?.message || 'Envoi du mail impossible.' });
        }
        await db.from('agent_missions').update({ plan: { ...claimed.plan, execution } })
          .eq('id', mission.id).eq('tenant_id', tenantId);
        await missionEventAfterAction(db, claimed, 'executed', 'Mail envoyé à ' + action.to +
          (action.documents?.length ? ' avec ' + action.documents.map((d: any) => d.name).join(', ') : '') + '.');
      }

      const created = await createMissionTask(baseUrl, req, tenantId, claimed, taskId, true);
      if (!created.ok) {
        const { data: raced } = await db.from('tasks').select('id').eq('tenant_id', tenantId).eq('id', taskId).maybeSingle();
        if (!raced) {
          await release();
          return res.status(created.status).json({ error: 'Mail envoyé, mais la tâche n\'a pas été créée : ' + created.error });
        }
      }
      const { data: done, error } = await db.from('agent_missions').update({
        status: 'completed', completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(), created_task_id: taskId,
      }).eq('id', mission.id).eq('tenant_id', tenantId).eq('status', 'applying').select('*').maybeSingle();
      if (error) throw error;
      if (done) {
        await missionEventAfterAction(db, done, 'approved', 'Tâche ' + taskId + ' créée et close après exécution.');
        // Réponse envoyée : l'expéditeur compte pour la personne (revue des mails).
        await recordMissionFeedback(db, done, 'answered');
      }
      res.json({ task_id: taskId, mission: done, execution });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });
}

/** Compte d'envoi : la boîte qui a reçu le mail d'origine, sinon la boîte par défaut de la personne. */
async function pickSendingAccount(db: any, tenantId: string, userId: string, sourceRef: string | null) {
  const { tenantScopedFrom } = await import('../tenantScopedFrom');
  const { data } = await tenantScopedFrom(db, tenantId, 'email_connections').select('*').eq('user_id', userId);
  const accounts = (data || []) as any[];
  const origin = /^review:([^:]+):/.exec(sourceRef || '')?.[1]?.toLowerCase();
  return (origin && accounts.find(a => clean(a.external_account_email).toLowerCase() === origin))
    || accounts.find(a => a.is_default) || accounts[0] || null;
}

async function sendMissionMail(db: any, tenantId: string, userId: string, mission: any) {
  const action = mission.plan.action;
  const account = await pickSendingAccount(db, tenantId, userId, mission.source_ref);
  if (!account) throw new Error('Aucune boîte mail connectée : connectez-en une depuis la messagerie.');
  const attachments: { filename: string; content: Buffer; contentType?: string }[] = [];
  let total = 0;
  if (action.documents?.length) {
    const { readStorageObject } = await import('@zinkh/archioffice-agents/server');
    const ids = action.documents.map((d: any) => d.id);
    const { data: docs } = await db.from('documents').select('id,name,file_url,mime_type,resource_type')
      .eq('tenant_id', tenantId).in('id', ids);
    for (const doc of (docs || []) as any[]) {
      if (HIDDEN_RESOURCE_TYPES.includes(doc.resource_type) || !doc.file_url) continue;
      const file = await readStorageObject(db, tenantId, doc.file_url);
      if (!file) throw new Error('Document illisible : ' + doc.name + '.');
      total += file.buffer.length;
      if (total > MAX_ATTACHMENTS_BYTES) throw new Error('Pièces jointes trop lourdes (25 Mo au plus).');
      attachments.push({ filename: doc.name, content: file.buffer, contentType: doc.mime_type || file.contentType });
    }
    if (attachments.length !== ids.length) throw new Error('Un document joint est introuvable.');
  }
  const { sendViaAccount } = await import('../mailSend');
  const { applyMailSignature, resolveSenderSignature } = await import('../mailSignature');
  // Signature de la personne, sinon celle du cabinet servi (jamais celle que l'agent se serait donnée).
  const { text } = applyMailSignature({ text: action.body }, await resolveSenderSignature(db, tenantId, userId));
  const result = await sendViaAccount(db, account, {
    to: action.to, subject: action.subject, text: text ?? action.body, attachments,
  });
  return { sent_at: new Date().toISOString(), message_id: result.id, from: account.external_account_email || null };
}
