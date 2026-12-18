// Récupération de la double authentification par un code envoyé par e-mail,
// pour la personne qui n'a plus accès à son application TOTP (téléphone perdu,
// cassé, hors de portée).
//
// Parcours : la personne est connectée en `aal1` (son mot de passe est donc déjà
// vérifié), elle demande un code, le reçoit sur l'adresse de SON compte et le
// saisit. Supabase ne peut pas accorder `aal2` avec un code e-mail : le code sert
// à SUPPRIMER ses facteurs (API d'administration), après quoi elle se reconnecte
// et recrée un facteur (MfaEnrollmentGate, obligatoire pour les administrateurs).
//
// Compromis assumé : pour cette voie, la boîte mail remplace le second facteur.
// Garde-fous (à ne pas défaire) :
//  - l'adresse destinataire est celle du jeton de session, JAMAIS une valeur du corps ;
//  - code à 8 chiffres, 10 minutes, usage unique, 5 essais, empreinte salée seulement ;
//  - 30 s entre deux envois, 3 envois par heure et par personne ;
//  - chaque usage est tracé (journal d'activité de chaque cabinet, admin_audit_log)
//    et la personne ET les administrateurs de ses cabinets sont prévenus par e-mail ;
//  - interrupteur de secours : MFA_EMAIL_RECOVERY=false.
// État en mémoire, comme server/cloudMfa.ts : un redémarrage ne fait perdre qu'un
// code en attente, la personne en redemande un.
import crypto from 'node:crypto';
import type { Express } from 'express';
import { sendPlatformMail } from './mailer';
import { removeAllMfaFactors } from './mfaFactors';
import { logAdminAction } from './adminAudit';
import { aalClaim } from './aalGuard';
import { listMembershipsWithTenants, listTenantAdminIds } from './tenantMemberships';

export const MFA_RECOVERY_REQUEST_PATH = '/api/auth/mfa-recovery/request';
export const MFA_RECOVERY_CONFIRM_PATH = '/api/auth/mfa-recovery/confirm';

export const CODE_TTL_MS = 10 * 60_000;
export const MAX_ATTEMPTS = 5;
export const RESEND_MIN_MS = 30_000;
export const MAX_SENDS_PER_HOUR = 3;
const HOUR_MS = 60 * 60_000;
const CODE_LENGTH = 8;
const MAX_PENDING = 5_000;

const escapeHtml = (v: string) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

/** Ces deux routes se passent du second facteur : c'est précisément ce qui manque à la personne. */
export function isMfaRecoveryPath(pathOnly: string): boolean {
  return pathOnly === MFA_RECOVERY_REQUEST_PATH || pathOnly === MFA_RECOVERY_CONFIRM_PATH;
}

/** Interrupteur de secours : MFA_EMAIL_RECOVERY=false coupe la fonction. */
export function mfaEmailRecoveryEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = (env.MFA_EMAIL_RECOVERY ?? '').trim().toLowerCase();
  return !['false', '0', 'off', 'non', 'no'].includes(v);
}

interface PendingCode { salt: string; hash: string; expiresAt: number; attempts: number }

const pending = new Map<string, PendingCode>();
const sendLog = new Map<string, number[]>();

/** Pour les tests : vide l'état en mémoire. */
export function resetMfaEmailRecoveryState(): void {
  pending.clear();
  sendLog.clear();
}

function hashCode(salt: string, userId: string, code: string): string {
  return crypto.createHash('sha256').update(`${salt}:${userId}:${code}`).digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function purgeExpired(now: number): void {
  if (pending.size < MAX_PENDING) return;
  for (const [id, entry] of pending) if (entry.expiresAt <= now) pending.delete(id);
  if (pending.size >= MAX_PENDING) {
    const oldest = pending.keys().next().value;
    if (oldest !== undefined) pending.delete(oldest);
  }
}

/** « j***@exemple.fr » : assez pour reconnaître la boîte, pas pour la deviner. */
export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return '***';
  return `${local.slice(0, 1)}***@${domain}`;
}

function bearerToken(req: any): string {
  const h = String(req.headers?.authorization ?? '');
  return h.toLowerCase().startsWith('bearer ') ? h.slice(7).trim() : '';
}

interface Deps {
  supabaseAdmin: any;
  logActivity?: (tenantId: string, userId: string, userName: string, action: string, target: string, targetId: string, targetType: string, category: string) => any;
  getUserName?: (tenantId: string, userId: string, email?: string) => Promise<string>;
}

