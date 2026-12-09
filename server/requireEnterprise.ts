// Réservation d'une fonctionnalité au plan Enterprise, contrôlée côté serveur.
// Une période d'essai expirée (`expired`) ou tout autre plan est refusé : le
// message de l'écran n'est qu'un confort, ce contrôle fait foi.
import type { Response } from 'express';

export const ENTERPRISE_ONLY_MESSAGE = 'Cette fonctionnalité est réservée au plan Enterprise.';

type PlanLookup = (tenantId: string) => Promise<{ plan: string }>;

/** Renvoie true si le cabinet est en Enterprise ; sinon répond 403 et renvoie false. */
export async function requireEnterprise(getTenantPlan: PlanLookup, tenantId: string, res: Response, message = ENTERPRISE_ONLY_MESSAGE): Promise<boolean> {
  const { plan } = await getTenantPlan(tenantId);
  if (plan === 'enterprise') return true;
  res.status(403).json({ error: message, code: 'ENTERPRISE_ONLY' });
  return false;
}
