// ── Charte du cabinet sur les PDF produits depuis l'interface ────────────────
// Un document sorti d'ici part chez un client, une entreprise ou une
// administration : il doit porter l'en-tête et le pied de page du cabinet, pas
// une page blanche anonyme. L'équivalent côté serveur, pour les documents
// fabriqués par un agent, est packages/archioffice-agents/src/server/agencyIdentity.ts.
//
// Extrait de templateExport.ts, qui dessinait la même chose en dur et le fait
// désormais par ici.
import { appliquerProprietesPdf, proprietesDocument, setActiveAgencySettings } from './documentProperties';
import type { AgencySettings } from './proposalExport';
import { accentOu, eclaircir, fondEnteteTableau, getActiveDocumentTheme, policePdf, setActiveDocumentTheme, themeDe, type DocumentTheme } from './documentTheme';

export interface LogoImage {
  dataUrl: string;
  format: 'PNG' | 'JPEG';
  width: number;
  height: number;
}

export interface LetterheadOptions {
  /** Titre du document, repris dans le pied de page. */
  title: string;
  subtitle?: string;
  reference?: string;
  /** Date imprimée sous le titre (date du document) ; à défaut, celle du jour. */
  date?: string;
  margin?: number;
  /** Logo déjà chargé en data URL. Voir loadLogoDataUrl. */
  logo?: LogoImage | null;
  /**
   * Logos des cotraitants du groupement, déjà chargés (voir loadCotraitantLogos).
   * Ils s'impriment en bandeau sous l'en-tête du cabinet, sur chaque page.
   * Absent : le groupement actif de l'écran (voir resolvePartnerLogos) ;
   * liste vide : l'en-tête reste celui du cabinet seul.
   */
  partnerLogos?: LogoImage[];
  /**
   * Mandataire du groupement quand ce n'est pas le cabinet : son logo et ses
   * coordonnées prennent l'en-tête principal, le cabinet passe dans le bandeau
   * « En groupement avec ». Absent : le mandataire du groupement actif de
   * l'écran ; `null` : l'en-tête reste celui du cabinet.
   */
  mandataire?: CotraitantIdentity | null;
  /**
   * Texte du pied de page, à la place de la ligne du cabinet (nom, adresse,
   * coordonnées, SIRET). Une fonction le donne page par page ; une chaîne vide
   * ne laisse que la pagination.
   */
  piedDePage?: string | ((page: number) => string);
}

// ── Groupement actif ─────────────────────────────────────────────────────────
// Les logos des cotraitants doivent figurer sur TOUS les documents d'une
// affaire (PDF, Word, Excel) sans que chaque export ait à recevoir le
// groupement : l'écran qui travaille sur une affaire déclare son groupement
// (useActiveGroupement), et chaque en-tête le lit ici. Une option explicite
// `partnerLogos` l'emporte (liste vide pour s'en passer). Hors d'une affaire,
// ou côté serveur, le registre est vide : aucun logo.
let groupementActif: LogoImage[] = [];

export function setActiveGroupementLogos(logos: LogoImage[]): void {
  groupementActif = logos;
}

// Mandataire du groupement actif, quand c'est un cotraitant (voir
// useActiveGroupement) : même principe que les logos, lu par chaque en-tête.
let mandataireActif: CotraitantIdentity | null = null;
// Logo du cabinet, gardé avec le mandataire : il rejoint alors le bandeau « En
// groupement avec » des documents Word et Excel, qui ne reçoivent pas de logo.
let logoCabinetActif: LogoImage | null = null;

export function setActiveMandataire(mandataire: CotraitantIdentity | null, logoCabinet: LogoImage | null = null): void {
  mandataireActif = mandataire;
  logoCabinetActif = mandataire ? logoCabinet : null;
}

/** Mandataire du groupement actif (cotraitant), ou null quand c'est le cabinet. */
export function getActiveMandataire(): { mandataire: CotraitantIdentity; logoCabinet: LogoImage | null } | null {
  return mandataireActif ? { mandataire: mandataireActif, logoCabinet: logoCabinetActif } : null;
}

/**
 * Réglages à imprimer dans l'en-tête principal d'un document Word : ceux du
 * cabinet, ou ceux du cotraitant mandataire (nom, adresse, contact, logo). Le
 * pied de page garde les réglages d'origine.
 */
