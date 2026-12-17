// Suppression de TOUS les facteurs de double authentification d'un compte, par
// l'API d'administration de Supabase Auth. Partagée par la réinitialisation faite
// par un administrateur (POST /api/team/:id/reset-mfa, server/routes/team.ts) et
// par la récupération par code e-mail (server/mfaEmailRecovery.ts) : les deux
// doivent s'arrêter de la même façon en cas d'échec partiel, jamais un succès
// partiel présenté comme complet.
//
// Supprimer un facteur vérifié ferme aussi les sessions ouvertes du compte
// (comportement de auth-js, voir equipe-tenants.md « À faire » 6).

export type RemoveFactorsResult =
  | { ok: true; removed: number; total: number }
  | { ok: false; stage: 'list' | 'delete'; removed: number; total: number; message: string };

export async function removeAllMfaFactors(
  supabaseAdmin: any,
  userId: string,
  logTag: string,
): Promise<RemoveFactorsResult> {
  const { data: listed, error: listErr } = await supabaseAdmin.auth.admin.mfa.listFactors({ userId });
  if (listErr) {
    console.error(`${logTag} list failed:`, listErr.message);
    return { ok: false, stage: 'list', removed: 0, total: 0, message: listErr.message };
  }
  const factors: Array<{ id: string }> = listed?.factors ?? [];
  let removed = 0;
  for (const factor of factors) {
    const { error: deleteErr } = await supabaseAdmin.auth.admin.mfa.deleteFactor({ id: factor.id, userId });
    if (deleteErr) {
      console.error(`${logTag} delete failed:`, deleteErr.message);
      return { ok: false, stage: 'delete', removed, total: factors.length, message: deleteErr.message };
    }
    removed += 1;
  }
  return { ok: true, removed, total: factors.length };
}
