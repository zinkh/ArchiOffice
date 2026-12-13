import { getAccessToken } from './authToken';
import { applyTenantHeader, handleTenantRejection } from './activeTenant';
import { signalTenantSuspended, TENANT_SUSPENDED_CODE } from './tenantSuspended';
import { handleMfaRequired, MFA_REQUIRED_CODE } from './mfaRequired';
import i18n from '../i18n';

export const SERVER_UNAVAILABLE_CODE = 'SERVER_UNAVAILABLE';
const SERVER_UNAVAILABLE_STATUSES = new Set([502, 503, 504]);

export const baseFetchJson = async <T = any>(url: string, options?: RequestInit): Promise<T> => {
  const fetchFn = (window as any)._originalFetch || window.fetch;
  const res = await fetchFn(url, options);

  if (!res.ok) {
    // Most endpoints reply with a JSON body ({ error: "..." }) describing what
    // actually went wrong server-side — surface that instead of a bare status
    // code, which by itself gives no way to tell a 500 apart from another.
    let message = `Failed to fetch ${url}: ${res.status} ${res.statusText}`;
    let code: string | undefined;
    let hasServerMessage = false;
    try {
      const body = await res.json();
      if (body?.error) { message = body.error; hasServerMessage = true; }
      else if (body?.message) { message = body.message; hasServerMessage = true; }
      // Lets a caller branch on a stable machine-readable reason (e.g.
      // 'INSUFFICIENT_SCOPE' from the mail connectors, see
      // server/mailProviderErrors.ts) instead of matching the French
      // error text above.
      code = body?.code;
    } catch {
      // Body wasn't JSON (e.g. an HTML error page) — keep the generic message.
    }
    // 502/503/504 sans corps JSON : c'est la passerelle ou l'hébergeur qui
    // répond à la place du serveur (redémarrage, mise à jour en cours). Un
    // « Failed to fetch /api/projects: 504 » ne dit rien à l'utilisateur ; on
    // lui dit que c'est passager. Un 504 avec un message du serveur (délai d'un
    // service externe, par exemple) garde ce message.
    if (!hasServerMessage && SERVER_UNAVAILABLE_STATUSES.has(res.status)) {
      message = i18n.t('server_unavailable_desc');
      code = SERVER_UNAVAILABLE_CODE;
    }
    // Le cabinet sélectionné n'est plus l'un des siens (départ du cabinet,
    // adhésion révoquée) : on l'oublie et on repart sur le cabinet par défaut
    // du compte, plutôt que de rejouer une requête que le serveur refusera
    // toujours (src/lib/activeTenant.ts).
    if (res.status === 403 && code === 'TENANT_NOT_MEMBER') handleTenantRejection();
    // Cabinet suspendu par le superadmin : l'écran de blocage prend le relais
    // (src/components/TenantSuspendedGate.tsx).
    if (res.status === 403 && code === TENANT_SUSPENDED_CODE) signalTenantSuspended(message);
    // Session sans second facteur alors que le compte en a un : retour à la
    // saisie du code (src/lib/mfaRequired.ts).
    if (res.status === 403 && code === MFA_REQUIRED_CODE) handleMfaRequired();

    const err: any = new Error(message);
    err.status = res.status;
    err.code = code;
    throw err;
  }

  const contentType = res.headers.get('content-type');
  if (!contentType || !contentType.includes('application/json')) {
    const text = await res.text();
    if (text.includes('Please wait while your application starts')) {
      const err: any = new Error(i18n.t('server_unavailable_desc'));
      err.code = SERVER_UNAVAILABLE_CODE;
      throw err;
    }
    throw new Error(`Expected JSON response from ${url} but received ${contentType || 'unknown content type'}`);
  }

  return res.json();
};

export const fetchJson = async <T = any>(url: string, options?: RequestInit): Promise<T> => {
  const headers = new Headers(options?.headers);
  if (options?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  applyTenantHeader(headers);
  return baseFetchJson<T>(url, { ...options, headers });
};

// Authenticated fetch — injecte automatiquement le JWT (Supabase en ligne, local hors-ligne)
export const apiFetch = async <T = any>(url: string, options?: RequestInit): Promise<T> => {
  const token = await getAccessToken();

  const headers = new Headers(options?.headers);
  if (options?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  // Ces appels court-circuitent le window.fetch instrumenté
  // (src/lib/authInterceptor.ts) : l'en-tête de cabinet doit donc être posé
  // ici aussi, sans quoi la moitié de l'application travaillerait sur le
  // cabinet par défaut et l'autre sur le cabinet sélectionné.
  applyTenantHeader(headers);
  return baseFetchJson<T>(url, { ...options, headers });
};

// Téléchargement authentifié d'un fichier (pièce jointe, export) : un simple
// lien <a href="/api/..."> part sans le jeton de session ni l'en-tête de
// cabinet, et le serveur répond « Authentification requise ». On passe donc
// par fetch, avec les mêmes en-têtes qu'apiFetch, et on rend le contenu brut.
export const apiFetchBlob = async (url: string, options?: RequestInit): Promise<Blob> => {
  const token = await getAccessToken();
  const headers = new Headers(options?.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  applyTenantHeader(headers);
  const fetchFn = (window as any)._originalFetch || window.fetch;
  const res: Response = await fetchFn(url, { ...options, headers });
  if (!res.ok) {
    let message = `Failed to fetch ${url}: ${res.status} ${res.statusText}`;
    let code: string | undefined;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
      else if (body?.message) message = body.message;
      code = body?.code;
    } catch {
      if (SERVER_UNAVAILABLE_STATUSES.has(res.status)) {
        message = i18n.t('server_unavailable_desc');
        code = SERVER_UNAVAILABLE_CODE;
      }
    }
    if (res.status === 403 && code === 'TENANT_NOT_MEMBER') handleTenantRejection();
    if (res.status === 403 && code === TENANT_SUSPENDED_CODE) signalTenantSuspended(message);
    if (res.status === 403 && code === MFA_REQUIRED_CODE) handleMfaRequired();
    const err: any = new Error(message);
    err.status = res.status;
    err.code = code;
    throw err;
  }
  return res.blob();
};

/** Propose au navigateur d'enregistrer un Blob sous le nom donné. */
export function saveBlobAs(blob: Blob, filename: string): void {
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}
