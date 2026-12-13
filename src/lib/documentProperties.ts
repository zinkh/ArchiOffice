// ── Métadonnées des documents produits par ArchiOffice ───────────────────────
// Tout fichier généré (PDF, Word, Excel) porte dans ses propriétés l'identité du
// cabinet (nom, adresse, SIRET, ordre des architectes, TVA) et, quand il concerne
// une affaire, son nom, son numéro et sa phase. L'Explorateur, Acrobat, Word ou la
// GED (« Lire les métadonnées du fichier ») retrouvent ainsi l'émetteur et l'affaire
// sans ouvrir le document.
//
// Le module est pur (aucune dépendance à React) : les générateurs qui ont les
// réglages et l'affaire les passent ; les autres lisent le cabinet et l'affaire
// ACTIFS, déclarés par `useSettings` / `fetchAgencySettings` et par la fiche
// affaire (`useActiveAffaire`), sur le modèle du groupement actif.
import type { AgencySettings } from './proposalExport';

export const LOGICIEL = 'ArchiOffice';

/** Affaire concernée par le document. */
export interface ContexteAffaire {
  nom: string;
  /** Numéro ou code de l'affaire (`project_code`, à défaut sa référence). */
  numero?: string | null;
  /** Phase de la mission (code ESQ, APS... ou libellé libre). */
  phase?: string | null;
  /** Maître d'ouvrage. */
  client?: string | null;
}

export interface ProprietesDocument {
  titre: string;
  sujet: string;
  /** Auteur : le cabinet, pour que la GED le propose comme émetteur. */
  auteur: string;
  /** Société (Office `Company`). */
  societe: string;
  /** Personne responsable (Office `Manager` et `lastModifiedBy`) : l'architecte, à défaut le cabinet. */
  responsable: string;
  motsCles: string[];
  /** Coordonnées légales du cabinet et rappel de l'affaire, sur une ligne. */
  description: string;
  categorie: string;
  logiciel: string;
}

const LIBELLES_PHASE: Record<string, string> = {
  ESQ: 'Esquisse',
  APS: 'Avant-projet sommaire',
  APD: 'Avant-projet définitif',
  PC: 'Permis de construire',
  PRO: 'Projet',
  DCE: 'Dossier de consultation des entreprises',
  ACT: 'Assistance aux contrats de travaux',
  VISA: 'Visa des études d’exécution',
  DET: 'Direction de l’exécution des travaux',
  AOR: 'Assistance aux opérations de réception',
  EXE: 'Études d’exécution',
  OPC: 'Ordonnancement, pilotage et coordination',
  DIAG: 'Diagnostic',
};

/** « DCE (Dossier de consultation des entreprises) » ; une phase inconnue reste telle quelle, « Général » ne dit rien. */
export function libellePhase(phase: string | null | undefined): string {
  const p = (phase ?? '').trim();
  if (!p || /^g[ée]n[ée]ral$/i.test(p)) return '';
  const libelle = LIBELLES_PHASE[p.toUpperCase()];
  return libelle ? `${p.toUpperCase()} (${libelle})` : p;
}

// ── Cabinet et affaire actifs ────────────────────────────────────────────────

let reglagesActifs: AgencySettings | null = null;
let affaireActive: ContexteAffaire | null = null;

/** Réglages du cabinet connecté, renseignés à chaque lecture de `/api/settings`. */
export function setActiveAgencySettings(settings: AgencySettings | null | undefined): void {
  reglagesActifs = settings ?? null;
}

export function getActiveAgencySettings(): AgencySettings | null {
  return reglagesActifs;
}

/** Affaire affichée à l'écran ; `null` au démontage, pour qu'un document sans rapport n'en hérite pas. */
export function setActiveAffaire(affaire: ContexteAffaire | null | undefined): void {
  affaireActive = affaire && affaire.nom?.trim() ? affaire : null;
}

export function getActiveAffaire(): ContexteAffaire | null {
  return affaireActive;
}

// ── Construction ─────────────────────────────────────────────────────────────

const propre = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');

/** Une ligne sans retour ni tiret quadratin (convention du cabinet). */
const uneLigne = (v: string): string => v.replace(/—/g, '-').replace(/\s+/g, ' ').trim();

/** « Affaire 24-012 Résidence des Tilleuls, phase DCE (Dossier de consultation des entreprises) ». */
export function libelleAffaire(affaire: ContexteAffaire | null | undefined): string {
  if (!affaire || !propre(affaire.nom)) return '';
  const numero = propre(affaire.numero);
  const phase = libellePhase(affaire.phase);
  return uneLigne(`Affaire ${numero ? `${numero} ` : ''}${propre(affaire.nom)}${phase ? `, phase ${phase}` : ''}`);
}