/** Contrôles communs aux deux routes : fonction active, session de personne, pas déjà en aal2. */
function precheck(req: any): { status: number; body: Record<string, unknown> } | null {
  if (!mfaEmailRecoveryEnabled()) {
    return { status: 403, body: { error: "La récupération par e-mail est désactivée sur cette instance. Contactez votre administrateur.", code: 'MFA_EMAIL_RECOVERY_DISABLED' } };
  }
  // Un jeton mcp_at_, ds_at_... ne porte pas d'adresse : seule une vraie session de personne passe.
  if (!req.user?.id || typeof req.user?.email !== 'string' || !req.user.email.includes('@')) {
    return { status: 401, body: { error: 'Connectez-vous avec votre mot de passe pour utiliser ce parcours.', code: 'SESSION_REQUIRED' } };
  }
  if (aalClaim(bearerToken(req)) === 'aal2') {
    return { status: 409, body: { error: "Votre session est déjà vérifiée par la double authentification : ce parcours n'est pas nécessaire.", code: 'MFA_RECOVERY_NOT_NEEDED' } };
  }
  return null;
}

export function registerMfaEmailRecoveryRoutes(app: Express, { supabaseAdmin, logActivity, getUserName }: Deps) {
  // 1. Envoi d'un code à l'adresse du compte.
  app.post(MFA_RECOVERY_REQUEST_PATH, async (req: any, res: any) => {
    try {
      const refused = precheck(req);
      if (refused) return res.status(refused.status).json(refused.body);
      const userId: string = req.user.id;
      const email: string = req.user.email;
      const now = Date.now();

      const recent = (sendLog.get(userId) ?? []).filter((t) => now - t < HOUR_MS);
      const last = recent.length ? recent[recent.length - 1] : 0;
      if (last && now - last < RESEND_MIN_MS) {
        const retryAfterSeconds = Math.ceil((RESEND_MIN_MS - (now - last)) / 1000);
        return res.status(429).json({ error: `Patientez ${retryAfterSeconds} s avant de redemander un code.`, code: 'MFA_RECOVERY_TOO_SOON', retryAfterSeconds });
      }
      if (recent.length >= MAX_SENDS_PER_HOUR) {
        return res.status(429).json({ error: "Trop de codes demandés. Réessayez dans une heure.", code: 'MFA_RECOVERY_LIMIT' });
      }

      const { data: listed, error: listErr } = await supabaseAdmin.auth.admin.mfa.listFactors({ userId });
      if (listErr) {
        console.error('[mfa-recovery/request] list failed:', listErr.message);
        return res.status(502).json({ error: "Les facteurs de votre compte n'ont pas pu être lus. Réessayez dans un instant." });
      }
      if (!(listed?.factors ?? []).length) {
        return res.status(409).json({ error: "Aucune double authentification n'est active sur ce compte.", code: 'NO_SECOND_FACTOR' });
      }

      const code = String(crypto.randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, '0');
      const salt = crypto.randomBytes(16).toString('hex');
      purgeExpired(now);
      pending.set(userId, { salt, hash: hashCode(salt, userId, code), expiresAt: now + CODE_TTL_MS, attempts: 0 });

      const sent = await sendPlatformMail(
        email,
        'Votre code de récupération ArchiOffice',
        `<div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
          <p>Bonjour,</p>
          <p>Vous avez demandé à récupérer l'accès à votre compte ArchiOffice sans votre application d'authentification. Votre code, valable 10 minutes :</p>
          <p style="font-size: 28px; letter-spacing: 6px; font-weight: bold; font-family: monospace;">${escapeHtml(code)}</p>
          <p>Une fois ce code saisi, votre double authentification actuelle sera supprimée et vous devrez en configurer une nouvelle.</p>
          <p style="color: #666; font-size: 14px;">Si vous n'êtes pas à l'origine de cette demande, ne communiquez ce code à personne, changez votre mot de passe sans attendre et prévenez votre administrateur.</p>
        </div>`,
      );
      if (!sent) {
        pending.delete(userId);
        return res.status(502).json({ error: "L'e-mail n'a pas pu être envoyé. Réessayez plus tard ou contactez votre administrateur.", code: 'MFA_RECOVERY_EMAIL_FAILED' });
      }

      sendLog.set(userId, [...recent, now]);
      return res.json({ success: true, sentTo: maskEmail(email), expiresInSeconds: CODE_TTL_MS / 1000 });
    } catch (e: any) {
      console.error('[POST /api/auth/mfa-recovery/request]', e);
      return res.status(500).json({ error: "Échec de l'envoi du code." });
    }
  });

  // 2. Saisie du code : supprime les facteurs du compte.
  app.post(MFA_RECOVERY_CONFIRM_PATH, async (req: any, res: any) => {
    try {
      const refused = precheck(req);
      if (refused) return res.status(refused.status).json(refused.body);
      const userId: string = req.user.id;
      const email: string = req.user.email;
      const now = Date.now();

      const code = String(req.body?.code ?? '').replace(/\s+/g, '');
      const invalid = () => res.status(400).json({ error: 'Code invalide ou expiré.', code: 'MFA_RECOVERY_CODE_INVALID' });
      if (!new RegExp(`^\\d{${CODE_LENGTH}}$`).test(code)) return invalid();

      const entry = pending.get(userId);
      if (!entry || entry.expiresAt <= now) {
        pending.delete(userId);
        return invalid();
      }
      if (!safeEqualHex(hashCode(entry.salt, userId, code), entry.hash)) {
        entry.attempts += 1;
        if (entry.attempts >= MAX_ATTEMPTS) {
          pending.delete(userId);
          return res.status(429).json({ error: 'Trop d\'essais. Demandez un nouveau code.', code: 'MFA_RECOVERY_LOCKED' });
        }
        return res.status(400).json({ error: 'Code invalide ou expiré.', code: 'MFA_RECOVERY_CODE_INVALID', attemptsLeft: MAX_ATTEMPTS - entry.attempts });
      }

      // Usage unique : consommé AVANT toute écriture.
      pending.delete(userId);
      const outcome = await removeAllMfaFactors(supabaseAdmin, userId, '[mfa-recovery/confirm]');
      if (!outcome.ok) {
        const partial = outcome.stage === 'delete' ? ` après ${outcome.removed} facteur(s) supprimé(s) sur ${outcome.total}` : '';
        return res.status(502).json({ error: `La réinitialisation s'est arrêtée${partial}. Demandez un nouveau code.`, removed: outcome.removed });
      }

      await afterRecovery({ supabaseAdmin, logActivity, getUserName }, userId, email, outcome.removed);
      return res.json({ success: true, removed: outcome.removed });
    } catch (e: any) {
      console.error('[POST /api/auth/mfa-recovery/confirm]', e);
      return res.status(500).json({ error: 'Échec de la récupération de la double authentification.' });
    }
  });
}