export function reglagesEntete(settings: AgencySettings): AgencySettings {
  const m = mandataireActif;
  if (!m) return settings;
  return {
    ...settings, agencyName: m.titre, address: m.adresse, phone: m.telephone, email: m.email,
    logoUrl: m.logo?.dataUrl ?? '',
  };
}

/**
 * Ce qui s'imprime dans l'en-tête principal : le cabinet, ou le cotraitant
 * mandataire (logo et coordonnées), le cabinet rejoignant alors le bandeau des
 * partenaires. Le pied de page reste celui du cabinet.
 */
export function enteteDe(
  settings: AgencySettings, opts: Pick<LetterheadOptions, 'logo' | 'partnerLogos' | 'mandataire'>,
): { settings: AgencySettings; logo: LogoImage | null; partners: LogoImage[] } {
  const partners = resolvePartnerLogos(opts.partnerLogos);
  const m = opts.mandataire === undefined ? mandataireActif : opts.mandataire;
  if (!m) return { settings, logo: opts.logo ?? null, partners };
  return {
    settings: { ...settings, agencyName: m.titre, address: m.adresse, phone: m.telephone, email: m.email },
    logo: m.logo,
    partners: [...((opts.logo ?? (opts.mandataire === undefined ? logoCabinetActif : null)) ? [(opts.logo ?? logoCabinetActif) as LogoImage] : []), ...partners],
  };
}

/** Logos du bandeau « En groupement avec » : le cabinet s'y ajoute quand un cotraitant est mandataire. */
export function logosDuBandeau(explicit?: LogoImage[]): LogoImage[] {
  const cabinet = explicit === undefined && mandataireActif && logoCabinetActif ? [logoCabinetActif] : [];
  return [...cabinet, ...resolvePartnerLogos(explicit)];
}

/** Logos à imprimer : ceux passés explicitement, à défaut ceux du groupement actif. */
export function resolvePartnerLogos(explicit?: LogoImage[]): LogoImage[] {
  return explicit ?? groupementActif;
}

/** Hauteur du bandeau de logos des cotraitants, en mm. */
const PARTNER_LOGO_HEIGHT = 9;
const PARTNER_LOGO_GAP = 7;
const PARTNER_LOGO_MAX_WIDTH = 34;

const GRIS_TEXTE: [number, number, number] = [17, 24, 39];
const GRIS_DOUX: [number, number, number] = [107, 114, 128];
const GRIS_FILET: [number, number, number] = [209, 213, 219];

/** Ligne de pied de page : tout ce qui est renseigné, séparé par des points médians. */
export function agencyFooterLine(s: AgencySettings): string {
  // Texte de pied de page choisi par le cabinet (thème des documents) : il remplace la ligne composée.
  const personnalise = themeDe(s).piedDePageTexte;
  if (personnalise) return personnalise;
  return [
    s.agencyName,
    s.address,
    s.phone ? `Tél : ${s.phone}` : '',
    s.email,
    s.siret ? `SIRET ${s.siret}` : '',
    s.oaNumber ? `OA ${s.oaNumber}` : '',
    s.vatNumber ? `TVA ${s.vatNumber}` : '',
  ].filter(Boolean).join('  ·  ');
}

/**
 * Pied de page d'un document de groupement : l'identité du mandataire (nom, adresse,
 * contact, SIRET) quand c'est un cotraitant, sinon la ligne du cabinet. La TVA et le
 * numéro d'ordre du cabinet ne sont jamais mêlés à ceux d'un autre.
 */
export function piedDePageMandataire(s: AgencySettings): string {
  const m = mandataireActif;
  if (!m) return agencyFooterLine(s);
  return [m.titre, m.adresse, m.telephone ? `Tél : ${m.telephone}` : '', m.email, m.siret ? `SIRET ${m.siret}` : '']
    .filter(Boolean).join('  ·  ');
}

/**
 * LE point qui dit quelle identité s'imprime en pied de page, pour tout PDF : celle du mandataire du groupement
 * (le cabinet quand il l'est lui-même, voir `piedDePageMandataire`). Avec une page de garde, celle-ci ne porte
 * aucun pied (son bloc de dates est dans le corps) : seules les pages suivantes l'impriment. À passer en
 * `piedDePage` de `drawAgencyFooters`.
 */
