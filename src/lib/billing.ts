export type PlanId = 'trial' | 'starter' | 'pro' | 'enterprise';

export interface PlanLimits {
  projects: number; // 999 = unlimited
  users: number;
  documents: number;
  storage_mb: number;
}

export interface Plan {
  id: PlanId;
  name: string;
  price_monthly: number; // EUR cents; 0 = free or contact sales
  limits: PlanLimits;
  features: string[];
  highlight?: boolean;
}

export const PLANS: Record<PlanId, Plan> = {
  trial: {
    id: 'trial',
    name: 'Essai gratuit',
    price_monthly: 0,
    limits: { projects: 3, users: 1, documents: 999, storage_mb: 100 },
    features: ['Essai de 14 jours', '3 projets', '1 utilisateur', 'Documents illimités', '100 Mo de stockage'],
  },
  starter: {
    id: 'starter',
    name: 'Starter',
    price_monthly: 2900,
    limits: { projects: 10, users: 2, documents: 999, storage_mb: 5000 },
    features: ['10 projets', '2 utilisateurs', 'Documents illimités', '5 Go de stockage', 'ArchiOffice Drive (synchronisation du poste)', '0,50 € de crédit IA par mois'],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    price_monthly: 5900,
    limits: { projects: 999, users: 10, documents: 999, storage_mb: 50000 },
    features: ['Projets illimités', '10 utilisateurs', 'Documents illimités', '50 Go de stockage', 'ArchiOffice Drive (synchronisation du poste)', 'Analyse IA des offres reçues', '2 € de crédit IA par mois'],
    highlight: true,
  },
  enterprise: {
    id: 'enterprise',
    name: 'Entreprise',
    price_monthly: 0,
    limits: { projects: 999, users: 999, documents: 999, storage_mb: 500000 },
    features: ['Tout ce qui est inclus dans Pro', 'Utilisateurs illimités', '500 Go de stockage, extensible sur devis', 'Agents IA (chat, voix, e-mails, appels d\'offres)', 'Rédaction assistée : notices, faisabilité, notes de réunion', 'Espace de dépôt des offres', '10 € de crédit IA par mois'],
  },
};

export const PLAN_ORDER: PlanId[] = ['trial', 'starter', 'pro', 'enterprise'];

// Single source of truth for plan limits, shared between the frontend
// (pricing/usage display) and the backend (quota enforcement). Includes an
// `expired` entry — not a real PlanId — used to zero out quotas once a
// trial has lapsed (see GET /api/billing/status).
export const PLAN_LIMITS: Record<string, PlanLimits> = {
  ...Object.fromEntries(PLAN_ORDER.map(id => [id, PLANS[id].limits])),
  expired: { projects: 0, users: 0, documents: 0, storage_mb: 0 },
};

export function isPlanAtLeast(currentPlan: string, requiredPlan: PlanId): boolean {
  const ci = PLAN_ORDER.indexOf(currentPlan as PlanId);
  const ri = PLAN_ORDER.indexOf(requiredPlan);
  if (ci === -1 || ri === -1) return false;
  return ci >= ri;
}

export function formatPrice(cents: number): string {
  if (cents === 0) return 'Gratuit';
  return `${(cents / 100).toFixed(0)} €`;
}
