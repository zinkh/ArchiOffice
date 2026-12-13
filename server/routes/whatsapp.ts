// Liaison des groupes WhatsApp (passerelle Evolution API) : voir supabase/migrate_whatsapp_groups.sql.
//   - POST /api/whatsapp/webhook/:jeton   appelée par Evolution à chaque message, sans JWT : c'est le jeton
//     secret du cabinet, dans l'adresse, qui authentifie (listée dans AUTH_EXEMPT de server.ts).
//   - /api/whatsapp/connection            créer ou renouveler le jeton du cabinet (admin).
//   - /api/whatsapp/groups                rattacher un groupe (identifiant WhatsApp) à une affaire.
//   - GET /api/projects/:id/whatsapp-messages  le fil archivé d'une affaire.
import { randomBytes, randomUUID } from 'node:crypto';
import type { Express } from 'express';
import {
  hashToken, ingestWhatsAppMessage, parseEvolutionEvent, type IngestDeps, type ParsedWhatsAppMessage,
} from '../whatsappIngest';

export interface WhatsAppRouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  baseUrl: string;
  requireRole: (...roles: string[]) => (req: any, res: any, next: any) => Promise<void>;
  storeBusinessFile: IngestDeps['storeBusinessFile'];
  checkQuota: IngestDeps['checkQuota'];
}

const GROUP_JID_RE = /^[0-9]{5,40}(-[0-9]+)?@g\.us$/;
const MESSAGES_LIMIT = 200;

