// ── Surveillance du volume de requêtes par identité ─────────────────────────
// Réponse au scénario des fuites de l'administration fiscale : un compte (ou un
// jeton) compromis a pu lancer des millions de requêtes d'extraction sans que
// personne ne soit prévenu. Les limiteurs de rateLimit.ts protègent des routes
// précises ; rien ne bornait le reste de /api ni ne signalait un comportement
// anormal.
//
// Trois garde-fous, montés au point de passage unique de l'authentification
// (server.ts, `proceed`), donc valables pour une session, un jeton MCP, un
// appareil desktop, une clé d'automatisation, Telegram :
//   1. Volume par minute et par heure, par personne (ou jeton) : alerte à
//      mi-parcours, refus 429 au plafond.
//   2. Énumération : nombre d'identifiants (UUID) distincts visités en
//      10 minutes. Un humain ouvre quelques dossiers ; un aspirateur parcourt
//      des centaines d'identifiants.
//   3. Jetons invalides par IP : chaque jeton invalide coûte un appel à
//      Supabase, et c'est la voie du sondage de jetons.
//
// Chaque franchissement déclenche UNE alerte (dédoublonnée), jamais un silence.
// Les compteurs vivent en mémoire de l'instance : avec plusieurs instances, le
// plafond effectif est multiplié par leur nombre, ce qui reste borné.
// Tous les seuils se règlent par l'environnement (voir CLAUDE.md).

export type WatchKind = 'minute' | 'hour' | 'enumeration' | 'auth_failures';
export type WatchLevel = 'warning' | 'blocked';

export interface WatchAlert {
  kind: WatchKind;
  level: WatchLevel;
  /** Identifiant de la personne, du jeton ou de l'IP surveillée. */
  subject: string;
  tenantId: string | null;
  count: number;
  limit: number;
  /** Exemple de chemin concerné, sans paramètres de requête. */
  path: string | null;
}

export interface WatchVerdict {
  allowed: boolean;
  retryAfterSeconds?: number;
  kind?: WatchKind;
}

export interface WatchLimits {
  perMinute: number;
  perHour: number;
  distinctIds10Min: number;
  authFailures15Min: number;
  /** Part du plafond à partir de laquelle l'alerte « warning » part, sans refus. */
  warnRatio: number;
}

const MINUTE = 60_000;
const TEN_MINUTES = 10 * MINUTE;
const HOUR = 60 * MINUTE;
const AUTH_WINDOW = 15 * MINUTE;
const ALERT_COOLDOWN = HOUR;
// Au-delà, on balaie les entrées expirées pour que la mémoire reste bornée.
const MAX_TRACKED = 5000;

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

