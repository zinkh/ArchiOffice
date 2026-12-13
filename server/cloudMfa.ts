// Double authentification (TOTP) des connexions au cloud depuis le poste de
// bureau. Les trois routes qui ouvraient une session cloud par mot de passe
// (server/cloudLinkRoutes.ts : lier un poste, le reconnecter ; server/
// localCloudUpgrade.ts : passer d'un compte local au cloud) ignoraient le
// second facteur : `signInWithPassword` rend une session de niveau aal1, et le
// jeton de rafraîchissement qu'elles stockaient donnait alors accès aux
// données du cabinet sans jamais demander le code.
//
// Le parcours est en deux temps, dans la même route :
//   1. mot de passe correct ET compte protégé -> réponse 202 avec un jeton de
//      défi (`mfa_ticket`), sans rien écrire ni stocker ;
//   2. la même route reçoit `mfaTicket` + `mfaCode` -> le code est vérifié sur la
//      session déjà ouverte (même client Supabase, gardé en mémoire), et le
//      reste de la route se déroule sur une session aal2.
//
// Le défi n'existe qu'en mémoire : 5 minutes, 5 essais, usage unique, lié à la
// route et à l'adresse. Le mot de passe n'y est pas conservé (le client Supabase
// garde la session, pas le secret). Toute impossibilité de contrôler le niveau
// d'authentification REFUSE la connexion : un échec silencieux ouvrirait la porte.
import crypto from 'crypto';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { captchaTokenFrom, cloudSignInErrorMessage } from './turnstile';

export type CloudMfaFlow = 'link' | 'reconnect' | 'upgrade';

export const MFA_TICKET_TTL_MS = 5 * 60_000;
export const MFA_MAX_ATTEMPTS = 5;
const MAX_PENDING_CHALLENGES = 20;

interface PendingChallenge {
  client: SupabaseClient;
  factorId: string;
  flow: CloudMfaFlow;
  email: string;
  expiresAt: number;
  attempts: number;
}

const pending = new Map<string, PendingChallenge>();

export type CloudSignInResult =
  | { ok: true; client: SupabaseClient; session: Session }
  | { ok: false; status: number; body: Record<string, unknown> };

export interface CloudSignInParams {
  flow: CloudMfaFlow;
  email: string;
  password?: string;
  captchaToken?: unknown;
  mfaTicket?: unknown;
  mfaCode?: unknown;
  createClient: () => SupabaseClient;
  /** Message quand Supabase refuse l'identifiant sans dire pourquoi. */
  invalidCredentialsMessage: string;
}

function refuse(status: number, error: string, code?: string): CloudSignInResult {
  return { ok: false, status, body: code ? { error, code } : { error } };
}

const MFA_CHECK_FAILED = 'Vérification du double facteur impossible. Réessayez dans un instant.';

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function purgeExpired(now: number): void {
  for (const [ticket, entry] of pending) {
    if (entry.expiresAt <= now) pending.delete(ticket);
  }
}

function storeChallenge(entry: PendingChallenge): string {
  purgeExpired(Date.now());
  // Plafond de défis simultanés : le serveur est local, mais un défi retient une
  // session Supabase ouverte, autant ne pas en accumuler sans limite.
  while (pending.size >= MAX_PENDING_CHALLENGES) {
    const oldest = pending.keys().next().value;
    if (oldest === undefined) break;
    pending.delete(oldest);
  }
  const ticket = crypto.randomBytes(24).toString('hex');
  pending.set(ticket, entry);
  return ticket;
}

async function verifyChallenge(params: CloudSignInParams, ticket: string): Promise<CloudSignInResult> {
  const now = Date.now();
  purgeExpired(now);
  const entry = pending.get(ticket);
  if (!entry || entry.flow !== params.flow || entry.email !== normalizeEmail(params.email)) {
    return refuse(401, 'La vérification a expiré. Recommencez la connexion.', 'MFA_EXPIRED');
  }

  const code = typeof params.mfaCode === 'string' ? params.mfaCode.trim() : '';
  if (!/^\d{6}$/.test(code)) {
    // Un code mal formé ne consomme pas d'essai : rien n'a été présenté à Supabase.
    return refuse(400, 'Saisissez le code à 6 chiffres de votre application d\'authentification.', 'MFA_CODE_FORMAT');
  }

  entry.attempts += 1;
  const { error } = await entry.client.auth.mfa.challengeAndVerify({ factorId: entry.factorId, code });
  if (error) {
    if (entry.attempts >= MFA_MAX_ATTEMPTS) {
      pending.delete(ticket);
      return refuse(401, 'Trop de tentatives. Recommencez la connexion.', 'MFA_EXPIRED');
    }
    return refuse(401, 'Code invalide. Vérifiez votre application d\'authentification et réessayez.', 'MFA_INVALID');
  }

  // Usage unique : le défi est consommé dès que le code est bon.
  pending.delete(ticket);

  // Ne jamais supposer que la vérification a élevé la session : on le constate.
  const { data: session } = await entry.client.auth.getSession();
  if (!session.session) return refuse(502, MFA_CHECK_FAILED);
  const { data: aal, error: aalError } = await entry.client.auth.mfa.getAuthenticatorAssuranceLevel(session.session.access_token);
  if (aalError || aal?.currentLevel !== 'aal2') return refuse(502, MFA_CHECK_FAILED);

  return { ok: true, client: entry.client, session: session.session };
}

/**
 * Ouvre la session cloud d'un compte, second facteur compris. Rend soit la
 * session (aal2 si le compte est protégé), soit la réponse à renvoyer telle
 * quelle : 202 `{ mfa_required, mfa_ticket }` pour demander le code, ou un refus.
 */
export async function signInCloudWithMfa(params: CloudSignInParams): Promise<CloudSignInResult> {
  if (typeof params.mfaTicket === 'string' && params.mfaTicket) {
    return verifyChallenge(params, params.mfaTicket);
  }

  let client: SupabaseClient;
  try {
    client = params.createClient();
  } catch (err: any) {
    return refuse(500, err.message);
  }

  const { data, error } = await client.auth.signInWithPassword({
    email: params.email,
    password: params.password || '',
    options: { captchaToken: captchaTokenFrom(params.captchaToken) },
  });
  if (error || !data.session) {
    return refuse(401, cloudSignInErrorMessage(error?.message, params.invalidCredentialsMessage));
  }

  const { data: aal, error: aalError } = await client.auth.mfa.getAuthenticatorAssuranceLevel(data.session.access_token);
  if (aalError || !aal) return refuse(502, MFA_CHECK_FAILED);

  if (aal.nextLevel === 'aal2' && aal.currentLevel !== 'aal2') {
    const { data: factors, error: factorsError } = await client.auth.mfa.listFactors();
    // `totp` ne liste que les facteurs vérifiés.
    const factor = factors?.totp?.[0];
    if (factorsError || !factor) {
      return refuse(
        403,
        "Ce compte est protégé par un second facteur que l'application de bureau ne prend pas en charge. Utilisez l'application web.",
        'MFA_UNSUPPORTED',
      );
    }
    const ticket = storeChallenge({
      client,
      factorId: factor.id,
      flow: params.flow,
      email: normalizeEmail(params.email),
      expiresAt: Date.now() + MFA_TICKET_TTL_MS,
      attempts: 0,
    });
    return { ok: false, status: 202, body: { mfa_required: true, mfa_ticket: ticket } };
  }

  return { ok: true, client, session: data.session };
}

/** Pour les tests : vide le registre des défis en attente. */
export function resetPendingCloudMfaChallenges(): void {
  pending.clear();
}