/** Identité légale du cabinet sur une ligne : nom, adresse, SIRET, ordre des architectes, TVA. */
export function identiteCabinet(s: AgencySettings | null | undefined): string {
  if (!s) return '';
  const morceaux = [
    propre(s.agencyName),
    propre(s.address),
    propre(s.siret) && `SIRET ${propre(s.siret)}`,
    propre(s.oaNumber) && `Ordre des architectes ${propre(s.oaNumber)}`,
    propre(s.vatNumber) && `TVA ${propre(s.vatNumber)}`,
  ].filter(Boolean);
  return uneLigne(morceaux.join(', '));
}

/**
 * Propriétés d'un document. `settings` et `affaire` absents : le cabinet et l'affaire actifs.
 * `affaire: null` force un document sans affaire (une liste de contacts, par exemple).
 */
export function proprietesDocument(opts: {
  titre: string;
  settings?: AgencySettings | null;
  affaire?: ContexteAffaire | null;
  /** Nature du document (« Compte rendu de chantier », « Facture »...), reprise en catégorie et en mot-clé. */
  categorie?: string;
}): ProprietesDocument {
  // Des réglages vides (générateur qui n'a pas pu les lire) cèdent la place à ceux du cabinet actif.
  const s = opts.settings && propre(opts.settings.agencyName) ? opts.settings : (reglagesActifs ?? opts.settings ?? {});
  const affaire = opts.affaire === undefined ? affaireActive : opts.affaire;
  const cabinet = propre(s.agencyName);
  const architecte = propre(s.architectName);
  const titre = uneLigne(propre(opts.titre) || propre(opts.categorie) || 'Document');
  const ligneAffaire = libelleAffaire(affaire);
  const identite = identiteCabinet(s);

  const motsCles: string[] = [];
  const vus = new Set<string>();
  const ajouter = (v: unknown) => {
    const m = uneLigne(propre(v));
    const cle = m.toLowerCase();
    if (m && !vus.has(cle)) { vus.add(cle); motsCles.push(m); }
  };
  ajouter(opts.categorie);
  if (affaire) {
    ajouter(affaire.nom);
    ajouter(affaire.numero);
    ajouter(propre(affaire.phase) && !/^g[ée]n[ée]ral$/i.test(propre(affaire.phase)) ? affaire.phase : '');
    ajouter(affaire.client);
  }
  ajouter(cabinet);
  ajouter(propre(s.oaNumber) && `OA ${propre(s.oaNumber)}`);

  return {
    titre,
    sujet: ligneAffaire || titre,
    auteur: cabinet || architecte || LOGICIEL,
    societe: cabinet,
    responsable: architecte || cabinet,
    motsCles,
    description: uneLigne([
      identite && `Document établi par ${identite}`,
      ligneAffaire,
    ].filter(Boolean).join('. ')),
    categorie: uneLigne(propre(opts.categorie)),
    logiciel: LOGICIEL,
  };
}

// ── PDF (jsPDF) ──────────────────────────────────────────────────────────────

interface PdfAvecProprietes {
  setProperties(p: Record<string, string>): unknown;
  getDocumentProperties?: () => Record<string, string | undefined>;
  /** jsPDF 4 n'expose la lecture des propriétés que par son API privée. */
  __private__?: { getDocumentProperties?: () => Record<string, string | undefined> };
}

/** Propriétés déjà posées sur un PDF jsPDF ({} si la version ne permet pas de les lire). */
export function proprietesPdfExistantes(pdf: PdfAvecProprietes): Record<string, string | undefined> {
  try {
    return pdf.getDocumentProperties?.() ?? pdf.__private__?.getDocumentProperties?.() ?? {};
  } catch {
    return {};
  }
}

/**
 * Renseigne titre, sujet, auteur, mots-clés et logiciel d'un PDF jsPDF. Une valeur
 * déjà posée par le générateur (mots-clés d'un acte d'engagement, par exemple) est
 * conservée : on ne fait que compléter.
 */
export function appliquerProprietesPdf(pdf: PdfAvecProprietes, p: ProprietesDocument): void {
  const existantes = proprietesPdfExistantes(pdf);
  const garder = (cle: string, valeur: string) => (propre(existantes[cle]) ? (existantes[cle] as string) : valeur);
  pdf.setProperties({
    title: garder('title', p.titre),
    subject: garder('subject', p.sujet),
    author: garder('author', p.auteur),
    keywords: garder('keywords', p.motsCles.join(', ')),
    creator: garder('creator', p.logiciel),
  });
}

// ── Excel (ExcelJS) ──────────────────────────────────────────────────────────

interface ClasseurAvecProprietes {
  creator?: string;
  lastModifiedBy?: string;
  title?: string;
  subject?: string;
  keywords?: string;
  category?: string;
  description?: string;
  company?: string;
  manager?: string;
}

