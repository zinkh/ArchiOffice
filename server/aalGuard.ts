// Contrôle du second facteur côté serveur. Jusqu'ici l'authentification de
// /api ne validait que le JWT (`auth.getUser`) : une session de niveau `aal1`
// (mot de passe seul) d'un compte protégé par TOTP ouvrait toute l'API, le code
// n'étant exigé que par l'interface React (src/UserContext.tsx). Un client qui
// n'utilise pas cette interface (script, jeton récupéré, poste de bureau lié
// avant le second facteur) contournait donc la double authentification.
//
// Règle : si le compte a un second facteur à passer (`nextLevel === 'aal2'`) et
// que la session n'est pas `aal2`, la requête est refusée en 403 MFA_REQUIRED.
// La décision est celle de Supabase (`getAuthenticatorAssuranceLevel`), la même
// que prend l'interface : pas de liste de types de facteurs à deviner ici.
//
// - Une session déjà `aal2` (revendication `aal` du JWT, que `getUser` vient de
//   valider) passe sans appel supplémentaire : le cas courant ne coûte rien.
// - Une session `aal1` coûte un appel à Supabase, mis en cache 60 s par personne
//   quand le compte n'a PAS de second facteur (le cas courant des comptes sans MFA).
//   Un refus n'est jamais mis en cache.
// - Si le niveau ne peut pas être lu, on REFUSE (503) : un échec silencieux ouvrirait la porte.
// - Un jeton qui n'a pas la forme d'un JWT Supabase (pas de revendication `aal`)
//   n'est pas jugé ici : un vrai jeton de session en porte toujours une.
import type { SupabaseClient } from '@supabase/supabase-js';

export const MFA_REQUIRED_CODE = 'MFA_REQUIRED';
export const MFA_CHECK_FAILED_CODE = 'MFA_CHECK_FAILED';
export const AAL_CACHE_TTL_MS = 60_000;
const AAL_CACHE_MAX_ENTRIES = 5_000;

export type AalVerdict =
  // `noSecondFactor` : Supabase a confirmé que le compte n'a AUCUN facteur vérifié
  // (jamais posé pour un jeton qui n'est pas un JWT de session). C'est ce que lit
  // adminMfaPolicy.ts pour exiger l'inscription d'un administrateur.
  | { ok: true; noSecondFactor?: boolean }
  | { ok: false; status: number; body: { error: string; code: string } };

// Personne -> fin de validité de « pas de second facteur à passer ».
const noSecondFactorUntil = new Map<string, number>();

/** Revendication `aal` d'un JWT, sans le revérifier (getUser vient de le faire). */
export function aalClaim(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return typeof payload?.aal === 'string' ? payload.aal : null;
  } catch {
    return null;
  }
}

function remember(userId: string, now: number): void {
  if (noSecondFactorUntil.size >= AAL_CACHE_MAX_ENTRIES) {
    // Purge des périmées, puis de la plus ancienne si ce n'est pas assez.
    for (const [id, until] of noSecondFactorUntil) if (until <= now) noSecondFactorUntil.delete(id);
    if (noSecondFactorUntil.size >= AAL_CACHE_MAX_ENTRIES) {
      const oldest = noSecondFactorUntil.keys().next().value;
      if (oldest !== undefined) noSecondFactorUntil.delete(oldest);
    }
  }
  noSecondFactorUntil.set(userId, now + AAL_CACHE_TTL_MS);
}

export async function checkSessionAal(
  supabaseAdmin: SupabaseClient,
  userId: string,
  token: string,
): Promise<AalVerdict> {
  const claim = aalClaim(token);
  if (claim === null || claim === 'aal2') return { ok: true };

  const now = Date.now();
  const cachedUntil = noSecondFactorUntil.get(userId);
  if (cachedUntil !== undefined && cachedUntil > now) return { ok: true, noSecondFactor: true };

  let data: { currentLevel: string | null; nextLevel: string | null } | null = null;
  let failed = false;
  try {
    const result = await supabaseAdmin.auth.mfa.getAuthenticatorAssuranceLevel(token);
    if (result.error || !result.data) failed = true;
    else data = result.data;
  } catch {
    failed = true;
  }
  if (failed || !data) {
    return {
      ok: false,
      status: 503,
      body: { error: 'Vérification du double facteur impossible. Réessayez dans un instant.', code: MFA_CHECK_FAILED_CODE },
    };
  }

  if (data.nextLevel === 'aal2' && data.currentLevel !== 'aal2') {
    noSecondFactorUntil.delete(userId);
    return {
      ok: false,
      status: 403,
      body: { error: 'Double authentification requise : saisissez le code de votre application d\'authentification.', code: MFA_REQUIRED_CODE },
    };
  }

  remember(userId, now);
  return { ok: true, noSecondFactor: true };
}

/** Pour les tests : vide le cache. */
export function resetAalCache(): void {
  noSecondFactorUntil.clear();
}
