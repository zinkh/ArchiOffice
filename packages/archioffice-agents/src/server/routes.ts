import { SourceCorpus } from './provenance.js';
import { registerConversationHistoryRoutes, findCurrentConversation, findConversationById, readRecentMessages, titleFromMessage, oneLine, PREVIEW_MAX } from './conversationHistory.js';
import express from 'express';
import * as Sentry from '@sentry/node';
import type { AgentRow } from '../types.js';
import { AGENT_DEFAULT_ACTION_SCOPES, capabilitiesFromAgent } from '../types.js';
import { buildAgentSystemPrompt } from './systemPrompts.js';
import { buildAgentContext } from './context.js';
import { parseArtifactFromText, generateArtifact } from './artifacts.js';
import { attachArtifactToRecord } from './documentTools.js';
import { buildRecordUrl } from './recordLinks.js';
import { loadAgencyIdentity } from './agencyIdentity.js';
import { buildAgentTools, executeAgentAction } from './tools.js';
import { resolveLlmProvider, resolveTranscriptionProvider, resolveSpeechProvider, getTenantAiConfig, LlmNotConfiguredError, type LlmMessage, type LlmToolResult } from './llm/index.js';

type GetTenantId = (userId: string) => Promise<string>;
type GetTenantPlan = (tenantId: string) => Promise<{ plan: string; trial_ends_at: string | null; is_expired: boolean }>;
type DeductAiCreditFn = (params: {
  tenantId: string; userId: string;
  agentId: string | null; conversationId: string | null;
  endpointType: 'agent' | 'suggest_articles' | 'transcription' | 'speech';
  // Which model actually ran: the cost per token differs by an order of
  // magnitude between them, so billing can't be computed without it.
  provider: string; model: string;
  inputTokens: number; outputTokens: number;
  /** Jetons d'entrée audio, facturés à leur propre tarif (voir pricing.ts).
   *  Absent sur un appel texte. */
  audioInputTokens?: number;
}) => Promise<{ newBalance: number; costCents: number }>;

/** Reserves a conservative worst-case cost BEFORE the model call runs — the
 *  atomic gate that closes the "N concurrent calls all pass a stale balance
 *  check" race. Returns false when the balance can't cover it; the caller
 *  must 402 without ever invoking the model. */
type ReserveAiCreditFn = (tenantId: string, estimateCents: number) => Promise<boolean>;
/** Reconciles a prior reserveAiCreditFn() call against the real cost once
 *  usage is known — refunds the unused reservation, or charges the (rare)
 *  difference when actual cost exceeds it. Records the usage row. */
type SettleAiCreditFn = (params: {
  tenantId: string; userId: string;
  agentId: string | null; conversationId: string | null;
  endpointType: 'agent' | 'suggest_articles' | 'transcription' | 'speech';
  provider: string; model: string;
  reservedCents: number;
  inputTokens: number; outputTokens: number;
  audioInputTokens?: number;
}) => Promise<{ newBalance: number; costCents: number }>;

interface BillingHelpers {
  deductAiCredit: DeductAiCreditFn;
  reserveAiCredit: ReserveAiCreditFn;
  settleAiCredit: SettleAiCreditFn;
  /** Refunds a reservation in full when the call never completed — no usage
   *  row, no priceEurCents 1-cent floor, just credit the reservation back. */
  refundAiCredit: (tenantId: string, cents: number) => Promise<void>;
  estimateReserveCents: (provider: string, model: string, inputTokens: number, audioInputTokens?: number) => Promise<number>;
  maybeRefreshMonthlyCredits: (tenantId: string, plan: string) => Promise<void>;
  PLAN_AI_MONTHLY_CREDIT_CENTS: Record<string, number>;
  // Base URL the agent action tools call back into (e.g. http://127.0.0.1:PORT)
  // — actions execute through the app's own REST API, forwarding the
  // caller's auth token, so they run through the exact same validation and
  // side effects as a human using the UI.
  baseUrl: string;
}

/** Les types que la route de dictée accepte, alignés sur ce que
 *  MediaRecorder produit selon le navigateur (webm/opus sur Chromium et
 *  Firefox, mp4/aac sur Safari). `express.raw` ne remplit `req.body` que
 *  pour ceux-là ; tout autre type ressort en 400 plutôt qu'en erreur du
 *  fournisseur. */
const TRANSCRIBE_ACCEPTED_TYPES = ['audio/*', 'video/webm', 'video/mp4'];

/** Plafond de la synthèse vocale, en caractères. Un message d'agent dépasse
 *  rarement quelques centaines de mots ; au-delà de ~4000 caractères (le seuil
 *  choisi pour couvrir un compte rendu de chantier détaillé), on lit un
 *  document plutôt qu'une réponse de chat — la synthèse vocale n'est pas
 *  conçue pour ça, et chaque caractère de plus se facture. */
const MAX_SPEECH_CHARS = 4000;

/** Le vocabulaire propre au cabinet, soufflé au moteur de transcription.
 *
 *  Sans lui, les sigles du métier et surtout les noms de projets ressortent
 *  phonétiquement — « le CCTP du projet Villa Martin » devient « le C.C.T.P.
 *  du projet villa martain » — et c'est justement ce que la dictée sert à
 *  nommer. Les sigles sont fixes, les noms de projets viennent du cabinet,
 *  plafonnés parce qu'une liste trop longue dilue l'indication au lieu de
 *  l'affiner. Un échec de lecture ne fait pas échouer la dictée : on
 *  transcrit avec les seuls sigles.
 */
const DOMAIN_VOCABULARY = [
  'CCTP', 'DPGF', 'DQE', 'BPU', 'DCE', 'DOE', 'PLU', 'APS', 'APD', 'ACT', 'VISA',
  'MOE', 'MOA', 'OPC', 'OPR', 'PC', 'DP', 'AO', 'OS', 'SPS',
  'appel d\'offres', 'gros œuvre', 'second œuvre', 'maîtrise d\'œuvre',
  'maîtrise d\'ouvrage', 'ordre de service', 'compte rendu de chantier',
  'réunion de chantier', 'levée de réserves', 'situation de travaux', 'devis', 'facture',
];

async function transcriptionVocabulary(supabaseAdmin: any, tenantId: string): Promise<string[]> {
  try {
    const { data } = await supabaseAdmin.from('projects')
      .select('name').eq('tenant_id', tenantId).limit(40);
    const names = ((data as any) || [])
      .map((p: any) => p?.name)
      .filter((n: any): n is string => typeof n === 'string' && n.trim().length > 0);
    return [...DOMAIN_VOCABULARY, ...names];
  } catch {
    return DOMAIN_VOCABULARY;
  }
}

/** Garde de rôle du serveur hôte (`requireRole` de server.ts), injectée comme pour les missions et le RAG. */
export type RequireRole = (...roles: string[]) => (req: any, res: any, next: any) => unknown;

/**
 * Forme acceptée pour l'affaire ouverte à l'écran. `projects.id` est un TEXT, pas forcément un UUID :
 * on écarte seulement ce qui n'a pas la forme d'un identifiant. La vraie vérification est le filtre
 * par cabinet fait ensuite sur la base.
 */