/** Propriétés d'un classeur ExcelJS (auteur, société, responsable, titre, sujet, mots-clés, commentaires). */
export function appliquerProprietesClasseur(wb: ClasseurAvecProprietes, p: ProprietesDocument): void {
  wb.creator = p.auteur;
  wb.lastModifiedBy = p.responsable || p.auteur;
  wb.title = p.titre;
  wb.subject = p.sujet;
  wb.keywords = p.motsCles.join(', ');
  wb.category = p.categorie;
  wb.description = p.description;
  wb.company = p.societe;
  wb.manager = p.responsable;
}

// ── Word et autres fichiers Office (docProps) ────────────────────────────────

const echapperXml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/** Retire les balises `tags` (ouvertes/fermées ou auto-fermantes) puis insère `ajout` en tête de la racine `racine`. */
function remplacerBalises(xml: string, racine: string, tags: string[], ajout: string): string {
  let sortie = xml;
  for (const tag of tags) {
    const t = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    sortie = sortie
      .replace(new RegExp(`<${t}(?:\\s[^>]*)?/>`, 'g'), '')
      .replace(new RegExp(`<${t}(?:\\s[^>]*)?>[\\s\\S]*?</${t}>`, 'g'), '');
  }
  const r = racine.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const autoFermee = new RegExp(`<${r}(\\s[^>]*)?/>`);
  if (autoFermee.test(sortie)) return sortie.replace(autoFermee, (_m, attrs = '') => `<${racine}${attrs}>${ajout}</${racine}>`);
  return sortie.replace(new RegExp(`<${r}(\\s[^>]*)?>`), m => `${m}${ajout}`);
}

const balise = (tag: string, valeur: string) => (valeur ? `<${tag}>${echapperXml(valeur)}</${tag}>` : '');

/** Réécrit `docProps/core.xml` (titre, sujet, auteur, mots-clés, commentaires, catégorie). */
export function coreXmlAvecProprietes(xml: string, p: ProprietesDocument): string {
  const ajout = [
    balise('dc:title', p.titre),
    balise('dc:subject', p.sujet),
    balise('dc:creator', p.auteur),
    balise('cp:keywords', p.motsCles.join(', ')),
    balise('dc:description', p.description),
    balise('cp:lastModifiedBy', p.responsable || p.auteur),
    balise('cp:category', p.categorie),
  ].join('');
  return remplacerBalises(xml, 'cp:coreProperties',
    ['dc:title', 'dc:subject', 'dc:creator', 'cp:keywords', 'dc:description', 'cp:lastModifiedBy', 'cp:category'], ajout);
}

/** Réécrit `docProps/app.xml` (société, responsable, application). */
export function appXmlAvecProprietes(xml: string, p: ProprietesDocument): string {
  const ajout = [balise('Application', p.logiciel), balise('Company', p.societe), balise('Manager', p.responsable)].join('');
  return remplacerBalises(xml, 'Properties', ['Application', 'Company', 'Manager'], ajout);
}

const APP_XML_VIDE = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" '
  + 'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"/>';

/**
 * Pose les propriétés dans un fichier Office (docx, xlsx, pptx) déjà produit. La
 * bibliothèque `docx` ne sait écrire ni la société ni le responsable : on les
 * ajoute ici. Meilleur effort : en cas d'échec, le fichier part tel quel.
 */
export async function officeAvecProprietes(fichier: Blob, p: ProprietesDocument): Promise<Blob> {
  try {
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(await fichier.arrayBuffer());
    const core = await zip.file('docProps/core.xml')?.async('string');
    if (!core) return fichier;
    zip.file('docProps/core.xml', coreXmlAvecProprietes(core, p));
    const app = await zip.file('docProps/app.xml')?.async('string');
    zip.file('docProps/app.xml', appXmlAvecProprietes(app || APP_XML_VIDE, p));
    if (!app) {
      // Un app.xml ajouté doit être déclaré, sinon Word signale un fichier endommagé.
      const types = await zip.file('[Content_Types].xml')?.async('string');
      if (types && !types.includes('/docProps/app.xml')) {
        zip.file('[Content_Types].xml', types.replace('</Types>',
          '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>'));
      }
    }
    return await zip.generateAsync({ type: 'blob', mimeType: fichier.type || undefined, compression: 'DEFLATE' });
  } catch {
    return fichier;
  }
}

/** Raccourci des exports Word : propriétés du cabinet et de l'affaire actifs (ou fournis). */
export function wordAvecProprietes(
  fichier: Blob,
  opts: Parameters<typeof proprietesDocument>[0],
): Promise<Blob> {
  return officeAvecProprietes(fichier, proprietesDocument(opts));
}
