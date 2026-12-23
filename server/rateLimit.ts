// Shared rate limiters for the unauthenticated, internet-reachable public
// routes flagged by the security audit — sign-up, password recovery, and
// local login had no brute-force/spam protection at all (only trust proxy +
// Supabase's own auth endpoints were protected, this app's own routes weren't).
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

// Sign-up / resend-confirmation / forgot-password: generous enough for a real
// user retrying a typo, tight enough to stop mass account creation or an
// email-bombing loop against one address.
export const publicAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de tentatives. Veuillez réessayer plus tard.' },
});

// Local (offline/Electron) login — bcrypt comparison per attempt, so this
// also caps CPU spent on a brute-force loop even though the server now only
// listens on loopback.
export const localLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de tentatives de connexion. Veuillez réessayer plus tard.' },
});

// AI generation endpoints bill against the tenant's credit balance, but that
// balance is only deducted *after* a generation completes — a burst of
// concurrent requests can run past a balance check before the first deduction
// lands. Cap request rate independent of the credit system, keyed by user so
// one abusive account can't starve others sharing the Gemini API key.
export const aiGenerationLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 12,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: any) => req.user?.id || ipKeyGenerator(req.ip || ''),
  message: { error: 'Trop de requêtes IA. Veuillez patienter avant de réessayer.' },
});

// Génération du CCTP lot par lot : un appel par lot (jusqu'à 40) enchaînés par
// le navigateur, trop pour aiGenerationLimiter. Le plafond reste par personne.
export const cctpLotLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: any) => req.user?.id || ipKeyGenerator(req.ip || ''),
  message: { error: 'Trop de requêtes IA. Veuillez patienter avant de réessayer.' },
});

// Relais de tuiles IGN de l'étude de faisabilité (/api/feasibility/map-tile) :
// un extrait de carte en demande une cinquantaine (fond + parcellaire), et
// chaque réglage changé le recompose. Le plafond laisse une composition
// confortable tout en empêchant d'utiliser le relais comme aspirateur de tuiles.
export const mapTileLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 600,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: any) => req.user?.id || ipKeyGenerator(req.ip || ''),
  message: { error: 'Trop de tuiles demandées. Patientez quelques instants.' },
});

// Photo insérée par lien dans une proposition (/api/feasibility/photo-from-url) :
// le serveur télécharge une image publique pour le compte de la personne.
export const photoUrlLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: any) => req.user?.id || ipKeyGenerator(req.ip || ''),
  message: { error: 'Trop de liens traités. Patientez quelques instants.' },
});

// Brouillons enregistrés depuis la fenêtre de rédaction : plus fréquents qu'un envoi
// (on enregistre plusieurs fois le même message), sans rien faire partir du cabinet.
export const mailDraftLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: any) => req.user?.id || ipKeyGenerator(req.ip || ''),
  message: { error: 'Trop de brouillons enregistrés. Veuillez réessayer plus tard.' },
});

// Outbound mail relays a tenant's own SMTP credentials — still worth capping
// so a compromised/misused account can't be turned into a spam cannon.
export const sendEmailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: any) => req.user?.id || ipKeyGenerator(req.ip || ''),
  message: { error: 'Trop d\'emails envoyés. Veuillez réessayer plus tard.' },
});

// Serveur d'autorisation OAuth du lien MCP (Gemini Spark) — non authentifié
// par nature (Gemini ne détient pas encore de jeton au moment où il appelle
// /oauth/mcp/register et /token), donc capé par IP comme le webhook de
// paiement ci-dessous plutôt que par utilisateur.
export const mcpOAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: any) => ipKeyGenerator(req.ip || ''),
  message: { error: 'Trop de tentatives. Veuillez réessayer plus tard.' },
});