export function piedDePageDocument(s: AgencySettings, { pageDeGarde = false }: { pageDeGarde?: boolean } = {}): (page: number) => string {
  return (page: number) => (pageDeGarde && page === 1 ? '' : piedDePageMandataire(s));
}

/**
 * Charge le logo du cabinet en data URL, avec ses dimensions réelles — le
 * rapport largeur/hauteur est indispensable pour ne pas le déformer.
 * Rend null en cas d'échec : un logo manquant ne doit jamais empêcher un export.
 */
export async function loadLogoDataUrl(
  logoUrl?: string,
): Promise<LogoImage | null> {
  if (!logoUrl) return null;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = logoUrl;
    });
    const canvas = document.createElement('canvas');
    const echelle = Math.min(1, 800 / Math.max(img.naturalWidth, img.naturalHeight));
    canvas.width = Math.max(1, Math.round(img.naturalWidth * echelle));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * echelle));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return {
      dataUrl: canvas.toDataURL('image/png'),
      format: 'PNG',
      width: canvas.width,
      height: canvas.height,
    };
  } catch {
    return null;
  }
}

// ── En-tête des pages suivantes ──────────────────────────────────────────────
// Règle de la charte : le logo, les coordonnées et les logos des cotraitants ne
// figurent que sur la PREMIÈRE page. Les pages suivantes portent un en-tête
// d'une seule ligne : le nom de l'agence en texte à gauche, le nom du document
// à droite. drawAgencyHeader() applique la règle seul (appelé sur une page
// au-delà de la première, il dessine cette ligne) et drawAgencyFooters()
// complète les pages qui n'ont reçu aucun en-tête.

/** Pages (par document jsPDF) qui portent déjà un en-tête, complet ou réduit. */
const pagesAvecEntete = new WeakMap<object, Set<number>>();

const pageCourante = (pdf: any): number =>
  pdf.internal?.getCurrentPageInfo?.()?.pageNumber ?? 1;

const marquerEntete = (pdf: any, page: number) => {
  const pages = pagesAvecEntete.get(pdf) ?? new Set<number>();
  pages.add(page);
  pagesAvecEntete.set(pdf, pages);
};

/** Ordonnée où le contenu d'une page réduite peut commencer. */
export const ENTETE_REDUIT_BAS = 16;

/**
 * En-tête d'une seule ligne : agence à gauche, document à droite, filet fin.
 * Rend l'ordonnée où le contenu peut commencer.
 */
export function drawCompactHeader(
  pdf: any, agencySettings: AgencySettings, opts: Pick<LetterheadOptions, 'title' | 'subtitle' | 'margin' | 'mandataire'>,
): number {
  const settings = enteteDe(agencySettings, opts).settings;
  const theme = themeDe(agencySettings);
  const police = policePdf(theme);
  const pageW = pdf.internal.pageSize.getWidth();
  const margin = opts.margin ?? 14;
  const base = 8;

  pdf.setFont(police, 'bold');
  pdf.setFontSize(8);
  pdf.setTextColor(...accentOu(theme, GRIS_TEXTE));
  const agence = settings.agencyName || '';
  pdf.text(agence, margin, base);

  const placeDroite = pageW - margin * 2 - pdf.getTextWidth(agence) - 8;
  const document = [opts.title, opts.subtitle].filter(Boolean).join('  |  ');
  pdf.setFont(police, 'normal');
  pdf.setTextColor(...GRIS_DOUX);
  const [ligne] = pdf.splitTextToSize(document, Math.max(placeDroite, 20)) as string[];
  pdf.text(ligne ?? '', pageW - margin, base, { align: 'right' });

  pdf.setDrawColor(...accentOu(theme, GRIS_FILET));
  pdf.setLineWidth(0.25);
  pdf.line(margin, base + 2.5, pageW - margin, base + 2.5);
  marquerEntete(pdf, pageCourante(pdf));
  return Math.max(ENTETE_REDUIT_BAS, margin + 2);
}

/**
 * Dessine l'en-tête sur la page courante et rend l'ordonnée où le contenu peut
 * commencer. Première page : logo, coordonnées, titre. Pages suivantes : la
 * ligne réduite (voir plus haut), jamais le logo.
 */
