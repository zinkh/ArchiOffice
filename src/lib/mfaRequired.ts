// Le serveur refuse en 403 MFA_REQUIRED une session de niveau aal1 d'un compte
// protégé par TOTP (server/aalGuard.ts). Normalement l'interface ne l'atteint
// jamais : UserContext constate le niveau avant d'appeler l'API et affiche la
// saisie du code. Ce refus n'arrive que si la session a perdu son niveau
// pendant l'usage (autre appareil, session renouvelée sans le second facteur).
//
// Réponse : recharger la page, ce qui rejoue le contrôle de UserContext et
// ramène à l'écran de vérification, plutôt que d'afficher une erreur générique
// sur chaque écran. Un seul rechargement par fenêtre de 30 s : si le serveur
// continuait de refuser, on ne boucle pas.

export const MFA_REQUIRED_CODE = 'MFA_REQUIRED';
export const MFA_RELOAD_KEY = 'archioffice:mfa-reload-at';
export const MFA_RELOAD_MIN_INTERVAL_MS = 30_000;

interface MfaReloadDeps {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  now: () => number;
  reload: () => void;
}

function browserDeps(): MfaReloadDeps | null {
  try {
    return {
      getItem: (key) => window.sessionStorage.getItem(key),
      setItem: (key, value) => window.sessionStorage.setItem(key, value),
      now: () => Date.now(),
      reload: () => window.location.reload(),
    };
  } catch {
    // Hors navigateur (tests) ou stockage refusé : rien à faire.
    return null;
  }
}

/** Recharge la page pour revenir à la saisie du code. Rend vrai si elle a été rechargée. */
export function handleMfaRequired(deps: MfaReloadDeps | null = browserDeps()): boolean {
  if (!deps) return false;
  const now = deps.now();
  let last = 0;
  try {
    last = Number(deps.getItem(MFA_RELOAD_KEY)) || 0;
  } catch {
    last = 0;
  }
  if (now - last < MFA_RELOAD_MIN_INTERVAL_MS) return false;
  try {
    deps.setItem(MFA_RELOAD_KEY, String(now));
  } catch {
    // Sans mémoire du rechargement, on préfère ne pas risquer une boucle.
    return false;
  }
  deps.reload();
  return true;
}

/**
 * Inspecte une réponse /api passée par `window.fetch` et réagit à MFA_REQUIRED.
 * Ne lit jamais le corps de la réponse d'origine : seule une copie l'est, et
 * seulement sur un 403.
 */
export function inspectForMfaRequired(res: Response): void {
  if (res.status !== 403) return;
  res.clone().json().then((body) => {
    if (body?.code === MFA_REQUIRED_CODE) handleMfaRequired();
  }).catch(() => {
    // Corps non JSON : pas un refus de second facteur.
  });
}
