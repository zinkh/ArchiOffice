// Argumentaire IA d'une composition de groupement : POST /api/award-notices/group-proposal/argument.
// RÉSERVÉ AU PLAN ENTERPRISE (requireEnterprise, côté serveur) et déclenché par un geste explicite :
// il consomme des crédits IA. Même patron réserve, exécute, règle que server/routes/tenderAi.ts :
// coût pessimiste réservé avant l'appel, réglé sur le coût réel ensuite, remboursé en cas d'échec.
//
// Le serveur RECALCULE la proposition (awardGroupArgument.ts) et ne reçoit du navigateur que le
// maître d'ouvrage visé, le département et, facultativement, l'appel d'offres du cabinet. Sans
// historique de groupements, aucun modèle n'est appelé : rien n'est facturé.
import type { Express } from 'express';
import * as Sentry from '@sentry/node';
import { aiGenerationLimiter } from '../rateLimit';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { requireEnterprise } from '../requireEnterprise';
import { buildArgumentPrompt, loadGroupProposal } from '../awardGroupArgument';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  getTenantPlan: (tenantId: string) => Promise<{ plan: string }>;
  reserveAiCredit: (tenantId: string, estimateCents: number) => Promise<boolean>;
  settleAiCredit: (params: {
    tenantId: string; userId: string; agentId: string | null; conversationId: string | null;
    endpointType: 'tender_ai'; provider: string; model: string; reservedCents: number;
    inputTokens: number; outputTokens: number;
  }) => Promise<{ newBalance: number; costCents: number }>;
  refundAiCredit: (tenantId: string, cents: number) => Promise<void>;
  estimateReserveCents: (provider: string, model: string, inputTokens: number) => Promise<number>;
}

export function registerAwardGroupArgumentRoutes(app: Express, deps: RouteDeps) {
  const { supabaseAdmin, getTenantId, getTenantPlan, reserveAiCredit, settleAiCredit, refundAiCredit, estimateReserveCents } = deps;

  app.post('/api/award-notices/group-proposal/argument', aiGenerationLimiter, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await requireEnterprise(getTenantPlan, tenantId, res))) return;

      const body = req.body || {};
      const department = typeof body.department === 'string' && /^(\d{2,3}|2[AB])$/.test(body.department) ? body.department : undefined;
      let tender: { title?: string; client?: string; description?: string } | null = null;
      if (body.tender_id !== undefined && body.tender_id !== null && body.tender_id !== '') {
        const { data } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tenders').select('id, title, client, description').eq('id', String(body.tender_id)).maybeSingle();
        if (!data) return res.status(404).json({ error: "Appel d'offres introuvable." });
        tender = data;
      }
      const buyerName = (typeof body.buyer === 'string' && body.buyer.trim()) || tender?.client || undefined;

      const proposal = await loadGroupProposal(supabaseAdmin, tenantId, { buyerName, department });
      if (proposal.basis.noticesWithGroup === 0) {
        return res.status(400).json({ error: "Pas encore d'historique de groupements : importez des avis de résultats avant de demander un argumentaire." });
      }

      const { resolveLlmProvider, getTenantAiConfig } = await import('@zinkh/archioffice-agents/server/llm');
      const provider = resolveLlmProvider(await getTenantAiConfig(supabaseAdmin, tenantId));
      const prompt = buildArgumentPrompt(proposal, { buyerName, department, tender });

      const reservedCents = await estimateReserveCents(provider.id, provider.model, Math.ceil(prompt.length / 4));
      if (!(await reserveAiCredit(tenantId, reservedCents))) {
        return res.status(402).json({ error: 'Crédit IA épuisé. Veuillez recharger votre compte.', code: 'NO_TOKENS' });
      }
      let result;
      try {
        result = await provider.chat({ messages: [{ role: 'user', content: prompt }] });
      } catch (e) {
        await refundAiCredit(tenantId, reservedCents).catch(() => {});
        throw e;
      }
      await settleAiCredit({
        tenantId, userId: req.user.id, agentId: null, conversationId: null, endpointType: 'tender_ai',
        provider: provider.id, model: provider.model, reservedCents,
        inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens,
      });

      res.json({ text: result.text.trim(), basis: proposal.basis });
    } catch (e: any) {
      if (e?.code === 'LLM_NOT_CONFIGURED') return res.status(503).json({ error: e.message });
      console.error('Award group argument error:', e?.message);
      Sentry.captureException(e, { tags: { feature: 'award-group-argument' } });
      res.status(500).json({ error: "Échec de la rédaction de l'argumentaire." });
    }
  });
}