export function drawAgencyHeader(
  pdf: any, agencySettings: AgencySettings, opts: LetterheadOptions,
): number {
  if (pageCourante(pdf) > 1) return drawCompactHeader(pdf, agencySettings, opts);
  const { settings, logo, partners } = enteteDe(agencySettings, opts);
  const theme = themeDe(agencySettings);
  const police = policePdf(theme);
  marquerEntete(pdf, 1);
  const pageW = pdf.internal.pageSize.getWidth();
  const margin = opts.margin ?? 14;
  let y = margin;

  // Logo à gauche, hauteur choisie par le cabinet (thème), rapport conservé.
  let textX = margin;
  if (logo) {
    const h = theme.logoHauteurMm;
    const w = (logo.width / logo.height) * h;
    try {
      pdf.addImage(logo.dataUrl, logo.format, margin, y, w, h, undefined, 'SLOW');
      textX = margin + w + 5;
    } catch { /* un logo illisible ne doit pas emporter l'export */ }
  }

  pdf.setFont(police, 'bold');
  pdf.setFontSize(11);
  pdf.setTextColor(...accentOu(theme, GRIS_TEXTE));
  pdf.text(settings.agencyName || '', textX, y + 4.5);

  pdf.setFont(police, 'normal');
  pdf.setFontSize(7.5);
  pdf.setTextColor(...GRIS_DOUX);
  let infoY = y + 9;
  if (settings.address) { pdf.text(settings.address, textX, infoY); infoY += 3.5; }
  const contact = [settings.phone ? `Tél : ${settings.phone}` : '', settings.email].filter(Boolean).join('  ·  ');
  if (contact) { pdf.text(contact, textX, infoY); infoY += 3.5; }

  // Titre du document, à droite.
  // Le titre ne doit jamais passer sur le bloc de gauche : il est réduit (12 à 8 pt)
  // puis coupé à la place restante.
  pdf.setFont(police, 'bold');
  pdf.setTextColor(...GRIS_TEXTE);
  pdf.setFontSize(12);
  let titre = opts.title;
  if (typeof pdf.getTextWidth === 'function') {
    const infos = [settings.address, [settings.phone ? `Tél : ${settings.phone}` : '', settings.email].filter(Boolean).join('  ·  ')];
    pdf.setFontSize(11);
    const largeurAgence = pdf.getTextWidth(settings.agencyName || '');
    const largeurInfos = Math.max(0, ...infos.map(l => (l ? pdf.getTextWidth(l) * (7.5 / 11) : 0)));
    const placeTitre = Math.max(pageW - margin - (textX + Math.max(largeurAgence, largeurInfos)) - 8, 30);
    let tailleTitre = 12;
    pdf.setFontSize(tailleTitre);
    while (tailleTitre > 8 && pdf.getTextWidth(opts.title) > placeTitre) { tailleTitre -= 0.5; pdf.setFontSize(tailleTitre); }
    titre = (pdf.splitTextToSize(opts.title, placeTitre) as string[])[0] ?? '';
  }
  pdf.text(titre, pageW - margin, y + 4.5, { align: 'right' });
  if (opts.subtitle) {
    pdf.setFont(police, 'normal');
    pdf.setFontSize(8.5);
    pdf.setTextColor(...GRIS_DOUX);
    pdf.text(opts.subtitle, pageW - margin, y + 9.5, { align: 'right' });
  }
  const droite = [opts.reference, opts.date || new Date().toLocaleDateString('fr-FR')].filter(Boolean).join('  ·  ');
  if (droite) {
    pdf.setFont(police, 'normal');
    pdf.setFontSize(7.5);
    pdf.setTextColor(...GRIS_DOUX);
    pdf.text(droite, pageW - margin, y + 14, { align: 'right' });
  }

  // Le bloc d'en-tête fait au moins 16 mm, davantage quand le logo choisi est plus haut.
  y = Math.max(infoY, y + Math.max(16, logo ? theme.logoHauteurMm + 2 : 0));
  pdf.setDrawColor(...accentOu(theme, GRIS_FILET));
  pdf.setLineWidth(0.4);
  pdf.line(margin, y, pageW - margin, y);

  const bandeauBas = drawPartnerLogos(pdf, partners, margin, y + 3);
  if (bandeauBas !== null) {
    pdf.setLineWidth(0.25);
    pdf.line(margin, bandeauBas, pageW - margin, bandeauBas);
    return bandeauBas + 5;
  }
  return y + 5;
}

