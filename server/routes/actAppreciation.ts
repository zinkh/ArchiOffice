// Rédaction assistée d'une appréciation de critère (ACT, F6) : une PROPOSITION de texte, jamais enregistrée ici.
//
//  - Le modèle ne reçoit que les notes et les observations saisies par l'architecte (src/lib/actAppreciation.ts) ;
//    sans observations la demande est refusée (400), pour qu'il n'invente rien.
//  - Le texte proposé n'entre dans l'offre que par une action explicite de l'écran (« Insérer »). La route n'écrit RIEN.
//  - Facturé comme les autres IA d'appel d'offres (`tender_ai`) : réserve, exécute, règle ; remboursement si le modèle échoue.
import type { Express } from 'express';
import * as Sentry from '@sentry/node';
import { aiGenerationLimiter } from '../rateLimit';
import { assertTenantEntity } from '../assertTenantEntity';
import { construireConsigne, nettoyerProposition, validerDemande } from '../../src/lib/actAppreciation';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  reserveAiCredit: (tenantId: string, estimateCents: number) => Promise<boolean>;
  settleAiCredit: (params: {
    tenantId: string; userId: string; agentId: string | null; conversationId: string | null;
    endpointType: 'tender_ai'; provider: string; model: string; reservedCents: number;
    inputTokens: number; outputTokens: number;
  }) => Promise<{ newBalance: number; costCents: number }>;
  refundAiCredit: (tenantId: string, cents: number) => Promise<void>;
  estimateReserveCents: (provider: string, model: string, inputTokens: number) => Promise<number>;
}

const SYSTEM = 'Tu es un assistant de rédaction pour un architecte français. Tu rédiges des appréciations sobres, factuelles, sans rien inventer.';
const MAX_TOKENS = 700;

export function registerActAppreciationRoutes(app: Express, deps: RouteDeps) {
  const { supabaseAdmin, getTenantId, reserveAiCredit, settleAiCredit, refundAiCredit, estimateReserveCents } = deps;

  app.post('/api/projects/:projectId/act-appreciation', aiGenerationLimiter, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await assertTenantEntity(supabaseAdmin, 'projects', req.params.projectId, tenantId))) {
        return res.status(404).json({ error: 'Affaire introuvable pour ce cabinet.' });
      }
      const erreur = validerDemande(req.body);
      if (erreur) return res.status(400).json({ error: erreur, code: 'DEMANDE_INVALIDE' });

      const consigne = construireConsigne(req.body);
      const { resolveLlmProvider, getTenantAiConfig } = await import('@zinkh/archioffice-agents/server/llm');
      const provider = resolveLlmProvider(await getTenantAiConfig(supabaseAdmin, tenantId));
      const reservedCents = await estimateReserveCents(provider.id, provider.model, Math.ceil((consigne.length + SYSTEM.length) / 4) + MAX_TOKENS);
      if (!(await reserveAiCredit(tenantId, reservedCents))) {
        return res.status(402).json({ error: 'Crédit IA épuisé. Veuillez recharger votre compte.', code: 'NO_TOKENS' });
      }
      let result;
      try {
        result = await provider.chat({ system: SYSTEM, messages: [{ role: 'user', content: consigne }], maxTokens: MAX_TOKENS });
      } catch (e) {
        await refundAiCredit(tenantId, reservedCents).catch(() => {});
        throw e;
      }
      await settleAiCredit({
        tenantId, userId: req.user.id, agentId: null, conversationId: null, endpointType: 'tender_ai',
        provider: provider.id, model: provider.model, reservedCents,
        inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens,
      });
      const proposition = nettoyerProposition(result.text);
      if (!proposition) return res.status(502).json({ error: 'Le modèle n\'a rien proposé. Réessayez.', code: 'REPONSE_VIDE' });
      res.json({ proposition, genere_par_ia: true });
    } catch (e: any) {
      if (e?.code === 'LLM_NOT_CONFIGURED') return res.status(503).json({ error: e.message });
      console.error('[POST /api/projects/:projectId/act-appreciation]', e?.message);
      Sentry.captureException(e, { tags: { feature: 'act-appreciation' } });
      res.status(500).json({ error: 'Rédaction impossible : ' + e.message });
    }
  });
}