// L'endpoint MCP lui-même (/mcp) : authentifié par un jeton d'accès propre à
// la liaison (voir mcp/store.ts), pas par le middleware /api habituel, donc
// hors de portée d'aiGenerationLimiter. Keyé sur le jeton présenté plutôt que
// sur l'IP : plusieurs cabinets peuvent partager la même IP sortante côté
// infrastructure Google, un plafond par IP les pénaliserait tous ensemble.
export const mcpToolLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: any) => req.headers.authorization || ipKeyGenerator(req.ip || ''),
  message: { error: 'Trop de requêtes. Veuillez patienter avant de réessayer.' },
});

// The Stancer payment webhook is unauthenticated by necessity (it's called by
// Stancer, not a logged-in user) and its handler re-fetches the payment from
// Stancer's API for every call — an unbounded flood of requests here both
// hammers our own server and burns calls against our Stancer API key. Capped
// by IP well above any plausible legitimate delivery rate.
export const billingWebhookLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: any) => ipKeyGenerator(req.ip || ''),
  message: { error: 'Too many requests' },
});

// Portail public de dépôt des offres (/api/public/depot/*) : atteint par des
// entreprises sans compte, le jeton du lien étant la seule barrière. Deux
// plafonds distincts, tous deux par IP :
//   - lectures (contexte, pièces du DCE) : confortable pour un usage normal,
//     mais borne le sondage de jetons au hasard ;
//   - dépôts : chaque envoi sollicite le drive du cabinet et remplit sa
//     boîte de réception, donc nettement plus serré.
// Les plafonds se règlent par l'environnement pour que les tests puissent à la
// fois traverser un long scénario et vérifier que le limiteur coupe bien.
const limiteDepot = (nom: string, defaut: number): number => {
  const v = Number(process.env[nom]);
  return Number.isFinite(v) && v > 0 ? v : defaut;
};

export const depotReadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: limiteDepot('DEPOT_READ_LIMIT', 120),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: any) => ipKeyGenerator(req.ip || ''),
  message: { error: 'Trop de requêtes. Veuillez réessayer dans quelques minutes.' },
});

// Archive du dossier de consultation : construite en mémoire côté serveur, donc nettement plus
// serrée qu'une lecture ordinaire (voir server/consultationDepot/dossierZip.ts).
export const depotZipLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: limiteDepot('DEPOT_ZIP_LIMIT', 10),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: any) => ipKeyGenerator(req.ip || ''),
  message: { error: 'Trop de téléchargements du dossier en peu de temps. Veuillez réessayer dans quelques minutes.' },
});

export const depotWriteLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: limiteDepot('DEPOT_WRITE_LIMIT', 30),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: any) => ipKeyGenerator(req.ip || ''),
  message: { error: 'Trop de dépôts en peu de temps. Veuillez réessayer dans quelques minutes.' },
});

// Panneaux de chantier et de permis : un rendu A0 lance Chromium, plafond par personne.
export const panneauxLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 6,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: any) => req.user?.id || ipKeyGenerator(req.ip || ''),
  message: { error: 'Trop de générations de panneau. Veuillez patienter avant de réessayer.' },
});

// QR code d'un plan : lecture et réécriture d'un PDF parfois lourd, plafond par personne.
export const planQrLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: any) => req.user?.id || ipKeyGenerator(req.ip || ''),
  message: { error: 'Trop de QR codes générés. Veuillez patienter avant de réessayer.' },
});

// Passage de phase : un geste humain (checklist, confirmation). Un rejeu en boucle
// (script, client qui réessaie) ferait tomber la base sous des milliers d'appels
// à `commit_phase_transition` par minute. Plafond par personne.
export const phaseTransitionLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: any) => req.user?.id || ipKeyGenerator(req.ip || ''),
  message: { error: 'Trop de changements de phase en peu de temps. Veuillez patienter avant de réessayer.' },
});

// Dossier de références : un rendu PDF lance Chromium, bien plus coûteux qu'une
// requête ordinaire. Plafond par personne.
export const referencesDossierLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 6,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: any) => req.user?.id || ipKeyGenerator(req.ip || ''),
  message: { error: 'Trop de générations de dossier. Veuillez patienter avant de réessayer.' },
});