/**
 * Bandeau « en groupement avec » : les logos des cotraitants, alignés à gauche
 * sous l'en-tête du cabinet, hauteur commune, rapport conservé. Rend l'ordonnée
 * du bas du bandeau, ou null quand il n'y a rien à dessiner.
 */
export function drawPartnerLogos(
  pdf: any, logos: LogoImage[] | undefined, margin: number, top: number,
): number | null {
  if (!logos || logos.length === 0) return null;
  const pageW = pdf.internal.pageSize.getWidth();

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(6.5);
  pdf.setTextColor(...GRIS_DOUX);
  pdf.text('En groupement avec', margin, top + 2);

  let x = margin;
  const logoTop = top + 4;
  for (const logo of logos) {
    // Un logo très large est réduit en largeur plutôt que de pousser les autres.
    let h = PARTNER_LOGO_HEIGHT;
    let w = (logo.width / logo.height) * h;
    if (w > PARTNER_LOGO_MAX_WIDTH) {
      w = PARTNER_LOGO_MAX_WIDTH;
      h = (logo.height / logo.width) * w;
    }
    if (x + w > pageW - margin) break;
    try {
      pdf.addImage(logo.dataUrl, logo.format, x, logoTop + (PARTNER_LOGO_HEIGHT - h) / 2, w, h, undefined, 'SLOW');
    } catch { /* un logo illisible ne doit pas emporter l'export */ }
    x += w + PARTNER_LOGO_GAP;
  }
  return logoTop + PARTNER_LOGO_HEIGHT + 2;
}

/** Membre d'un groupement référencé par sa fiche contact. */
export interface GroupementMember {
  contact_id?: string;
}

/**
 * Logos des cotraitants d'un document, dans l'ordre du groupement, sans doublon.
 * Un cotraitant sans fiche contact, ou dont la fiche n'a pas de logo, est
 * simplement ignoré : un logo manquant ne doit jamais empêcher un export.
 */
export async function loadCotraitantLogos(
  members: GroupementMember[] | undefined | null,
): Promise<LogoImage[]> {
  const ids = [...new Set((members ?? []).map(m => m.contact_id).filter((id): id is string => !!id))];
  if (ids.length === 0) return [];
  try {
    const r = await fetch('/api/contacts');
    if (!r.ok) return [];
    const contacts = (await r.json()) as Array<{ id: string; logo?: string | null }>;
    const parId = new Map(contacts.map(c => [c.id, c.logo || '']));
    const loaded = await Promise.all(ids.map(id => loadLogoDataUrl(parId.get(id) || undefined)));
    return loaded.filter((l): l is LogoImage => l !== null);
  } catch {
    return [];
  }
}

// ── Identité d'un cotraitant ─────────────────────────────────────────────────

/** Ce qu'on imprime d'un cotraitant : de quoi l'identifier et le joindre. */
export interface CotraitantIdentity {
  contactId: string;
  /** Raison sociale, à défaut le nom de la personne. */
  titre: string;
  /** La personne, quand la raison sociale occupe déjà le titre. */
  sousTitre: string;
  adresse: string;
  telephone: string;
  email: string;
  siret: string;
  logo: LogoImage | null;
}

/** Champs de la fiche contact dont l'identité est tirée (réponse de GET /api/contacts). */
export interface ContactIdentitySource {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  company_name?: string | null;
  job_title?: string | null;
  email?: string | null;
  email_work?: string | null;
  phone?: string | null;
  phone_work?: string | null;
  phone_main?: string | null;
  phone_mobile?: string | null;
  address?: string | null;
  zip?: string | null;
  city?: string | null;
  address_work_street?: string | null;
  address_work_zip?: string | null;
  address_work_city?: string | null;
  siret?: string | null;
  logo?: string | null;
}

const texte = (value: string | null | undefined): string => (value ?? '').trim();

