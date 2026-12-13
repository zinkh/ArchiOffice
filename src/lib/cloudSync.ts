import { storeLocalSession, LocalSession } from './authToken';
import { apiFetch } from './api';

export interface ExportConflict {
  table: string;
  rowCount: number;
  error: string;
}

export interface ExportJobStatus {
  status: 'running' | 'done' | 'error';
  tablesDone: number;
  tablesTotal: number;
  currentTable: string | null;
  rowsDone: number;
  filesDone: number;
  error: string | null;
  conflicts: ExportConflict[];
}

async function parseJsonOrThrow(res: Response): Promise<any> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${res.status} ${res.statusText}`);
  return data;
}

export async function checkCloudLinkStatus(): Promise<{ linked: boolean; importCompleted: boolean | null; email: string | null }> {
  const res = await fetch('/api/auth/cloud-link-status');
  return parseJsonOrThrow(res);
}

/**
 * Rétablit la session cloud (jeton de rafraîchissement expiré ou révoqué)
 * d'un poste déjà lié — voir server/cloudLinkRoutes.ts. Ne demande que le
 * mot de passe : l'email est déjà fixé par le lien existant.
 */
export async function reconnectCloud(password: string, captchaToken?: string, mfa?: CloudMfaAnswer): Promise<{ ok: true } | CloudMfaChallenge> {
  return apiFetch('/api/auth/cloud-link-reconnect', {
    method: 'POST',
    body: JSON.stringify(mfa ? { mfaTicket: mfa.ticket, mfaCode: mfa.code } : { password, captchaToken }),
  });
}

/**
 * Second facteur (TOTP) des connexions au cloud : le serveur répond d'abord
 * `{ mfa_required, mfa_ticket }` (202) quand le compte est protégé, puis la même
 * route reçoit le jeton et le code (server/cloudMfa.ts). Le mot de passe et le
 * jeton Turnstile ne sont PAS renvoyés à la seconde étape : le jeton de défi les remplace.
 */
export interface CloudMfaChallenge {
  mfa_required: true;
  mfa_ticket: string;
}

export interface CloudMfaAnswer {
  ticket: string;
  code: string;
}

export function isCloudMfaChallenge(result: unknown): result is CloudMfaChallenge {
  return !!result && typeof result === 'object' && (result as CloudMfaChallenge).mfa_required === true
    && typeof (result as CloudMfaChallenge).mfa_ticket === 'string';
}

export async function cloudLink(
  email: string,
  password: string,
  localPassword: string,
  captchaToken?: string,
  mfa?: CloudMfaAnswer,
): Promise<(LocalSession & { importJobId: string }) | CloudMfaChallenge> {
  const res = await fetch('/api/auth/cloud-link', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(mfa
      ? { email, localPassword, mfaTicket: mfa.ticket, mfaCode: mfa.code }
      : { email, password, localPassword, captchaToken }),
  });
  const result = await parseJsonOrThrow(res);
  if (isCloudMfaChallenge(result)) return result;
  storeLocalSession({ access_token: result.access_token, user: result.user });
  return result;
}

/**
 * Relance l'import initial après un échec. Le compte local et le lien cloud
 * existent déjà (posés par cloudLink() avant même que l'import ne démarre),
 * donc une session locale valide est disponible — apiFetch() l'ajoute comme
 * partout ailleurs dans l'application, contrairement à cloudLink() ci-dessus
 * qui s'exécute avant qu'aucune session n'existe.
 */
export async function retryImport(): Promise<{ importJobId: string }> {
  return apiFetch('/api/auth/cloud-link-retry-import', { method: 'POST' });
}

export interface ImportJobWarning {
  table: string;
  rowCount: number;
  message: string;
}

export interface ImportJobStatus {
  status: 'running' | 'done' | 'error';
  tablesDone: number;
  tablesTotal: number;
  currentTable: string | null;
  rowsDone: number;
  filesDone: number;
  error: string | null;
  warnings: ImportJobWarning[];
}

export async function getImportProgress(jobId: string): Promise<ImportJobStatus> {
  const res = await fetch(`/api/auth/cloud-link-import/${jobId}`);
  return parseJsonOrThrow(res);
}

export interface SyncStatusResponse {
  linked: boolean;
  lastSyncAt: string | null;
  pendingPushCount: number;
  isOnline: boolean;
  lastError: string | null;
}

export async function getSyncStatus(): Promise<SyncStatusResponse> {
  try {
    return await apiFetch<SyncStatusResponse>('/api/sync/status');
  } catch {
    return { linked: false, lastSyncAt: null, pendingPushCount: 0, isOnline: false, lastError: null };
  }
}

export async function triggerSyncNow(): Promise<void> {
  await apiFetch('/api/sync/now', { method: 'POST' });
}

/**
 * Switches an already-configured local-only install (server/localAuthRoutes.ts)
 * to a cloud-linked one, keeping the data already captured locally — see
 * server/localCloudUpgrade.ts. Requires an active local session (unlike
 * cloudLink() above, which runs before any session exists).
 */
export async function upgradeToCloud(
  email: string,
  password: string,
  captchaToken?: string,
  mfa?: CloudMfaAnswer,
): Promise<(LocalSession & { exportJobId: string; importJobId: string }) | CloudMfaChallenge> {
  const result = await apiFetch<(LocalSession & { exportJobId: string; importJobId: string }) | CloudMfaChallenge>('/api/auth/cloud-link-upgrade', {
    method: 'POST',
    body: JSON.stringify(mfa ? { email, mfaTicket: mfa.ticket, mfaCode: mfa.code } : { email, password, captchaToken }),
  });
  if (isCloudMfaChallenge(result)) return result;
  storeLocalSession({ access_token: result.access_token, user: result.user });
  return result;
}

export async function getExportProgress(jobId: string): Promise<ExportJobStatus> {
  const res = await fetch(`/api/auth/cloud-link-upgrade-export/${jobId}`);
  return parseJsonOrThrow(res);
}