/**
 * Traces et alertes APRÈS la suppression des facteurs. Meilleur effort : un
 * échec ici ne défait pas la réinitialisation, il est seulement journalisé.
 */
async function afterRecovery(deps: Deps, userId: string, email: string, removed: number): Promise<void> {
  const { supabaseAdmin, logActivity, getUserName } = deps;
  let memberships: Awaited<ReturnType<typeof listMembershipsWithTenants>> = [];
  try {
    memberships = await listMembershipsWithTenants(supabaseAdmin, userId);
  } catch (e: any) {
    console.error('[mfa-recovery] memberships failed:', e?.message || e);
  }

  if (logActivity && getUserName) {
    for (const m of memberships) {
      try {
        const name = await getUserName(m.tenantId, userId, email);
        await logActivity(
          m.tenantId, userId, name,
          `Récupération de la double authentification par code e-mail de ${name}`, name, userId, 'user', 'Équipe',
        );
      } catch (e: any) {
        console.error('[mfa-recovery] activity log failed:', e?.message || e);
      }
    }
  }

  try {
    await logAdminAction(supabaseAdmin, { id: userId, email }, 'security.mfa_email_recovery', memberships[0]?.tenantId ?? null, {
      factorsRemoved: removed,
      tenants: memberships.map((m) => m.tenantId),
    });
  } catch (e: any) {
    console.error('[mfa-recovery] audit failed:', e?.message || e);
  }

  // Alertes : la personne, puis les administrateurs de chacun de ses cabinets.
  const when = new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' });
  try {
    await sendPlatformMail(
      email,
      'Votre double authentification ArchiOffice a été réinitialisée',
      `<div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <p>Bonjour,</p>
        <p>Le ${escapeHtml(when)}, un code reçu sur cette adresse a servi à supprimer la double authentification de votre compte ArchiOffice. Vous devez en configurer une nouvelle à votre prochaine connexion.</p>
        <p style="color: #666; font-size: 14px;">Si vous n'êtes pas à l'origine de cette opération, changez votre mot de passe sans attendre et prévenez votre administrateur.</p>
      </div>`,
    );
  } catch (e: any) {
    console.error('[mfa-recovery] mail to user failed:', e?.message || e);
  }

  try {
    const adminIds = new Set<string>();
    for (const m of memberships) {
      for (const id of await listTenantAdminIds(supabaseAdmin, m.tenantId)) if (id !== userId) adminIds.add(id);
    }
    if (!adminIds.size) return;
    const { data: profiles } = await supabaseAdmin.from('profiles').select('email').in('id', [...adminIds]);
    const recipients = [...new Set(((profiles || []) as { email: string | null }[]).map((p) => p.email).filter(Boolean) as string[])];
    if (!recipients.length) return;
    await sendPlatformMail(
      recipients.join(','),
      'Alerte sécurité : double authentification récupérée par e-mail',
      `<div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <p>Bonjour,</p>
        <p>Le ${escapeHtml(when)}, <strong>${escapeHtml(email)}</strong> a supprimé sa double authentification à l'aide d'un code reçu par e-mail. Cette personne devra en configurer une nouvelle à sa prochaine connexion.</p>
        <p style="color: #666; font-size: 14px;">Si cette opération vous paraît suspecte, contactez la personne par un autre moyen et faites réinitialiser son mot de passe.</p>
      </div>`,
    );
  } catch (e: any) {
    console.error('[mfa-recovery] mail to admins failed:', e?.message || e);
  }
}