/** Identité imprimable d'une fiche contact. Rien n'est inventé : un champ vide reste vide. */
export function identityFromContact(c: ContactIdentitySource): Omit<CotraitantIdentity, 'logo'> {
  const personne = [texte(c.first_name), texte(c.last_name)].filter(Boolean).join(' ');
  const societe = texte(c.company_name);

  const rue = texte(c.address_work_street) || texte(c.address);
  const ville = [texte(c.address_work_zip) || texte(c.zip), texte(c.address_work_city) || texte(c.city)]
    .filter(Boolean).join(' ');

  return {
    contactId: c.id,
    titre: societe || personne,
    sousTitre: societe ? [personne, texte(c.job_title)].filter(Boolean).join(', ') : texte(c.job_title),
    adresse: [rue, ville].filter(Boolean).join(', '),
    telephone: texte(c.phone_work) || texte(c.phone_main) || texte(c.phone_mobile) || texte(c.phone),
    email: texte(c.email_work) || texte(c.email),
    siret: texte(c.siret),
  };
}

/**
 * Identités (raison sociale, coordonnées, SIRET, logo) des cotraitants d'un
 * document, dans l'ordre du groupement, sans doublon. Comme pour les logos seuls,
 * un échec réseau ne doit jamais empêcher un export : la liste est alors vide.
 */
export async function loadCotraitantIdentities(
  members: GroupementMember[] | undefined | null,
): Promise<CotraitantIdentity[]> {
  const ids = [...new Set((members ?? []).map(m => m.contact_id).filter((id): id is string => !!id))];
  if (ids.length === 0) return [];
  try {
    const r = await fetch('/api/contacts');
    if (!r.ok) return [];
    const contacts = (await r.json()) as ContactIdentitySource[];
    const parId = new Map(contacts.map(c => [c.id, c]));
    return await Promise.all(ids.flatMap(id => {
      const contact = parId.get(id);
      if (!contact) return [];
      return [loadLogoDataUrl(contact.logo || undefined).then(logo => ({ ...identityFromContact(contact), logo }))];
    }));
  } catch {
    return [];
  }
}

/**
 * Membre du groupement qui peut être désigné mandataire : le cabinet l'est par
 * défaut, un cotraitant l'est quand son contrat le marque `mandataire`.
 */
export interface GroupementMemberMandataire extends GroupementMember {
  mandataire?: boolean;
}

/**
 * En-tête d'un groupement : le cotraitant mandataire (identité complète, s'il y
 * en a un) et les logos des AUTRES cotraitants, qui vont dans le bandeau « En
 * groupement avec ». Sans mandataire, tous les logos de cotraitants.
 */
export async function loadGroupementHeader(
  members: GroupementMemberMandataire[] | undefined | null,
): Promise<{ mandataire: CotraitantIdentity | null; partnerLogos: LogoImage[] }> {
  const identites = await loadCotraitantIdentities(members);
  const idMandataire = (members ?? []).find(m => m.mandataire && m.contact_id)?.contact_id;
  const mandataire = identites.find(i => i.contactId === idMandataire) ?? null;
  const partnerLogos = identites
    .filter(i => i !== mandataire)
    .map(i => i.logo)
    .filter((l): l is LogoImage => l !== null);
  return { mandataire, partnerLogos };
}

/**
 * Dessine le pied de page sur TOUTES les pages. À appeler une fois le contenu
 * terminé, quand le nombre de pages est connu.
 *
 * La pagination est au format « P1|2 », en bas à droite : c'est la convention
 * de numérotation du cabinet, la même que celle des documents produits par les
 * agents (packages/archioffice-agents/src/server/artifacts.ts).
 */
