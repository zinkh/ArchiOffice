// IP réelle du visiteur derrière un hébergeur managé (DigitalOcean App Platform, etc.).
//
// Derrière un CDN puis le routeur de la plateforme, `req.ip` (calculé à partir de
// `trust proxy`) peut être l'adresse d'un nœud d'infrastructure partagé par de
// nombreux visiteurs : les compteurs par IP (jetons invalides, limiteurs publics)
// seraient alors mutualisés. La plateforme pose l'IP réelle dans un en-tête dédié
// (`do-connecting-ip` sur App Platform).
//
// L'en-tête n'est lu que si `CLIENT_IP_HEADER` le nomme : sans cette variable, rien
// ne change (local, Electron, autre hébergement), car l'en-tête serait falsifiable
// par un client qui atteint directement le serveur.
//
// `CLIENT_IP_DEBUG=true` journalise (au plus une fois par minute) les valeurs
// brutes, pour vérifier en production quel en-tête porte l'IP réelle.
import net from 'node:net';

const DEBUG_INTERVAL_MS = 60_000;
let lastDebugAt = 0;

/** Premier élément valide d'un en-tête éventuellement multi-valeurs, sinon null. */
export function parseHeaderIp(raw: unknown): string | null {
  const first = (Array.isArray(raw) ? raw[0] : String(raw ?? '')).split(',')[0]?.trim();
  return first && net.isIP(first) ? first : null;
}

export function resolveClientIp(req: any, headerName = process.env.CLIENT_IP_HEADER): string {
  const name = headerName?.trim().toLowerCase();
  const fromHeader = name ? parseHeaderIp(req.headers?.[name]) : null;
  return fromHeader || req.ip || req.socket?.remoteAddress || '';
}

/**
 * Middleware : fait de `req.ip` l'IP réelle quand `CLIENT_IP_HEADER` est réglée.
 * Un seul point de correction pour tous les usages (limiteurs, jetons invalides, Turnstile).
 */
export function clientIpMiddleware() {
  return (req: any, _res: any, next: any) => {
    if (process.env.CLIENT_IP_DEBUG === 'true' && Date.now() - lastDebugAt > DEBUG_INTERVAL_MS) {
      lastDebugAt = Date.now();
      console.info('[clientIp]', JSON.stringify({
        reqIp: req.ip,
        xForwardedFor: req.headers['x-forwarded-for'] ?? null,
        doConnectingIp: req.headers['do-connecting-ip'] ?? null,
        cfConnectingIp: req.headers['cf-connecting-ip'] ?? null,
        header: process.env.CLIENT_IP_HEADER ?? null,
      }));
    }
    if (process.env.CLIENT_IP_HEADER) {
      const ip = resolveClientIp(req);
      if (ip && ip !== req.ip) Object.defineProperty(req, 'ip', { value: ip, configurable: true });
    }
    next();
  };
}