export function isPlausibleProjectId(value: unknown): value is string {
  return typeof value === 'string' && /^[\w.:-]{1,128}$/.test(value);
}

export function registerAgentRoutes(
  app: any,
  supabaseAdmin: any,
  getTenantId: GetTenantId,
  getTenantPlan: GetTenantPlan,
  billing?: BillingHelpers,
  requireRole?: RequireRole
): void {
  registerConversationHistoryRoutes(app, supabaseAdmin, getTenantId);

  // Valider une proposition d'apprentissage change durablement le prompt de
  // l'agent pour tout le cabinet : réservé aux administrateurs. Sans garde
  // injectée, la route se ferme plutôt que de s'ouvrir à tous.
  const adminOnly = requireRole
    ? requireRole('admin')
    : (_req: any, res: any) => res.status(403).json({ error: 'Vérification du rôle indisponible.' });

  // GET /api/agent-templates
  app.get('/api/agent-templates', async (req: any, res: any) => {
    try {
      const { data, error } = await supabaseAdmin.from('agents').select('*').is('tenant_id', null).eq('is_system_template', true);
      if (error) throw error;
      res.json(data || []);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // GET /api/agents
  app.get('/api/agents', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data, error } = await supabaseAdmin.from('agents').select('*').eq('tenant_id', tenantId).order('created_at', { ascending: true });
      if (error) throw error;
      res.json(data || []);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // POST /api/agents
  app.post('/api/agents', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { slug, name, role_title, avatar_initials, avatar_color, tone, directives, context_scopes, action_scopes, system_prompt_override, from_template_id } = req.body;

      let agentData: any = { tenant_id: tenantId };

      if (from_template_id) {
        const { data: template, error: tErr } = await supabaseAdmin.from('agents').select('*').eq('id', from_template_id).is('tenant_id', null).single();
        if (tErr || !template) return res.status(404).json({ error: 'Template not found' });
        const t = template as any;
        // Le périmètre d'écriture du métier est hérité du template (colonne
        // action_scopes, renseignée par supabase/migrate_add_agent_autonomy.sql,
        // avec AGENT_DEFAULT_ACTION_SCOPES en secours si la base n'a pas encore
        // été migrée) : un agent activé est immédiatement utile, et l'architecte
        // retire ce qu'il ne veut pas depuis /agents/:id.
        //
        // L'accès web (fetch_url comme la recherche web) reste la seule
        // famille de capacités jamais héritée : contrairement aux écritures
        // internes et à la messagerie de l'utilisateur lui-même, elle ouvre
        // l'agent sur des contenus arbitraires (SSRF, injection de prompt) et
        // n'a aucun rapport avec le métier du template.
        const templateActionScopes = (t.action_scopes && t.action_scopes.length > 0)
          ? t.action_scopes
          : (AGENT_DEFAULT_ACTION_SCOPES[t.slug] || []);
        agentData = {
          ...agentData,
          slug: t.slug, name: t.name, role_title: t.role_title,
          avatar_initials: t.avatar_initials, avatar_color: t.avatar_color,
          tone: t.tone, directives: t.directives,
          context_scopes: t.context_scopes,
          action_scopes: templateActionScopes,
          web_fetch_enabled: false,
          mail_enabled: !!t.mail_enabled,
          mail_send_enabled: false,
          // Jamais hérité non plus, comme mail_send_enabled : ouvrir une
          // pièce jointe est un second palier, jamais implicite.
          mail_attachments_enabled: false,
          geo_enabled: !!t.geo_enabled,
          docs_read_enabled: !!t.docs_read_enabled,
          // Jamais hérité, comme mail_send_enabled : c'est une capacité
          // d'écriture, jamais implicite, au cabinet de l'activer
          // explicitement depuis /agents/:id après avoir créé l'agent.
          docs_write_enabled: false,
          web_search_enabled: false,
          // Jamais héritée d'un template, comme web_search_enabled : la
          // bibliothèque de connaissances est vide à la création (aucun
          // document n'y est encore rattaché) et son activation est un choix
          // de l'architecte, pas un défaut de métier.
          knowledge_enabled: false,
          // Jamais hérité, comme knowledge_enabled : proposer une amélioration
          // est un choix explicite du cabinet, pas un défaut de métier — et un
          // agent tout juste activé n'a encore rien à retenir.
          learning_enabled: false,
          is_active: true, is_system_template: false,
        };
      } else {
        if (!slug || !name || !role_title) return res.status(400).json({ error: 'slug, name, role_title required' });
        agentData = {
          ...agentData,
          slug, name, role_title,
          avatar_initials: avatar_initials || 'AI', avatar_color: avatar_color || '#206bc4',
          tone, directives,
          context_scopes: context_scopes || [],
          action_scopes: action_scopes || [],
          web_fetch_enabled: false, mail_enabled: false, mail_send_enabled: false, mail_attachments_enabled: false,
          geo_enabled: false, docs_read_enabled: false, docs_write_enabled: false, web_search_enabled: false,
          knowledge_enabled: false, learning_enabled: false,
          system_prompt_override, is_active: true, is_system_template: false,
        };
      }

      const { data, error } = await supabaseAdmin.from('agents').insert(agentData).select().single();
      if (error) throw error;
      res.status(201).json(data);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // PUT /api/agents/:id
  app.put('/api/agents/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const {
        name, role_title, avatar_initials, avatar_color, tone, directives,
        context_scopes, action_scopes, web_fetch_enabled, mail_enabled,
        mail_send_enabled, mail_attachments_enabled, geo_enabled, docs_read_enabled, docs_write_enabled, web_search_enabled,
        knowledge_enabled, learning_enabled,
        system_prompt_override, is_active,
      } = req.body;
      const { data, error } = await supabaseAdmin.from('agents').update({
        name, role_title, avatar_initials, avatar_color, tone, directives,
        context_scopes, action_scopes,
        web_fetch_enabled: !!web_fetch_enabled,
        mail_enabled: !!mail_enabled,
        // L'envoi ne peut pas être activé sans la lecture : même invariant
        // que capabilitiesFromAgent, appliqué ici pour qu'il soit vrai en
        // base et pas seulement au moment de construire les outils.
        mail_send_enabled: !!mail_enabled && !!mail_send_enabled,
        // Même invariant : ouvrir une pièce jointe suppose de pouvoir lire
        // la messagerie dont elle vient.
        mail_attachments_enabled: !!mail_enabled && !!mail_attachments_enabled,
        geo_enabled: !!geo_enabled,
        docs_read_enabled: !!docs_read_enabled,
        // Même invariant : écrire un CCTP/DPGF sans pouvoir le lire n'a pas
        // de sens (voir capabilitiesFromAgent).
        docs_write_enabled: !!docs_read_enabled && !!docs_write_enabled,
        web_search_enabled: !!web_search_enabled,
        knowledge_enabled: !!knowledge_enabled,
        learning_enabled: !!learning_enabled,
        system_prompt_override, is_active,
      }).eq('id', id).eq('tenant_id', tenantId).select().single();
      if (error) throw error;
      res.json(data);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // DELETE /api/agents/:id
  app.delete('/api/agents/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const { data: agent } = await supabaseAdmin.from('agents').select('id').eq('id', id).eq('tenant_id', tenantId).single();
      if (!agent) return res.status(404).json({ error: 'Agent not found' });
      const { error } = await supabaseAdmin.from('agents').update({ is_active: false }).eq('id', id).eq('tenant_id', tenantId);
      if (error) throw error;
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ── Apprentissage des agents (agent_learning_suggestions) ────────────────
  // File d'attente de propositions déposées par suggerer_amelioration
  // (learningTools.ts) et par les boutons de retour du chat : rien ne s'applique
  // jamais tout seul, voir migrate_agent_learning.sql. GET liste pour l'écran de
  // revue (/agents/learning), POST dépose une proposition (as_agent_id),
  // PUT approuve ou rejette (administrateur uniquement).

  // GET /api/agent-learning-suggestions?status=pending
  app.get('/api/agent-learning-suggestions', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      let query = supabaseAdmin.from('agent_learning_suggestions').select('*').eq('tenant_id', tenantId);
      const status = String(req.query.status || '').trim();
      if (status) query = query.eq('status', status);
      const { data, error } = await query.order('created_at', { ascending: false }).limit(200);
      if (error) throw error;
      const rows = (data as any[]) || [];
      const agentIds = [...new Set(rows.map(r => r.agent_id))];
      const { data: agentsData } = agentIds.length > 0
        ? await supabaseAdmin.from('agents').select('id, name, role_title').in('id', agentIds)
        : { data: [] as any[] };
      const agentsById = new Map(((agentsData as any[]) || []).map(a => [a.id, a]));
      res.json(rows.map(r => ({ ...r, agent: agentsById.get(r.agent_id) || null })));
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // POST /api/agent-learning-suggestions — deux appelants : l'outil
  // suggerer_amelioration de l'agent (boucle interne) et les boutons de retour
  // de la fenêtre de chat (correction, note, amélioration). Dans les deux cas
  // as_agent_id est revalidé ci-dessous et la proposition reste 'pending'.
  app.post('/api/agent-learning-suggestions', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { as_agent_id, kind, title, content, suggested_capability } = req.body;
      if (!['correction', 'note', 'improvement', 'missing_capability', 'knowledge_note'].includes(kind)) {
        return res.status(400).json({ error: "kind doit être 'correction', 'note', 'improvement', 'missing_capability' ou 'knowledge_note'." });
      }
      if (!String(title || '').trim() || !String(content || '').trim()) {
        return res.status(400).json({ error: 'title et content sont requis.' });
      }
      // Revalidé ici plutôt que de faire confiance à un id envoyé tel quel —
      // même principe que as_agent_id sur POST /api/feed/posts
      // (server/routes/activityFeed.ts) : un agent inexistant, inactif, ou
      // sans la capacité learning_enabled ne peut pas déposer de proposition.
      const { data: agent } = await supabaseAdmin.from('agents').select('id, learning_enabled')
        .eq('id', as_agent_id).eq('tenant_id', tenantId).eq('is_active', true).maybeSingle();
      if (!agent || !(agent as any).learning_enabled) {
        return res.status(400).json({ error: "Agent introuvable, inactif, ou capacité d'apprentissage non activée pour ce cabinet." });
      }
      const id = crypto.randomUUID();
      const { error } = await supabaseAdmin.from('agent_learning_suggestions').insert({
        id, tenant_id: tenantId, agent_id: (agent as any).id, kind,
        title: String(title).trim().slice(0, 200), content: String(content).trim().slice(0, 4000),
        suggested_capability: suggested_capability || null, status: 'pending',
      });
      if (error) throw error;
      res.status(201).json({ id, status: 'pending' });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // PUT /api/agent-learning-suggestions/:id — { action: 'approve' | 'reject' }
  app.put('/api/agent-learning-suggestions/:id', adminOnly, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const action = String(req.body?.action || '');
      if (!['approve', 'reject'].includes(action)) return res.status(400).json({ error: "action doit être 'approve' ou 'reject'." });
      const { data: existing } = await supabaseAdmin.from('agent_learning_suggestions').select('id, status').eq('id', id).eq('tenant_id', tenantId).maybeSingle();
      if (!existing) return res.status(404).json({ error: 'Proposition introuvable.' });
      if ((existing as any).status !== 'pending') return res.status(409).json({ error: 'Cette proposition a déjà été traitée.' });
      const { data, error } = await supabaseAdmin.from('agent_learning_suggestions').update({
        status: action === 'approve' ? 'approved' : 'rejected',
        reviewed_by: req.user.id, reviewed_at: new Date().toISOString(),
      }).eq('id', id).eq('tenant_id', tenantId).select().single();
      if (error) throw error;
      res.json(data);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // GET /api/agents/token-balance
  app.get('/api/agents/token-balance', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data: tenant } = await supabaseAdmin.from('tenants')
        .select('ai_credit_balance_eur_cents, agent_billing_mode').eq('id', tenantId).single();
      const firstOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();
      const { data: usage } = await supabaseAdmin.from('agent_token_usage')
        .select('cost_eur_cents').eq('tenant_id', tenantId).gte('created_at', firstOfMonth);
      const monthlyUsedCents = ((usage as any) || []).reduce((sum: number, r: any) => sum + (r.cost_eur_cents ?? 0), 0);
      res.json({
        balance_eur_cents: (tenant as any)?.ai_credit_balance_eur_cents ?? 0,
        billing_mode: (tenant as any)?.agent_billing_mode ?? 'prepaid',
        monthly_used_cents: monthlyUsedCents,
      });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // GET /api/agents/:id/conversation
  app.get('/api/agents/:id/conversation', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id: agentId } = req.params;
      const userId = req.user.id;

      const { data: agent } = await supabaseAdmin.from('agents').select('id').eq('id', agentId).eq('tenant_id', tenantId).single();
      if (!agent) return res.status(404).json({ error: 'Agent not found' });

      let conv = await findCurrentConversation(supabaseAdmin, agentId, userId);
      if (!conv) {
        const { data: newConv, error: cErr } = await supabaseAdmin.from('agent_conversations').insert({ tenant_id: tenantId, agent_id: agentId, user_id: userId }).select().single();
        if (cErr) throw cErr;
        conv = newConv;
      }

      res.json({ conversation: conv, messages: await readRecentMessages(supabaseAdmin, (conv as any).id, tenantId, 50) });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // DELETE /api/agents/:id/conversation
  app.delete('/api/agents/:id/conversation', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id: agentId } = req.params;
      // Seule la conversation COURANTE : les archives de l'historique ont leur propre suppression.
      const conv = await findCurrentConversation(supabaseAdmin, agentId, req.user.id, tenantId);
      if (conv) {
        const { error: deleteError } = await supabaseAdmin.from('agent_messages').delete().eq('conversation_id', (conv as any).id).eq('tenant_id', tenantId);
        if (deleteError) throw deleteError;
        const { error: updateError } = await supabaseAdmin.from('agent_conversations').update({ attached_document_ids: [] }).eq('id', (conv as any).id).eq('tenant_id', tenantId).eq('user_id', req.user.id);
        if (updateError) throw updateError;
      }
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // POST /api/agents/transcribe
  //
  // Dictée vocale : l'enregistrement du navigateur entre ici, le texte
  // reconnu en ressort. Il n'est JAMAIS envoyé à l'agent au passage — la
  // transcription remplit la zone de saisie, l'utilisateur relit et envoie
  // lui-même. Une reconnaissance vocale se trompe, et un agent qui écrit dans
  // la base ne doit pas agir sur une phrase que personne n'a relue.
  //
  // Le corps est reçu brut plutôt qu'en multipart : le client poste un seul
  // Blob, sans champ à côté, et express.raw évite d'ajouter multer au
  // périmètre du paquet. Le plafond est bien en dessous des 20 Mo qu'une
  // requête Gemini accepte en ligne — quelques minutes d'Opus pèsent moins
  // d'un mégaoctet, un corps plus gros n'est pas une dictée.
  app.post(
    '/api/agents/transcribe',
    express.raw({ type: TRANSCRIBE_ACCEPTED_TYPES, limit: '10mb' }),
    async (req: any, res: any) => {
      const startedAt = Date.now();
      try {
        const tenantId = await getTenantId(req.user.id);

        const audio: Buffer | undefined = Buffer.isBuffer(req.body) ? req.body : undefined;
        if (!audio || audio.length === 0) {
          // express.raw n'a pas reconnu le type, ou le corps est vide : dans
          // les deux cas rien à transcrire, et le dire précisément évite une
          // enquête côté client sur un 500 muet.
          return res.status(400).json({
            error: "Aucun enregistrement audio reçu (Content-Type attendu : audio/webm, audio/mp4, audio/ogg, audio/wav).",
          });
        }

        const { plan } = await getTenantPlan(tenantId);
        if (plan !== 'enterprise') {
          return res.status(403).json({ error: 'Plan Enterprise requis pour accéder aux agents IA.', code: 'ENTERPRISE_REQUIRED' });
        }
        if (billing) await billing.maybeRefreshMonthlyCredits(tenantId, plan);

        const { data: tenantData } = await supabaseAdmin.from('tenants')
          .select('ai_credit_balance_eur_cents, agent_billing_mode').eq('id', tenantId).single();
        const billingMode = (tenantData as any)?.agent_billing_mode ?? 'prepaid';
        const balance = (tenantData as any)?.ai_credit_balance_eur_cents ?? 0;
        if (billingMode === 'prepaid' && balance <= 0) {
          return res.status(402).json({ error: 'Crédit IA épuisé. Veuillez recharger votre compte.', code: 'NO_TOKENS' });
        }

        const provider = resolveTranscriptionProvider(await getTenantAiConfig(supabaseAdmin, tenantId));
        if (!provider.transcribe) {
          // resolveTranscriptionProvider ne rend qu'un fournisseur capable ;
          // ce garde-fou n'existe que pour que le type soit sûr ici.
          throw new LlmNotConfiguredError("Le fournisseur IA actif ne sait pas transcrire d'audio.");
        }

        const result = await provider.transcribe({
          audio: { data: audio, mimeType: String(req.headers['content-type'] || 'audio/webm') },
          language: typeof req.query.lang === 'string' ? req.query.lang : 'fr-FR',
          vocabulary: await transcriptionVocabulary(supabaseAdmin, tenantId),
        });

        const { inputTokens, outputTokens, audioInputTokens } = result.usage;
        let newBalance = balance;
        let costCents = 0;
        if ((inputTokens + outputTokens + audioInputTokens) > 0 && billing) {
          const deducted = await billing.deductAiCredit({
            tenantId, userId: req.user.id,
            agentId: typeof req.query.agent_id === 'string' ? req.query.agent_id : null,
            conversationId: null,
            endpointType: 'transcription',
            provider: provider.id, model: provider.model,
            inputTokens, outputTokens, audioInputTokens,
          });
          newBalance = deducted.newBalance;
          costCents = deducted.costCents;
        }

        console.log(`[agent transcribe] ${audio.length}o en ${Date.now() - startedAt}ms tenant=${tenantId} ${provider.id}/${provider.model} chars=${result.text.length}`);
        res.json({ text: result.text, cost_eur_cents: costCents, remaining_balance: newBalance });
      } catch (e: any) {
        if (e instanceof LlmNotConfiguredError) return res.status(503).json({ error: e.message });
        console.error(`[agent transcribe error] ${e.message}`);
        Sentry.captureException(e, { tags: { feature: 'agent-transcribe' }, extra: { userId: req.user?.id } });
        res.status(500).json({ error: `Transcription impossible : ${e.message}` });
      }
    },
  );

  // POST /api/agents/speak
  //
  // Synthèse vocale : le texte d'un message déjà affiché entre ici, un fichier
  // WAV en ressort. Contrairement à la dictée, il n'y a rien à faire relire —
  // le texte a déjà été validé par un humain avant d'arriver dans le chat
  // (soit tapé par l'utilisateur, soit une réponse d'agent déjà affichée), la
  // synthèse ne fait que le prononcer.
  //
  // Le corps est du JSON ordinaire (le texte à lire pèse quelques kilo-octets,
  // pas un enregistrement) ; la réponse est en revanche l'audio brut, pas du
  // JSON — un fichier WAV encodé en base64 gonflerait le transfert d'un tiers
  // pour rien.
  app.post('/api/agents/speak', async (req: any, res: any) => {
    const startedAt = Date.now();
    try {
      const tenantId = await getTenantId(req.user.id);
      const text: string = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!text) return res.status(400).json({ error: 'text is required' });
      if (text.length > MAX_SPEECH_CHARS) {
        return res.status(400).json({ error: `Texte trop long pour la synthèse vocale (${MAX_SPEECH_CHARS} caractères maximum).` });
      }

      const { plan } = await getTenantPlan(tenantId);
      if (plan !== 'enterprise') {
        return res.status(403).json({ error: 'Plan Enterprise requis pour accéder aux agents IA.', code: 'ENTERPRISE_REQUIRED' });
      }
      if (billing) await billing.maybeRefreshMonthlyCredits(tenantId, plan);

      const { data: tenantData } = await supabaseAdmin.from('tenants')
        .select('ai_credit_balance_eur_cents, agent_billing_mode').eq('id', tenantId).single();
      const billingMode = (tenantData as any)?.agent_billing_mode ?? 'prepaid';
      const balance = (tenantData as any)?.ai_credit_balance_eur_cents ?? 0;
      if (billingMode === 'prepaid' && balance <= 0) {
        return res.status(402).json({ error: 'Crédit IA épuisé. Veuillez recharger votre compte.', code: 'NO_TOKENS' });
      }

      const provider = resolveSpeechProvider(await getTenantAiConfig(supabaseAdmin, tenantId));
      if (!provider.speak) {
        // resolveSpeechProvider ne rend qu'un fournisseur capable ; ce
        // garde-fou n'existe que pour que le type soit sûr ici.
        throw new LlmNotConfiguredError("Le fournisseur IA actif ne sait pas synthétiser de la voix.");
      }

      const result = await provider.speak({
        text,
        language: typeof req.body?.language === 'string' ? req.body.language : 'fr-FR',
      });

      const { inputTokens, outputTokens } = result.usage;
      let newBalance = balance;
      let costCents = 0;
      if ((inputTokens + outputTokens) > 0 && billing) {
        const deducted = await billing.deductAiCredit({
          tenantId, userId: req.user.id,
          agentId: typeof req.body?.agent_id === 'string' ? req.body.agent_id : null,
          conversationId: null,
          endpointType: 'speech',
          provider: provider.id, model: provider.model,
          inputTokens, outputTokens,
        });
        newBalance = deducted.newBalance;
        costCents = deducted.costCents;
      }

      console.log(`[agent speak] ${text.length} caractères en ${Date.now() - startedAt}ms tenant=${tenantId} ${provider.id}/${provider.model} audio=${result.audio.data.length}o`);
      res.set({
        'Content-Type': result.audio.mimeType,
        'Content-Length': String(result.audio.data.length),
        // Lues côté client pour afficher le coût sans faire porter la réponse
        // par du JSON — voir le commentaire en tête de route.
        'X-Cost-Eur-Cents': String(costCents),
        'X-Remaining-Balance-Cents': String(newBalance),
        'Access-Control-Expose-Headers': 'X-Cost-Eur-Cents, X-Remaining-Balance-Cents',
      });
      res.send(result.audio.data);
    } catch (e: any) {
      if (e instanceof LlmNotConfiguredError) return res.status(503).json({ error: e.message });
      console.error(`[agent speak error] ${e.message}`);
      Sentry.captureException(e, { tags: { feature: 'agent-speak' }, extra: { userId: req.user?.id } });
      res.status(500).json({ error: `Synthèse vocale impossible : ${e.message}` });
    }
  });

  // POST /api/agents/:id/chat
  app.post('/api/agents/:id/chat', async (req: any, res: any) => {
    // Neither Google's standard Gemini API (unlike Vertex AI) nor this app
    // previously exposed per-request timing anywhere — a slow-but-successful
    // call left no trace to diagnose after the fact, only a timeout left a
    // (untimed) Sentry exception. These console.log lines are deliberately
    // plain (not Sentry) so every call's timing is visible in server logs
    // regardless of whether anything actually failed.
    const chatRequestStart = Date.now();
    // Discussion titrée dès l'envoi de sa première question : le titre provisoire est
    // retiré si aucune réponse n'est enregistrée, sauf si elle a été archivée entre-temps
    // (la personne doit pouvoir retrouver sa demande et la relancer).
    let provisionalTitleOf: string | null = null;
    const dropProvisionalTitle = async () => {
      if (!provisionalTitleOf) return;
      await supabaseAdmin.from('agent_conversations').update({ title: null }).eq('id', provisionalTitleOf).is('archived_at', null);
    };
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id: agentId } = req.params;
      const { message, document_ids, active_project_id, conversation_id } = req.body;
      if (!message?.trim()) return res.status(400).json({ error: 'message is required' });
      const requestDocumentIds: string[] = Array.isArray(document_ids) ? document_ids : [];

      const { plan } = await getTenantPlan(tenantId);
      if (plan !== 'enterprise') {
        return res.status(403).json({ error: 'Plan Enterprise requis pour accéder aux agents IA.', code: 'ENTERPRISE_REQUIRED' });
      }

      // Refresh monthly allowance if billing helpers available
      if (billing) {
        await billing.maybeRefreshMonthlyCredits(tenantId, plan);
      }

      const { data: tenantData } = await supabaseAdmin.from('tenants')
        .select('ai_credit_balance_eur_cents, agent_billing_mode').eq('id', tenantId).single();
      const billingMode = (tenantData as any)?.agent_billing_mode ?? 'prepaid';
      const balance = (tenantData as any)?.ai_credit_balance_eur_cents ?? 0;
      if (billingMode === 'prepaid' && balance <= 0) {
        return res.status(402).json({ error: 'Crédit IA épuisé. Veuillez recharger votre compte.', code: 'NO_TOKENS' });
      }

      const { data: agent, error: agentErr } = await supabaseAdmin.from('agents').select('*').eq('id', agentId).eq('tenant_id', tenantId).eq('is_active', true).single();
      if (agentErr || !agent) return res.status(404).json({ error: 'Agent introuvable ou inactif' });

      // Le client nomme la discussion d'où part la question : la réponse y est rangée même si la
      // personne en a ouvert une autre entre-temps. Sans identifiant (consultation entre agents,
      // ancien client), on retombe sur la discussion courante.
      let conv: any;
      if (conversation_id !== undefined && conversation_id !== null) {
        conv = typeof conversation_id === 'string'
          ? await findConversationById(supabaseAdmin, conversation_id, agentId, req.user.id, tenantId) : null;
        if (!conv) return res.status(404).json({ error: 'Cette discussion est introuvable. Ouvrez-en une nouvelle.', code: 'CONVERSATION_NOT_FOUND' });
      } else {
        conv = await findCurrentConversation(supabaseAdmin, agentId, req.user.id);
      }
      if (!conv) {
        const { data: newConv, error: cErr } = await supabaseAdmin.from('agent_conversations').insert({ tenant_id: tenantId, agent_id: agentId, user_id: req.user.id }).select().single();
        if (cErr) throw cErr;
        conv = newConv;
      }
      const convId = (conv as any).id;
      if (!(conv as any).title) {
        provisionalTitleOf = convId;
        await supabaseAdmin.from('agent_conversations')
          .update({ title: titleFromMessage(message), updated_at: new Date().toISOString() }).eq('id', convId);
      }

      // Un document joint reste lisible par l'agent pour toute la suite de
      // CETTE conversation, pas seulement le tour où il est envoyé : sans
      // ça, buildAgentContext ci-dessous ne recevrait que `document_ids` de
      // CE message, et l'extraction de texte/vision faite au tour précédent
      // (coûteuse) serait relue pour rien — l'agent la perd dès le message
      // suivant alors que le fichier est toujours affiché comme joint dans
      // l'historique. Plafonné pour ne pas faire grossir indéfiniment le
      // prompt d'une conversation ancienne ; au-delà, les plus anciens
      // sortent en premier — « Nouvelle conversation » (DELETE ci-dessous)
      // remet ce plafond à zéro plutôt que d'être la seule échappatoire.
      const MAX_STICKY_DOCUMENTS = 8;
      const stickyDocumentIds: string[] = Array.isArray((conv as any).attached_document_ids) ? (conv as any).attached_document_ids : [];
      const mergedDocumentIds = [...stickyDocumentIds, ...requestDocumentIds.filter(id => !stickyDocumentIds.includes(id))];
      const attachedDocumentIds = mergedDocumentIds.slice(-MAX_STICKY_DOCUMENTS);
      if (attachedDocumentIds.length !== stickyDocumentIds.length || attachedDocumentIds.some((id, i) => id !== stickyDocumentIds[i])) {
        await supabaseAdmin.from('agent_conversations').update({ attached_document_ids: attachedDocumentIds }).eq('id', convId);
      }

      const history = await readRecentMessages(supabaseAdmin, convId, tenantId, 20);

      // Which provider/model this call runs on is decided in llm/: the
      // platform setting picked in /admin when there is one, else
      // AI_PROVIDER/AI_MODEL, else Gemini. The lookup is cached, so this is
      // not a database round trip per call. A missing key throws
      // LlmNotConfiguredError, turned into a 503 by the catch block below.
      // Resolved BEFORE buildAgentContext: whether an attached photo or
      // scanned PDF goes to the model as a real image or as OCR text depends
      // on this provider's vision support (see supportsVision, context.ts).
      const provider = resolveLlmProvider(await getTenantAiConfig(supabaseAdmin, tenantId));

      const contextStart = Date.now();
      const caps = capabilitiesFromAgent(agent as AgentRow);
      // Un seul niveau de consultation entre agents : cet en-tête n'est posé
      // que par consulter_agent (delegateTools.ts) sur son appel imbriqué, et
      // retire ici la capacité quel que soit le réglage du collègue consulté
      // — sans quoi deux agents qui se renvoient la question boucleraient
      // indéfiniment, chaque tour étant facturé.
      if (req.headers['x-agent-delegation']) caps.delegate = false;
      const tools = buildAgentTools(caps);
      // web_search_enabled ne suffit pas seul : le tool natif n'existe que
      // chez les fournisseurs qui l'annoncent (Gemini, Claude) — voir
      // LlmProvider.supportsWebSearch et mistral.ts pour pourquoi Mistral n'en
      // fait pas partie. Calculé une fois, réutilisé par le prompt système
      // (pour ne pas promettre une capacité que le tour n'aura pas) et par
      // chaque appel de timedChat() plus bas.
      const webSearchActive = caps.webSearch && !!provider.supportsWebSearch;

      const ctx = await buildAgentContext(supabaseAdmin, tenantId, req.user.id, agentId, (agent as any).context_scopes || [], attachedDocumentIds, !!provider.supportsVision, caps.knowledge, caps.learning, provider.maxImages ?? Number.POSITIVE_INFINITY, provider.maxImages !== undefined ? requestDocumentIds : null);
      // Affaire ouverte à l'écran : l'identifiant vient du client, donc relu dans
      // CE cabinet avant d'être donné à l'agent (un id d'un autre cabinet, ou
      // inconnu, est simplement ignoré). Meilleur effort : jamais bloquant.
      // projects.id est un TEXT (pas forcément un UUID) : on n'écarte que ce qui
      // n'a pas la forme d'un identifiant. Le filtre par cabinet juste dessous
      // reste la vraie vérification.
      if (isPlausibleProjectId(active_project_id)) {
        const { data: activeProject } = await supabaseAdmin.from('projects')
          .select('id, name, project_code, address').eq('id', active_project_id).eq('tenant_id', tenantId).maybeSingle();
        if (activeProject) {
          const p = activeProject as any;
          ctx.activeProject = { id: p.id, name: p.name, code: p.project_code || undefined, address: p.address || undefined };
        }
      }
      console.log(`[agent chat] context built in ${Date.now() - contextStart}ms conv=${convId} agent=${agentId} attachedDocs=${attachedDocumentIds.length} images=${ctx.documentImages.length}`);
      const systemPrompt = buildAgentSystemPrompt(agent as AgentRow, ctx, webSearchActive);

      // The full conversation, owned here rather than inside a vendor SDK's
      // stateful chat object: stored history, then the new user message, then
      // one assistant/tool pair per function-calling round below. Every
      // provider we target is stateless, so this is the shape they all share.
      const messages: LlmMessage[] = history.map((m: any) => (
        m.role === 'assistant'
          ? { role: 'assistant' as const, content: m.content }
          : { role: 'user' as const, content: m.content }
      ));
      messages.push({
        role: 'user',
        content: message,
        ...(ctx.documentImages.length > 0
          ? { images: ctx.documentImages.map(img => ({ data: img.data, mimeType: img.mimeType })) }
          : {}),
      });
      // Bounds how long a stuck/slow provider call can hold the request open —
      // shorter than the client's own abort timeout (AgentChat.tsx, 130s) so
      // the client always gets this explicit message instead of a silent
      // connection drop. Was 55s, which cut off a plain "read this document"
      // request (no tool calls, and the attached PDF itself parsed in well
      // under a second — verified directly, so document size wasn't the
      // cause here) — i.e. the model's own response time alone can exceed 55s
      // on an ordinary request, not just on a large prompt or a multi-round
      // tool-calling exchange. Widened for headroom against that.
      const AGENT_CHAT_TIMEOUT_MS = 100000;
      const withTimeout = <T>(p: Promise<T>): Promise<T> => Promise.race([
        p,
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(Object.assign(new Error("L'agent IA n'a pas répondu à temps."), { code: 'AGENT_TIMEOUT' })), AGENT_CHAT_TIMEOUT_MS)
        ),
      ]);

      // Wraps every provider call (initial, function-calling rounds, and the
      // blank-turn clarification below) with timing so a slow-but-successful
      // call is visible in logs, not just an eventual timeout — see the
      // comment on chatRequestStart above. Reads `messages` at call time, so
      // each round sends whatever the loop has appended since the last one.
      //
      // In prepaid mode, each call also reserves a conservative worst-case
      // cost BEFORE running and settles it against the real usage right
      // after — not once for the whole request. A tool-calling exchange can
      // run the model up to six times (initial + up to MAX_FUNCTION_ROUNDS +
      // the clarification round) before this function used to deduct once at
      // the very end; gating only the total let a burst of concurrent
      // requests each run several of those calls — real cost against our own
      // provider bill — before any of them touched the balance (security
      // audit finding). Postpaid tenants have no balance to protect against
      // overspend, so they keep the simpler post-hoc accounting below.
      let totalCostCents = 0;
      let latestBalance = balance;
      let llmCallCount = 0;
      const timedChat = async () => {
        llmCallCount++;
        const callIndex = llmCallCount;
        const callStart = Date.now();
        const label = `${provider.id}/${provider.model}`;
        const useReserve = !!billing && billingMode === 'prepaid';
        let reservedCents = 0;
        if (useReserve) {
          // Deliberately rough (chars/4) — this only sizes the atomic
          // reservation gate, not the real charge, which comes from the
          // provider's own reported usage once the call returns.
          const estimatedInputTokens = Math.ceil(JSON.stringify(messages).length / 4);
          reservedCents = await billing!.estimateReserveCents(provider.id, provider.model, estimatedInputTokens);
          const ok = await billing!.reserveAiCredit(tenantId, reservedCents);
          if (!ok) {
            throw Object.assign(new Error('Crédit IA épuisé. Veuillez recharger votre compte.'), { code: 'NO_TOKENS' });
          }
        }
        try {
          const r = await withTimeout(provider.chat({ system: systemPrompt, messages, tools, webSearch: webSearchActive }));
          console.log(`[agent chat] llm call #${callIndex} (${label}) ok in ${Date.now() - callStart}ms conv=${convId} agent=${agentId}`);
          if (useReserve) {
            const settled = await billing!.settleAiCredit({
              tenantId, userId: req.user.id, agentId, conversationId: convId, endpointType: 'agent',
              provider: provider.id, model: provider.model, reservedCents,
              inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens,
            });
            totalCostCents += settled.costCents;
            latestBalance = settled.newBalance;
          }
          return r;
        } catch (e: any) {
          console.log(`[agent chat] llm call #${callIndex} (${label}) failed after ${Date.now() - callStart}ms conv=${convId} agent=${agentId}: ${e?.code || e?.message}`);
          // A failed call must not eat the reservation — refund it in full.
          if (useReserve) {
            await billing!.refundAiCredit(tenantId, reservedCents).catch(() => {});
          }
          throw e;
        }
      };

      let result = await timedChat();
      let inputTokens  = result.usage.inputTokens;
      let outputTokens = result.usage.outputTokens;

      // Function-calling loop: the model may chain several tool calls (e.g.
      // create_contact then create_proposal with the returned id) before it
      // produces a final natural-language reply.
      const actionSummaries: string[] = [];
      // Ce que l'agent a réellement reçu ce tour-ci : base du garde-fou « pas de
      // création sans source » (provenance.ts). Les messages de l'agent lui-même
      // n'y entrent pas — une invention précédente ne doit pas se citer.
      const sourceCorpus = new SourceCorpus();
      for (const m of messages) if (m.role === 'user' && typeof m.content === 'string') sourceCorpus.addUserText(m.content);
      for (const d of ctx.documentContents) sourceCorpus.addDocumentText(d.content);
      sourceCorpus.hasImages = ctx.documentImages.length > 0;
      // Collègues effectivement consultés pendant ce tour (consulter_agent) —
      // remonté au client pour qu'il ouvre leur conversation (voir la fin de
      // cette route et AgentChat.tsx). Dédupliqué par id : consulter deux fois
      // le même collègue n'ouvre son onglet qu'une fois.
      const consultedAgents = new Map<string, string>();
      const MAX_FUNCTION_ROUNDS = 4;
      let round = 0;
      if (tools.length > 0 && billing?.baseUrl) {
        // Le jeton de la personne ET le cabinet sur lequel elle travaille :
        // les outils rappellent l'API en boucle locale, et sans l'en-tête de
        // cabinet un agent sollicité depuis le second cabinet écrirait dans
        // le premier (voir server/internalApi.ts).
        const authorization = req.headers.authorization as string | undefined;
        const auth = authorization
          ? { authorization, tenantId: req.activeTenantId ?? tenantId }
          : undefined;
        while (result.toolCalls.length > 0 && round < MAX_FUNCTION_ROUNDS) {
          round++;
          messages.push({ role: 'assistant', content: result.text, toolCalls: result.toolCalls, raw: result.raw });
          const results: LlmToolResult[] = [];
          for (const call of result.toolCalls) {
            const { response, summary, consulted } = await executeAgentAction(billing.baseUrl, auth, caps, call, { id: agentId, name: (agent as any).name }, sourceCorpus);
            sourceCorpus.addToolResult(call.name, response);
            if (summary) actionSummaries.push(summary);
            if (consulted) consultedAgents.set(consulted.id, consulted.name);
            results.push({ id: call.id, name: call.name, response });
          }
          messages.push({ role: 'tool', results });
          result = await timedChat();
          inputTokens  += result.usage.inputTokens;
          outputTokens += result.usage.outputTokens;
        }
      }

      const rawText = result.text;

      let { cleanText, spec } = parseArtifactFromText(rawText);
      // Un tour totalement vide (ni texte, ni appel d'outil) est le plus souvent
      // un raté passager du fournisseur (appel d'outil mal formé, filtre, réponse
      // tronquée) : on rejoue le même échange une fois avant de conclure. Sans
      // cela, une simple demande de correction (« l'adresse n'est pas la bonne »)
      // tombait directement dans le message générique, deux fois de suite.
      if (!cleanText.trim() && result.toolCalls.length === 0) {
        console.warn(`[agent chat] blank model turn, retrying once conv=${convId} agent=${agentId} provider=${provider.id}/${provider.model} rounds=${round}`);
        try {
          const retry = await timedChat();
          inputTokens += retry.usage.inputTokens;
          outputTokens += retry.usage.outputTokens;
          const retried = parseArtifactFromText(retry.text);
          if (retried.cleanText.trim()) {
            cleanText = retried.cleanText;
            spec = retried.spec;
          }
        } catch (retryErr: any) {
          console.warn(`[agent chat] blank-turn retry failed conv=${convId}: ${retryErr?.code || retryErr?.message}`);
        }
      }
      // Gemini sometimes ends a function-calling turn (e.g. after a few
      // fetch_url/search_records reads) with no tool calls left AND no
      // text — often because it read enough to conclude an action can't be
      // completed as asked, but never says why. A generic "something's
      // missing, please clarify" fallback here just repeats itself verbatim
      // when the user then asks "what's missing?" — so instead of guessing,
      // ask the model directly to name the real blocker in its own words.
      if (!cleanText.trim()) {
        try {
          // Text only, deliberately without result.toolCalls: a call still
          // pending here was never executed (the round cap cut the loop
          // short), and replaying an unanswered call is rejected by
          // providers that require a result for every one. `raw` is dropped
          // in that same case — it carries those very calls among the
          // provider's own blocks, so passing it would reintroduce exactly
          // what omitting toolCalls avoids — and kept otherwise, so an
          // ordinary blank turn's thinking blocks still round-trip. On that
          // ordinary blank turn there is neither text nor calls, so this
          // push is a no-op the adapters drop.
          const hasPendingCalls = result.toolCalls.length > 0;
          messages.push({
            role: 'assistant',
            content: result.text,
            ...(hasPendingCalls ? {} : { raw: result.raw }),
          });
          messages.push({
            role: 'user',
            content: "Tu n'as donné aucune réponse à l'utilisateur pour ce message. En 1 à 2 phrases, explique précisément ce qui t'empêche de terminer cette action (l'information exacte qui te manque, ou la raison du blocage) — sans appeler à nouveau d'outil, juste du texte.",
          });
          const clarify = await timedChat();
          inputTokens += clarify.usage.inputTokens;
          outputTokens += clarify.usage.outputTokens;
          const clarifyText = parseArtifactFromText(clarify.text).cleanText;
          if (clarifyText.trim()) cleanText = clarifyText;
        } catch (clarifyErr: any) {
          // Network/timeout on the clarification round — fall through to the
          // generic message below rather than failing the whole request.
          console.warn(`[agent chat] clarification round failed conv=${convId} agent=${agentId}: ${clarifyErr?.code || clarifyErr?.message}`);
        }
      }
      // Vrai quand aucune réponse n'a pu être produite : l'échange n'est alors
      // pas gardé dans l'historique (voir plus bas).
      const noAnswer = !cleanText.trim() && actionSummaries.length === 0;
      const finalText = cleanText.trim() || (actionSummaries.length > 0
        ? "Je me suis arrêtée après ces étapes sans pouvoir conclure, et je n'ai pas réussi à préciser pourquoi. Pouvez-vous reformuler votre demande ?"
        : "Je n'ai pas pu produire de réponse. Pouvez-vous reformuler votre demande ?");
      let reply = actionSummaries.length > 0
        ? actionSummaries.map(s => `✅ ${s}`).join('\n') + '\n\n' + finalText
        : finalText;
      // Le fichier porte l'en-tête et le pied de page du cabinet (voir
      // agencyIdentity.ts). Un échec de fabrication ne doit pas emporter la
      // réponse elle-même : l'utilisateur reçoit le texte, sans la pièce.
      let artifact;
      if (spec) {
        try {
          artifact = await generateArtifact(spec, await loadAgencyIdentity(supabaseAdmin, tenantId));
        } catch (artifactErr: any) {
          console.error(`[agent chat] artifact generation failed conv=${convId}: ${artifactErr?.message}`);
          Sentry.captureException(artifactErr, { tags: { feature: 'agent-artifact', agent_id: agentId } });
        }
      }
      // « Range-le dans l'affaire » : le fichier est aussi déposé sur la fiche demandée, avec le
      // jeton de la personne (mêmes droits que l'écran) et seulement si l'agent peut modifier
      // ce type de fiche. Le résultat est ajouté à la réponse, jamais une erreur de la requête.
      const attachAuthorization = req.headers.authorization as string | undefined;
      if (artifact && spec?.attach_to && billing?.baseUrl && attachAuthorization) {
        const target = spec.attach_to;
        const attached = await attachArtifactToRecord(
          billing.baseUrl, { authorization: attachAuthorization, tenantId: req.activeTenantId ?? tenantId },
          caps.actionScopes, artifact, target,
          buildRecordUrl(String(target.resource || ''), { id: target.resource_id }),
        );
        reply = `${reply}\n\n${attached.note}`;
      }

      let newBalance = balance;
      let costCents = 0;

      if (billing && billingMode === 'prepaid') {
        // Already reserved and settled per LLM call inside timedChat() above
        // — reporting the totals accumulated there, not deducting again.
        newBalance = latestBalance;
        costCents = totalCostCents;
      } else if ((inputTokens + outputTokens) > 0 && billing) {
        // Postpaid: no balance to protect against overspend, so the simpler
        // post-hoc accounting this replaced for prepaid stays as-is here.
        const deducted = await billing.deductAiCredit({
          tenantId, userId: req.user.id,
          agentId, conversationId: convId,
          endpointType: 'agent',
          provider: provider.id, model: provider.model,
          inputTokens, outputTokens,
        });
        newBalance = deducted.newBalance;
        costCents = deducted.costCents;
      } else if ((inputTokens + outputTokens) > 0) {
        await supabaseAdmin.from('tenants')
          .update({ agent_token_balance: Math.max(0, ((tenantData as any)?.agent_token_balance ?? 0) - (inputTokens + outputTokens)) })
          .eq('id', tenantId);
        await supabaseAdmin.from('agent_token_usage').insert({
          tenant_id: tenantId, agent_id: agentId,
          user_id: req.user.id, conversation_id: convId,
          tokens_used: inputTokens + outputTokens,
        });
      }

      // Un échange sans réponse n'est pas enregistré : relu au tour suivant, le
      // message générique d'échec servirait d'exemple au modèle, qui répondrait
      // à nouveau dans le vide à la même demande reformulée.
      // Les identifiants repartent au client, qui relit la discussion sans afficher deux fois l'échange.
      const now = new Date().toISOString();
      let savedMessages: { id: string; role: string }[] = [];
      if (noAnswer) {
        await dropProvisionalTitle();
      } else {
        const { data: saved, error: saveErr } = await supabaseAdmin.from('agent_messages').insert([
          { conversation_id: convId, tenant_id: tenantId, role: 'user', content: message, created_at: new Date(chatRequestStart).toISOString() },
          { conversation_id: convId, tenant_id: tenantId, role: 'assistant', content: reply, created_at: now },
        ]).select('id, role');
        // La réponse existe (et des actions ont pu être faites) : elle est rendue quand même, mais l'échec se voit.
        if (saveErr) {
          console.error(`[agent chat] message save failed conv=${convId}: ${saveErr.message}`);
          Sentry.captureException(saveErr, { tags: { feature: 'agent-chat-save', agent_id: agentId } });
        }
        savedMessages = saved || [];
      }

      const { error: histErr } = await supabaseAdmin.from('agent_conversations').update({
        updated_at: now,
        // Historique : compteur, aperçu, titre automatique (premier message) et classement
        // d'office dans l'affaire ouverte à l'écran, tant que la personne n'en a pas choisi une.
        ...(noAnswer ? {} : {
          message_count: ((conv as any).message_count ?? 0) + 2,
          last_message_preview: oneLine(reply, PREVIEW_MAX),
          ...((conv as any).title ? {} : { title: titleFromMessage(message) }),
        }),
        ...(!(conv as any).project_id && ctx.activeProject ? { project_id: ctx.activeProject.id } : {}),
      }).eq('id', convId);
      // Échange dans une discussion archivée (ouverte dans un autre onglet) : la durée de conservation
      // se compte depuis ce dernier échange. Sans effet si elle a été rouverte entre-temps.
      if ((conv as any).archived_at) {
        await supabaseAdmin.from('agent_conversations').update({ archived_at: now }).eq('id', convId).not('archived_at', 'is', null);
      }
      // Instance dont la migration n'est pas jouée : au moins la date, comme avant.
      if (histErr) await supabaseAdmin.from('agent_conversations').update({ updated_at: now }).eq('id', convId);

      console.log(`[agent chat] done in ${Date.now() - chatRequestStart}ms conv=${convId} agent=${agentId} llmCalls=${llmCallCount} rounds=${round} tokens=${inputTokens + outputTokens}`);

      res.json({
        reply,
        conversation_id: convId,
        user_message_id: savedMessages.find(m => m.role === 'user')?.id,
        assistant_message_id: savedMessages.find(m => m.role === 'assistant')?.id,
        tokens_used: inputTokens + outputTokens,
        cost_eur_cents: costCents,
        remaining_balance: newBalance,
        ...(artifact ? { artifact } : {}),
        ...(consultedAgents.size > 0 ? { consulted: [...consultedAgents].map(([id, name]) => ({ id, name })) } : {}),
      });
    } catch (e: any) {
      await dropProvisionalTitle().catch(() => {});
      // Kept ahead of the Sentry capture below so a missing/unusable API key
      // stays the plain 503 it was when this check ran inline, rather than
      // becoming a reported exception.
      if (e instanceof LlmNotConfiguredError) {
        return res.status(503).json({ error: e.message });
      }
      // Raised by timedChat()'s per-call reservation when the balance ran
      // out partway through a multi-round tool-calling exchange — not an
      // exception worth reporting to Sentry, same as the up-front balance
      // check above.
      if (e.code === 'NO_TOKENS') {
        return res.status(402).json({ error: e.message, code: 'NO_TOKENS' });
      }
      console.error(`[agent chat error] ${e.message} (totalMs=${Date.now() - chatRequestStart})`);
      // Richer than captureConsoleIntegration's plain-string capture — tags
      // this by agent so failures for a specific agent are easy to isolate.
      Sentry.captureException(e, {
        tags: { feature: 'agent-chat', agent_id: req.params?.id, timeout: e.code === 'AGENT_TIMEOUT' },
        extra: { userId: req.user?.id },
      });
      if (e.code === 'AGENT_TIMEOUT') {
        return res.status(504).json({ error: e.message, code: 'AGENT_TIMEOUT' });
      }
      res.status(500).json({ error: `Erreur lors de la communication avec l'agent : ${e.message}` });
    }
  });
}
