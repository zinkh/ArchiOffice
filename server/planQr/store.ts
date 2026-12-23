// Liens publics des plans (table plan_qr_links) : création, révocation, suppression d'un indice.
import crypto from 'crypto';

export const TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;

export class PlanQrUnavailableError extends Error {
  constructor() { super('Le QR code des plans demande une mise à jour de la base.'); }
}

function verifier(error: any): void {
  if (!error) return;
  if (['42P01', 'PGRST205'].includes(error.code)) throw new PlanQrUnavailableError();
  throw error;
}

export async function lienActif(db: any, tenantId: string, planId: string): Promise<any | null> {
  const { data, error } = await db.from('plan_qr_links').select('*')
    .eq('tenant_id', tenantId).eq('plan_id', planId).is('revoked_at', null).maybeSingle();
  verifier(error);
  return data ?? null;
}

/** Le lien actif du plan, créé au besoin : deux impressions d'un même indice portent le même QR code. */
export async function assurerLien(db: any, tenantId: string, plan: any, userId: string): Promise<any> {
  const existant = await lienActif(db, tenantId, plan.id);
  if (existant) return existant;
  const lien = {
    token: crypto.randomBytes(16).toString('base64url'),
    tenant_id: tenantId, project_id: plan.project_id, plan_id: plan.id, anchor_plan_id: plan.id,
    plan_name: plan.name, plan_index: plan.index || 'A', plan_version: plan.version ?? 1, plan_date: plan.uploaded_at,
    created_by: userId, revoked_at: null,
  };
  const { error } = await db.from('plan_qr_links').insert(lien);
  if (error?.code === '23505') {
    const concurrent = await lienActif(db, tenantId, plan.id);
    if (concurrent) return concurrent;
  }
  verifier(error);
  return lien;
}

export async function revoquerLien(db: any, tenantId: string, planId: string): Promise<void> {
  const { error } = await db.from('plan_qr_links').update({ revoked_at: new Date().toISOString() })
    .eq('tenant_id', tenantId).eq('plan_id', planId).is('revoked_at', null);
  verifier(error);
}

/**
 * Après la suppression d'un plan : ses indices suivants sont rattachés à l'indice précédent et les QR codes déjà
 * imprimés restent reliés à la suite. Sans cela, un ancien indice pourrait être annoncé « à jour ».
 */
export async function recoudreSuite(db: any, tenantId: string, plan: { id: string; parent_id?: string | null }): Promise<void> {
  const { data: suivants, error } = await db.from('plans').select('id').eq('tenant_id', tenantId).eq('parent_id', plan.id);
  if (error) throw error;
  if (suivants?.length) {
    const { error: errPlans } = await db.from('plans').update({ parent_id: plan.parent_id ?? null }).eq('tenant_id', tenantId).eq('parent_id', plan.id);
    if (errPlans) throw errPlans;
  }
  const ancre = suivants?.[0]?.id ?? plan.parent_id;
  if (!ancre) return;
  const { error: errLiens } = await db.from('plan_qr_links').update({ anchor_plan_id: ancre }).eq('tenant_id', tenantId).eq('anchor_plan_id', plan.id);
  if (errLiens && !['42P01', 'PGRST205'].includes(errLiens.code)) throw errLiens;
}