/** Télécharge un fichier auprès d'Evolution quand l'événement ne le contient pas (réglage de la passerelle). */
function evolutionMediaFetcher(instanceName: string): IngestDeps['fetchMedia'] {
  const url = (process.env.EVOLUTION_API_URL || '').replace(/\/+$/, '');
  const key = process.env.EVOLUTION_API_KEY || '';
  if (!url || !key || !instanceName) return undefined;
  return async (msg: ParsedWhatsAppMessage) => {
    const r = await fetch(`${url}/chat/getBase64FromMediaMessage/${encodeURIComponent(instanceName)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: key },
      body: JSON.stringify({ message: { key: { id: msg.waMessageId } }, convertToMp4: false }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!r.ok) return null;
    const json: any = await r.json();
    return json?.base64 ? { base64: json.base64, mimetype: json.mimetype, fileName: json.fileName } : null;
  };
}

export function registerWhatsAppRoutes(app: Express, deps: WhatsAppRouteDeps): void {
  const { supabaseAdmin: db, getTenantId, baseUrl, requireRole } = deps;

  app.post('/api/whatsapp/webhook/:token', async (req: any, res: any) => {
    // Toujours 200 : un événement non traitable (groupe non rattaché, jeton inconnu) ne doit pas
    // provoquer de réessais en boucle côté passerelle. Les échecs de fichier sont notés sur le message.
    res.status(200).json({ ok: true });
    try {
      const { data: connection } = await db.from('whatsapp_connections').select('*')
        .eq('token_hash', hashToken(String(req.params.token))).maybeSingle();
      if (!connection) return;
      const msg = parseEvolutionEvent(req.body);
      if (!msg) return;
      await ingestWhatsAppMessage({
        db, storeBusinessFile: deps.storeBusinessFile, checkQuota: deps.checkQuota,
        fetchMedia: evolutionMediaFetcher(connection.instance_name),
      }, connection.tenant_id, msg);
      await db.from('whatsapp_connections').update({ last_event_at: new Date().toISOString() }).eq('id', connection.id);
    } catch (e: any) { console.error('[whatsapp] événement non traité', e?.message ?? e); }
  });

  app.get('/api/whatsapp/connection', requireRole('admin', 'manager'), async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data } = await db.from('whatsapp_connections').select('instance_name,created_at,last_event_at').eq('tenant_id', tenantId).maybeSingle();
      res.json({ connected: !!data, instance_name: data?.instance_name ?? null, created_at: data?.created_at ?? null, last_event_at: data?.last_event_at ?? null });
    } catch (e: any) { console.error(e); res.status(500).json({ error: 'Lecture impossible.' }); }
  });

  // Crée la liaison, ou renouvelle le jeton (l'ancien adresse de webhook cesse alors de fonctionner).
  // Le jeton n'est rendu qu'ici : seule son empreinte est conservée.
  app.post('/api/whatsapp/connection', requireRole('admin'), async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (req.body?.accept_risk !== true) {
        return res.status(400).json({ error: "Confirmez avoir compris le risque : la liaison utilise un appareil WhatsApp non officiel.", code: 'RISK_NOT_ACCEPTED' });
      }
      const instanceName = typeof req.body?.instance_name === 'string' ? req.body.instance_name.trim().slice(0, 80) : '';
      const token = randomBytes(24).toString('hex');
      const row = { token_hash: hashToken(token), instance_name: instanceName, created_by: req.user.id };
      const { data: existing } = await db.from('whatsapp_connections').select('id').eq('tenant_id', tenantId).maybeSingle();
      const { error } = existing
        ? await db.from('whatsapp_connections').update(row).eq('id', existing.id)
        : await db.from('whatsapp_connections').insert({ id: randomUUID(), tenant_id: tenantId, ...row });
      if (error) throw error;
      res.status(existing ? 200 : 201).json({ webhook_url: `${baseUrl.replace(/\/+$/, '')}/api/whatsapp/webhook/${token}`, instance_name: instanceName });
    } catch (e: any) { console.error(e); res.status(500).json({ error: 'Création impossible.' }); }
  });

  app.delete('/api/whatsapp/connection', requireRole('admin'), async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      await db.from('whatsapp_connections').delete().eq('tenant_id', tenantId);
      res.json({ success: true });
    } catch (e: any) { console.error(e); res.status(500).json({ error: 'Suppression impossible.' }); }
  });

  app.get('/api/whatsapp/groups', requireRole('admin', 'manager'), async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data, error } = await db.from('whatsapp_groups').select('*').eq('tenant_id', tenantId);
      if (error) throw error;
      res.json(data ?? []);
    } catch (e: any) { console.error(e); res.status(500).json({ error: 'Lecture impossible.' }); }
  });

  app.post('/api/whatsapp/groups', requireRole('admin', 'manager'), async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const jid = typeof req.body?.group_jid === 'string' ? req.body.group_jid.trim() : '';
      const projectId = typeof req.body?.project_id === 'string' ? req.body.project_id.trim() : '';
      const label = typeof req.body?.label === 'string' ? req.body.label.trim().slice(0, 120) : '';
      if (!GROUP_JID_RE.test(jid)) return res.status(400).json({ error: "Identifiant de groupe invalide (attendu : 1203…@g.us)." });
      const { data: project } = await db.from('projects').select('id').eq('tenant_id', tenantId).eq('id', projectId).maybeSingle();
      if (!project) return res.status(400).json({ error: 'Affaire introuvable pour ce cabinet.' });
      const { data: existing } = await db.from('whatsapp_groups').select('id').eq('tenant_id', tenantId).eq('group_jid', jid).maybeSingle();
      if (existing) return res.status(409).json({ error: 'Ce groupe est déjà rattaché à une affaire.' });
      const id = randomUUID();
      const { error } = await db.from('whatsapp_groups').insert({ id, tenant_id: tenantId, project_id: projectId, group_jid: jid, label, enabled: true, created_by: req.user.id });
      if (error) throw error;
      res.status(201).json({ id, group_jid: jid, project_id: projectId, label, enabled: true });
    } catch (e: any) { console.error(e); res.status(500).json({ error: 'Rattachement impossible.' }); }
  });

  app.patch('/api/whatsapp/groups/:id', requireRole('admin', 'manager'), async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (typeof req.body?.enabled !== 'boolean') return res.status(400).json({ error: '« enabled » doit être vrai ou faux.' });
      const { data: group } = await db.from('whatsapp_groups').select('id').eq('tenant_id', tenantId).eq('id', req.params.id).maybeSingle();
      if (!group) return res.status(404).json({ error: 'Groupe introuvable.' });
      await db.from('whatsapp_groups').update({ enabled: req.body.enabled }).eq('id', group.id);
      res.json({ success: true });
    } catch (e: any) { console.error(e); res.status(500).json({ error: 'Mise à jour impossible.' }); }
  });

  app.delete('/api/whatsapp/groups/:id', requireRole('admin', 'manager'), async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data: group } = await db.from('whatsapp_groups').select('id').eq('tenant_id', tenantId).eq('id', req.params.id).maybeSingle();
      if (!group) return res.status(404).json({ error: 'Groupe introuvable.' });
      await db.from('whatsapp_groups').delete().eq('id', group.id);
      res.json({ success: true });
    } catch (e: any) { console.error(e); res.status(500).json({ error: 'Suppression impossible.' }); }
  });

  app.get('/api/projects/:id/whatsapp-messages', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data, error } = await db.from('whatsapp_messages')
        .select('id,author_name,from_me,body,file_name,media_status,media_error,document_id,sent_at')
        .eq('tenant_id', tenantId).eq('project_id', req.params.id).order('sent_at', { ascending: false }).limit(MESSAGES_LIMIT);
      if (error) throw error;
      res.json(data ?? []);
    } catch (e: any) { console.error(e); res.status(500).json({ error: 'Lecture impossible.' }); }
  });
}
