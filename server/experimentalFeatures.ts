// Fonctions expérimentales : coupées par défaut, activées cabinet par cabinet par le
// superadmin de la plateforme (back-office, fiche du cabinet). Un administrateur de
// cabinet ne peut pas les activer lui-même : le navigateur n'a que la lecture de `tenants`.
//
// En cas de doute (colonne absente, base injoignable), la fonction reste coupée.
export const EXPERIMENTAL_FEATURES = ['project_review'] as const;
export type ExperimentalFeature = (typeof EXPERIMENTAL_FEATURES)[number];
export const FEATURE_DISABLED_CODE = 'FEATURE_DISABLED';

export const isExperimentalFeature = (value: unknown): value is ExperimentalFeature =>
  (EXPERIMENTAL_FEATURES as readonly unknown[]).includes(value);

/** Fonctions activées pour ce cabinet. Une clé inconnue, retirée du code depuis, est ignorée. */
export async function enabledFeatures(supabaseAdmin: any, tenantId: string | null | undefined): Promise<ExperimentalFeature[]> {
  if (!tenantId) return [];
  try {
    const { data, error } = await supabaseAdmin.from('tenants').select('experimental_features').eq('id', tenantId).maybeSingle();
    if (error) { console.warn('[fonctions expérimentales]', error.message); return []; }
    return Array.isArray(data?.experimental_features) ? data.experimental_features.filter(isExperimentalFeature) : [];
  } catch (e: any) {
    console.warn('[fonctions expérimentales]', e?.message);
    return [];
  }
}
export const hasFeature = async (supabaseAdmin: any, tenantId: string, feature: ExperimentalFeature): Promise<boolean> =>
  (await enabledFeatures(supabaseAdmin, tenantId)).includes(feature);

/** Garde de routes : 403 tant que la fonction n'est pas activée pour le cabinet servi. */
export function requireFeature(supabaseAdmin: any, getTenantId: (userId: string) => Promise<string>, feature: ExperimentalFeature) {
  return async (req: any, res: any, next: any) => {
    try {
      if (await hasFeature(supabaseAdmin, await getTenantId(req.user.id), feature)) return next();
      res.status(403).json({ code: FEATURE_DISABLED_CODE, error: 'Cette fonction expérimentale n’est pas activée pour votre cabinet. Demandez-la au support ArchiOffice.' });
    } catch (e) { next(e); }
  };
}