function envNumber(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

export function limitsFromEnv(): WatchLimits {
  return {
    perMinute: envNumber('REQUEST_WATCH_PER_MINUTE', 600),
    perHour: envNumber('REQUEST_WATCH_PER_HOUR', 12_000),
    distinctIds10Min: envNumber('REQUEST_WATCH_DISTINCT_IDS_10MIN', 1_500),
    authFailures15Min: envNumber('REQUEST_WATCH_AUTH_FAILURES', 30),
    warnRatio: Math.min(0.95, envNumber('REQUEST_WATCH_WARN_RATIO', 0.5)),
  };
}

interface Counter {
  minuteStart: number;
  minuteCount: number;
  hourStart: number;
  hourCount: number;
  idsStart: number;
  ids: Set<string>;
  lastSeen: number;
}

interface FailureCounter {
  start: number;
  count: number;
  lastSeen: number;
}

export interface RequestWatch {
  /** À appeler pour chaque requête authentifiée. */
  record(input: {
    subject: string;
    tenantId: string | null;
    path: string;
    /** Un appareil de synchronisation desktop fait légitimement beaucoup plus de requêtes. */
    multiplier?: number;
  }): WatchVerdict;
  /** L'IP est-elle bloquée pour trop de jetons invalides ? À appeler AVANT de résoudre un jeton. */
  isAuthBlocked(ip: string): WatchVerdict;
  /** À appeler à chaque jeton refusé. */
  recordAuthFailure(ip: string, path: string): void;
  /** Vide les compteurs (tests). */
  reset(): void;
}

export function createRequestWatch(opts: {
  limits?: Partial<WatchLimits>;
  onAlert: (alert: WatchAlert) => void;
  now?: () => number;
}): RequestWatch {
  const limits: WatchLimits = { ...limitsFromEnv(), ...opts.limits };
  const now = opts.now ?? Date.now;
  const counters = new Map<string, Counter>();
  const failures = new Map<string, FailureCounter>();
  const lastAlert = new Map<string, number>();

  function alert(a: WatchAlert): void {
    const key = `${a.kind}:${a.level}:${a.subject}`;
    const t = now();
    const prev = lastAlert.get(key);
    if (prev !== undefined && t - prev < ALERT_COOLDOWN) return;
    lastAlert.set(key, t);
    try {
      opts.onAlert(a);
    } catch {
      // Une alerte qui échoue ne doit jamais faire échouer la requête.
    }
  }

  function sweep(): void {
    const t = now();
    if (counters.size > MAX_TRACKED) {
      for (const [k, c] of counters) if (t - c.lastSeen > HOUR) counters.delete(k);
    }
    if (failures.size > MAX_TRACKED) {
      for (const [k, c] of failures) if (t - c.lastSeen > AUTH_WINDOW) failures.delete(k);
    }
    if (lastAlert.size > MAX_TRACKED) {
      for (const [k, at] of lastAlert) if (t - at > ALERT_COOLDOWN) lastAlert.delete(k);
    }
  }

  // Alerte « warning » à mi-plafond, « blocked » au plafond. Renvoie vrai si bloqué.
  function check(
    kind: WatchKind,
    count: number,
    limit: number,
    ctx: Pick<WatchAlert, 'subject' | 'tenantId' | 'path'>,
  ): boolean {
    if (count > limit) {
      alert({ kind, level: 'blocked', count, limit, ...ctx });
      return true;
    }
    if (count >= Math.ceil(limit * limits.warnRatio)) {
      alert({ kind, level: 'warning', count, limit, ...ctx });
    }
    return false;
  }

  return {
    record({ subject, tenantId, path, multiplier = 1 }) {
      const t = now();
      sweep();
      let c = counters.get(subject);
      if (!c) {
        c = { minuteStart: t, minuteCount: 0, hourStart: t, hourCount: 0, idsStart: t, ids: new Set(), lastSeen: t };
        counters.set(subject, c);
      }
      if (t - c.minuteStart >= MINUTE) { c.minuteStart = t; c.minuteCount = 0; }
      if (t - c.hourStart >= HOUR) { c.hourStart = t; c.hourCount = 0; }
      if (t - c.idsStart >= TEN_MINUTES) { c.idsStart = t; c.ids = new Set(); }
      c.lastSeen = t;
      c.minuteCount += 1;
      c.hourCount += 1;

      const idMax = Math.ceil(limits.distinctIds10Min * multiplier);
      // Au-delà du plafond on cesse de mémoriser : le verdict est déjà acquis.
      if (c.ids.size <= idMax) {
        for (const id of path.match(UUID_RE) ?? []) c.ids.add(id.toLowerCase());
      }

      const ctx = { subject, tenantId, path };
      const blockedKind: WatchKind | null =
        check('enumeration', c.ids.size, idMax, ctx) ? 'enumeration'
        : check('hour', c.hourCount, Math.ceil(limits.perHour * multiplier), ctx) ? 'hour'
        : check('minute', c.minuteCount, Math.ceil(limits.perMinute * multiplier), ctx) ? 'minute'
        : null;
      if (!blockedKind) return { allowed: true };

      const remainingMs =
        blockedKind === 'minute' ? MINUTE - (t - c.minuteStart)
        : blockedKind === 'hour' ? HOUR - (t - c.hourStart)
        : TEN_MINUTES - (t - c.idsStart);
      return { allowed: false, kind: blockedKind, retryAfterSeconds: Math.max(1, Math.ceil(remainingMs / 1000)) };
    },

    isAuthBlocked(ip) {
      const f = failures.get(ip);
      if (!f) return { allowed: true };
      const t = now();
      if (t - f.start >= AUTH_WINDOW) { failures.delete(ip); return { allowed: true }; }
      if (f.count > limits.authFailures15Min) {
        return { allowed: false, kind: 'auth_failures', retryAfterSeconds: Math.max(1, Math.ceil((AUTH_WINDOW - (t - f.start)) / 1000)) };
      }
      return { allowed: true };
    },

    recordAuthFailure(ip, path) {
      const t = now();
      sweep();
      let f = failures.get(ip);
      if (!f || t - f.start >= AUTH_WINDOW) {
        f = { start: t, count: 0, lastSeen: t };
        failures.set(ip, f);
      }
      f.count += 1;
      f.lastSeen = t;
      check('auth_failures', f.count, limits.authFailures15Min, { subject: ip, tenantId: null, path });
    },

    reset() {
      counters.clear();
      failures.clear();
      lastAlert.clear();
    },
  };
}

const KIND_LABEL: Record<WatchKind, string> = {
  minute: 'volume par minute',
  hour: 'volume par heure',
  enumeration: "énumération d'identifiants",
  auth_failures: 'jetons invalides répétés',
};

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] as string));
}

export function describeAlert(a: WatchAlert): { subject: string; html: string } {
  const blocked = a.level === 'blocked';
  const subject = `${blocked ? '[ArchiOffice] Accès bloqué' : '[ArchiOffice] Activité inhabituelle'} : ${KIND_LABEL[a.kind]}`;
  const html =
    `<p>${blocked ? 'Un compte a atteint le plafond et ses requêtes sont refusées.' : 'Un compte approche du plafond de requêtes.'}</p>` +
    '<ul>' +
    `<li>Type : ${escapeHtml(KIND_LABEL[a.kind])}</li>` +
    `<li>Identité : ${escapeHtml(a.subject)}</li>` +
    (a.tenantId ? `<li>Cabinet : ${escapeHtml(a.tenantId)}</li>` : '') +
    `<li>Mesure : ${a.count} pour un plafond de ${a.limit}</li>` +
    (a.path ? `<li>Exemple de route : ${escapeHtml(a.path)}</li>` : '') +
    '</ul>' +
    '<p>Si cette activité n\'est pas attendue, révoquez les jetons de cette personne et réinitialisez son mot de passe.</p>';
  return { subject, html };
}
