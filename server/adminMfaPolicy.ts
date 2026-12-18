// ── Double authentification obligatoire pour les administrateurs ────────────
// `aalGuard.ts` impose le second facteur à qui l'a déjà activé. Il laissait
// passer un administrateur qui n'en a jamais créé : le compte le plus puissant
// d'un cabinet (équipe, facturation, exports, jetons d'accès) restait protégé
// par un mot de passe seul, donc exposé à un mot de passe volé ou réutilisé.
//
// Règle : le second facteur est exigé quand la personne est administrateur du
// cabinet SERVI par la requête (en-tête X-Tenant-Id, à défaut son cabinet par
// défaut). Les autres rôles (gérant, chef de projet, collaborateur, invité)
// peuvent l'activer en option, sans blocage. Sans facteur, l'API répond 403
// MFA_ENROLLMENT_REQUIRED, sauf pour les quelques routes dont l'écran
// d'inscription a besoin. L'interface affiche alors l'inscription TOTP, qui se
// fait directement auprès de Supabase Auth (`supabase.auth.mfa.enroll`) et ne
// passe donc pas par /api ; elle propose aussi de continuer dans un cabinet où
// la personne n'est pas administrateur.
//
// Avant décembre 2026, être administrateur d'UN cabinet suffisait à bloquer le
// compte partout : un collaborateur qui avait créé son propre cabinet à
// l'inscription (agencySetup) se voyait réclamer le second facteur dans le
// cabinet où il n'est que membre. Les pouvoirs d'administrateur ne s'exercent
// que dans le cabinet servi (requireTenantAdmin lit le cabinet actif), d'où la
// règle par cabinet.
//
// Exception qui garde la protection des administrateurs : un jeton persistant
// (connexion MCP, appareil desktop, clé d'automatisation, liaison Telegram)
// peut ensuite viser un autre cabinet que celui de la session qui l'a créé.
// Sa création exige donc le second facteur dès que la personne est
// administrateur d'au moins un cabinet (CREDENTIAL_ISSUING_ROUTES).
//
// - Le contrôle ne coûte rien à une personne qui n'est pas administrateur : la
//   lecture des adhésions est celle, déjà mise en cache, du middleware.
// - Une session aal2 prouve l'existence d'un facteur et passe sans appel
//   (`checkSessionAal` ne remonte `noSecondFactor` que si aucun facteur n'existe).
// - Un jeton qui n'a pas la forme d'un JWT Supabase (mcp_at_, ds_at_...) n'est
//   pas jugé ici : sa création exige déjà le second facteur (voir ci-dessus).
// - Interrupteur de secours : MFA_REQUIRED_FOR_ADMINS=false (voir CLAUDE.md).
import { listMemberships } from './tenantMemberships';

export const MFA_ENROLLMENT_REQUIRED_CODE = 'MFA_ENROLLMENT_REQUIRED';
export const MFA_ENROLLMENT_REQUIRED_MESSAGE =
  "La double authentification est obligatoire pour les administrateurs de ce cabinet. Activez-la depuis votre application d'authentification pour continuer.";

/** Routes accessibles sans second facteur : l'écran d'inscription doit pouvoir démarrer. */
const ENROLLMENT_ALLOWED_PATHS = ['/api/me', '/api/health'];

/**
 * Routes qui créent un jeton persistant capable de servir un autre cabinet que
 * celui de la session : elles exigent le second facteur de quiconque est
 * administrateur d'au moins un cabinet.
 */
const CREDENTIAL_ISSUING_ROUTES: Array<{ method: string; path: string }> = [
  { method: 'POST', path: '/api/mcp/authorize' },
  { method: 'POST', path: '/api/desktop/v1/devices' },
  { method: 'POST', path: '/api/automation/api-keys' },
  { method: 'POST', path: '/api/telegram/link-code' },
];

export function adminMfaEnforced(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = (env.MFA_REQUIRED_FOR_ADMINS ?? '').trim().toLowerCase();
  return !['false', '0', 'off', 'non', 'no'].includes(v);
}

export function enrollmentAllowedPath(pathOnly: string): boolean {
  return ENROLLMENT_ALLOWED_PATHS.some(p => pathOnly === p || pathOnly.startsWith(p + '/'));
}

export function issuesPersistentCredential(method: string, pathOnly: string): boolean {
  const m = (method || '').toUpperCase();
  return CREDENTIAL_ISSUING_ROUTES.some(r => r.method === m && pathOnly === r.path);
}

/**
 * Cette personne doit-elle créer un second facteur avant d'aller plus loin ?
 * `noSecondFactor` vient de `checkSessionAal` : vrai seulement si Supabase a
 * confirmé que le compte n'a aucun facteur vérifié.
 * `activeTenantId` : le cabinet servi (déjà validé contre les adhésions), `null`
 * pour le cabinet par défaut. `issuesCredential` : la requête crée un jeton
 * persistant (voir `issuesPersistentCredential`).
 */
export async function isMfaEnrollmentRequired(
  supabaseAdmin: any,
  userId: string,
  noSecondFactor: boolean | undefined,
  context: { activeTenantId?: string | null; issuesCredential?: boolean } = {},
  env: NodeJS.ProcessEnv = process.env,
): Promise<boolean> {
  if (!noSecondFactor) return false;
  if (!adminMfaEnforced(env)) return false;
  const memberships = await listMemberships(supabaseAdmin, userId);
  if (!memberships.length) return false;
  if (context.issuesCredential && memberships.some(m => m.systemRole === 'admin')) return true;
  // Même choix que resolveActiveTenantId : l'en-tête validé, sinon le cabinet par défaut.
  const served = context.activeTenantId
    ? memberships.find(m => m.tenantId === context.activeTenantId)
    : memberships[0];
  return served?.systemRole === 'admin';
}
