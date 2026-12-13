// ── Double authentification obligatoire pour les administrateurs ────────────
// `aalGuard.ts` impose le second facteur à qui l'a déjà activé. Il laissait
// passer un administrateur qui n'en a jamais créé : le compte le plus puissant
// d'un cabinet (équipe, facturation, exports, jetons d'accès) restait protégé
// par un mot de passe seul, donc exposé à un mot de passe volé ou réutilisé.
//
// Règle : une personne qui est administrateur d'AU MOINS UN cabinet doit avoir
// un facteur vérifié. La double authentification protège le COMPTE, pas un
// cabinet : être administrateur ailleurs suffit. Sans facteur, l'API répond
// 403 MFA_ENROLLMENT_REQUIRED, sauf pour les quelques routes dont l'écran
// d'inscription a besoin. L'interface affiche alors l'inscription TOTP, qui se
// fait directement auprès de Supabase Auth (`supabase.auth.mfa.enroll`) et ne
// passe donc pas par /api.
//
// - Le contrôle ne coûte rien à une personne qui n'est pas administrateur : la
//   lecture des adhésions est celle, déjà mise en cache, du middleware.
// - Une session aal2 prouve l'existence d'un facteur et passe sans appel
//   (`checkSessionAal` ne remonte `noSecondFactor` que si aucun facteur n'existe).
// - Un jeton qui n'a pas la forme d'un JWT Supabase (mcp_at_, ds_at_...) n'est
//   pas jugé ici : sa création exige déjà une session, donc le second facteur.
// - Interrupteur de secours : MFA_REQUIRED_FOR_ADMINS=false (voir CLAUDE.md).
import { listMemberships } from './tenantMemberships';

export const MFA_ENROLLMENT_REQUIRED_CODE = 'MFA_ENROLLMENT_REQUIRED';
export const MFA_ENROLLMENT_REQUIRED_MESSAGE =
  "La double authentification est obligatoire pour les administrateurs. Activez-la depuis votre application d'authentification pour continuer.";

/** Routes accessibles sans second facteur : l'écran d'inscription doit pouvoir démarrer. */
const ENROLLMENT_ALLOWED_PATHS = ['/api/me', '/api/health'];

export function adminMfaEnforced(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = (env.MFA_REQUIRED_FOR_ADMINS ?? '').trim().toLowerCase();
  return !['false', '0', 'off', 'non', 'no'].includes(v);
}

export function enrollmentAllowedPath(pathOnly: string): boolean {
  return ENROLLMENT_ALLOWED_PATHS.some(p => pathOnly === p || pathOnly.startsWith(p + '/'));
}

/**
 * Cette personne doit-elle créer un second facteur avant d'aller plus loin ?
 * `noSecondFactor` vient de `checkSessionAal` : vrai seulement si Supabase a
 * confirmé que le compte n'a aucun facteur vérifié.
 */
export async function isMfaEnrollmentRequired(
  supabaseAdmin: any,
  userId: string,
  noSecondFactor: boolean | undefined,
  env: NodeJS.ProcessEnv = process.env,
): Promise<boolean> {
  if (!noSecondFactor) return false;
  if (!adminMfaEnforced(env)) return false;
  const memberships = await listMemberships(supabaseAdmin, userId);
  return memberships.some(m => m.systemRole === 'admin');
}
