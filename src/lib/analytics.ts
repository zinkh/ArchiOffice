import { isOfflineBuild } from './authToken';
import { DEFAULT_PROJECT_TAB, isProjectTab } from './projectTabs';

// Mesure d'audience Umami Cloud. L'événement part par l'API documentée
// (docs.umami.is/docs/api/sending-stats) au lieu du script d'Umami : aucun code
// tiers ne s'exécute dans une page qui affiche les données d'un cabinet, et
// l'on choisit champ par champ ce qui sort.
//
// Règle : seules les pages listées ici sont mesurées, sous un nom fixe. Jamais
// l'adresse réelle (jetons des pages /depot, /doe, /pieces, /chantier, /plan ;
// identifiants d'affaire ; paramètres), jamais le titre de l'onglet, jamais un
// utilisateur ni un cabinet.
const ENDPOINT = 'https://gateway.umami.is/api/send';
const OPT_OUT_KEY = 'archioffice_analytics_optout';

export interface MeasuredPage {
  url: string;
  title: string;
}

const PUBLIC_PAGES: Record<string, string> = {
  '/': 'Site : accueil',
  '/register': 'Site : inscription',
  '/login': 'Site : connexion',
  '/privacy': 'Site : confidentialité',
  '/terms': 'Site : conditions',
};

/** Premier segment de l'adresse -> nom de l'outil. /admin et /mcp n'y sont pas, volontairement. */
const APP_TOOLS: Record<string, string> = {
  '': 'Tableau de bord',
  projects: 'Affaires',
  references: 'Références',
  inspirations: 'Inspirations',
  documents: 'Documents',
  proposals: 'Propositions',
  invoices: 'Factures',
  tenders: "Appels d'offres",
  specifications: 'CCTP et DPGF',
  'base-de-donnees': 'Base de connaissances',
  team: 'Équipe',
  gantt: 'Planning',
  'previsionnel-honoraires': 'Prévisionnel des honoraires',
  'plan-de-charge': 'Plan de charge',
  calendar: 'Calendrier',
  kanban: 'Kanban',
  partages: 'Affaires partagées',
  contacts: 'Contacts',
  mailbox: 'Messagerie e-mail',
  templates: "Modèles d'affaire",
  settings: 'Paramètres',
  billing: 'Abonnement',
  notifications: 'Notifications',
  profile: 'Profil',
  messages: 'Messages',
  reunions: 'Réunions',
  appels: 'Appels téléphoniques',
  courrier: 'Courrier',
  'documents-entreprises': 'Pièces des entreprises',
  'ordres-de-service': 'Ordres de service',
  contrats: 'Contrats',
  document_templates: 'Modèles de documents',
  agents: 'Agents IA',
  support: 'Support',
  'maf-declaration': 'Déclaration MAF',
  superpdp: 'Super PDP',
  'chorus-pro': 'Chorus Pro',
};

/** Page à compter, ou `null` si l'adresse ne fait pas partie de la liste. */
export function measuredPage(pathname: string, search: string, signedIn: boolean): MeasuredPage | null {
  if (pathname === '/privacy' || pathname === '/terms' || !signedIn) {
    return Object.hasOwn(PUBLIC_PAGES, pathname) ? { url: pathname, title: PUBLIC_PAGES[pathname] } : null;
  }
  const [segment, detail] = pathname.split('/').slice(1);
  if (!Object.hasOwn(APP_TOOLS, segment)) return null;
  const title = APP_TOOLS[segment];
  if (segment === 'projects' && detail) {
    const tab = new URLSearchParams(search).get('tab');
    const known = isProjectTab(tab) ? tab : DEFAULT_PROJECT_TAB;
    return { url: `/app/projects/${known.toLowerCase()}`, title: `Affaire : ${known}` };
  }
  return { url: `/app/${segment || 'dashboard'}`, title };
}

/** Site d'origine réduit à son domaine ; vide pour une navigation interne ou une adresse illisible. */
export function referrerOrigin(referrer: string, ownHostname: string): string {
  try {
    const { protocol, hostname, origin } = new URL(referrer);
    return /^https?:$/.test(protocol) && hostname !== ownHostname ? `${origin}/` : '';
  } catch {
    return '';
  }
}

export function isAnalyticsOptedOut(): boolean {
  try {
    return localStorage.getItem(OPT_OUT_KEY) === '1';
  } catch {
    return false;
  }
}

/** Renvoie `false` si le navigateur refuse d'enregistrer le choix. */
export function setAnalyticsOptOut(optOut: boolean): boolean {
  try {
    if (optOut) localStorage.setItem(OPT_OUT_KEY, '1');
    else localStorage.removeItem(OPT_OUT_KEY);
    return true;
  } catch {
    return false;
  }
}

/** Le navigateur demande à ne pas être suivi (Do Not Track ou Global Privacy Control). */
export function browserRefusesTracking(): boolean {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  return nav.doNotTrack === '1' || nav.globalPrivacyControl === true;
}

function isMeasuring(): boolean {
  return !!import.meta.env.VITE_UMAMI_WEBSITE_ID
    && !isOfflineBuild()
    && !isAnalyticsOptedOut()
    && !browserRefusesTracking();
}

function send(page: MeasuredPage, extra: { referrer?: string; name?: string } = {}): void {
  if (!isMeasuring()) return;
  const payload = {
    website: import.meta.env.VITE_UMAMI_WEBSITE_ID,
    hostname: location.hostname,
    language: navigator.language,
    url: page.url,
    title: page.title,
    referrer: '',
    ...extra,
  };
  // La mesure ne doit jamais gêner l'utilisateur : un échec (hors ligne, bloqueur) est sans suite.
  fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'event', payload }),
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    keepalive: true,
  }).catch(() => undefined);
}

let lastUrl: string | null = null;

/** Compte une page une seule fois tant qu'elle reste affichée ; le site d'origine n'accompagne que la première. */
export function trackPage(page: MeasuredPage | null): void {
  if (!page || page.url === lastUrl) return;
  const referrer = lastUrl === null ? referrerOrigin(document.referrer, location.hostname) : '';
  lastUrl = page.url;
  send(page, { referrer });
}

/** Une inscription aboutie, sans rien dire du compte créé. */
export function trackSignup(): void {
  send({ url: '/register', title: PUBLIC_PAGES['/register'] }, { name: 'inscription' });
}