export function drawAgencyFooters(pdf: any, settings: AgencySettings, opts: LetterheadOptions): void {
  const margin = opts.margin ?? 14;
  const total = pdf.internal.getNumberOfPages();
  const ligneCabinet = agencyFooterLine(settings);
  const theme = themeDe(settings);
  const police = policePdf(theme);

  for (let p = 1; p <= total; p++) {
    pdf.setPage(p);
    const ligne = typeof opts.piedDePage === 'function' ? opts.piedDePage(p) : (opts.piedDePage ?? ligneCabinet);
    // Taille lue page par page, APRÈS setPage : un document qui mêle portrait et paysage (annexe de plans) a des
    // pages de tailles différentes. Lue une seule fois avant la boucle, c'était celle de la dernière page, et le
    // pied des pages portrait se dessinait à 210 mm au lieu de 297 mm, en plein milieu du contenu.
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    if (p > 1 && !pagesAvecEntete.get(pdf)?.has(p)) drawCompactHeader(pdf, settings, opts);
    pdf.setDrawColor(...accentOu(theme, GRIS_FILET));
    pdf.setLineWidth(0.25);
    pdf.line(margin, pageH - 11, pageW - margin, pageH - 11);

    pdf.setFont(police, 'normal');
    pdf.setFontSize(6.5);
    pdf.setTextColor(...GRIS_DOUX);
    // Le pied peut être long : on le tronque plutôt que de le laisser
    // chevaucher la pagination.
    const dispo = pageW - margin * 2 - 20;
    const [premiere] = pdf.splitTextToSize(ligne, dispo) as string[];
    pdf.text(premiere ?? '', margin, pageH - 7);

    pdf.setFont(police, 'bold');
    pdf.setFontSize(7.5);
    pdf.setTextColor(...GRIS_TEXTE);
    pdf.text(`P${p}|${total}`, pageW - margin, pageH - 7, { align: 'right' });
  }
  // Métadonnées du fichier : cabinet (auteur, coordonnées légales) et affaire active (sujet, mots-clés).
  appliquerProprietesPdf(pdf, proprietesDocument({ titre: opts.title, settings }));
}

// ── Tableaux : nuances de gris, comme le reste de la charte ───────────────────
// Partagés par les PDF qui passaient jusqu'ici par un bleu propre à chacun.

export const TABLEAU_GRIS = {
  entete: [60, 60, 60] as [number, number, number],
  groupe: [225, 225, 225] as [number, number, number],
  sousGroupe: [240, 240, 240] as [number, number, number],
  alterne: [243, 244, 246] as [number, number, number],
  texte: GRIS_TEXTE,
};

/**
 * Options autoTable communes. Thème par défaut : entête gris foncé, lignes
 * alternées, pied de page libre en bas. Le cabinet peut choisir à la place un
 * entête blanc sous filet, ou un entête de sa couleur d'accent (documentTheme.ts).
 */
export function tableauGris(margin = 14, theme: DocumentTheme = getActiveDocumentTheme()): Record<string, any> {
  const base = {
    margin: { left: margin, right: margin, top: 17, bottom: 18 },
    styles: { fontSize: 8, textColor: TABLEAU_GRIS.texte, cellPadding: 2, font: policePdf(theme) },
  };
  const fond = fondEnteteTableau(theme, TABLEAU_GRIS.entete);
  if (fond === null) {
    // Style « filets » : pas de fond, entête en gras souligné, pas de lignes alternées.
    return {
      ...base,
      headStyles: { fillColor: [255, 255, 255], textColor: TABLEAU_GRIS.texte, fontStyle: 'bold', lineWidth: { bottom: 0.4 }, lineColor: accentOu(theme, TABLEAU_GRIS.texte) },
      footStyles: { fillColor: [255, 255, 255], textColor: TABLEAU_GRIS.texte, fontStyle: 'bold', lineWidth: { top: 0.4 }, lineColor: accentOu(theme, TABLEAU_GRIS.texte) },
    };
  }
  const alterne = theme.styleTableau === 'accent' && theme.couleurAccent ? eclaircir(fond, 0.08) : TABLEAU_GRIS.alterne;
  return {
    ...base,
    headStyles: { fillColor: fond, textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: alterne },
    footStyles: { fillColor: fond, textColor: 255, fontStyle: 'bold' },
  };
}

/**
 * Réglages du cabinet pour un PDF produit hors d'un composant qui les a déjà
 * (générateurs au niveau d'un module). Meilleur effort : sans réponse, le
 * document part avec un en-tête vide plutôt que de ne pas partir.
 */
export async function fetchAgencySettings(): Promise<AgencySettings> {
  try {
    const r = await fetch('/api/settings');
    const reglages: AgencySettings = r.ok ? ((await r.json()) ?? {}) : {};
    // Les générateurs qui passent par ici n'ont pas les réglages sous la main : ils lisent le thème actif.
    setActiveDocumentTheme(reglages.documentTheme);
    setActiveAgencySettings(reglages);
    return reglages;
  } catch {
    return {};
  }
}
