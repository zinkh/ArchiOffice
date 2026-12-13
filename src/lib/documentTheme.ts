// ── Thème des documents générés (PDF, Excel, Word) ───────────────────────────
// Chaque cabinet peut régler l'apparence de ses documents : police, couleur
// d'accent, taille du logo, style des tableaux, texte du pied de page.
//
// Le thème par défaut reproduit EXACTEMENT la charte sobre historique (noir,
// blanc et nuances de gris, Helvetica / Arial / Calibri) : un cabinet qui ne
// touche à rien obtient les mêmes documents qu'avant. La couleur n'est qu'une
// option : un cabinet qui en veut une la choisit, l'architecte fondateur garde
// le gris.
//
// Module pur (aucun accès au DOM) : il est aussi importé par le serveur, qui
// normalise le thème reçu avant de l'enregistrer.

export type PoliceDocument = 'sans' | 'serif' | 'mono';
export type StyleTableau = 'gris' | 'filets' | 'accent';

export interface DocumentTheme {
  /** Famille de police, traduite par format (PDF, Word, Excel). */
  police: PoliceDocument;
  /** Couleur d'accent « #RRGGBB » ; null = charte sobre en gris. */
  couleurAccent: string | null;
  /** Hauteur du logo sur la première page, en mm (PDF) ; Excel la reprend en proportion. */
  logoHauteurMm: number;
  /** gris : entête foncé et lignes alternées ; filets : entête blanc sous filet ; accent : entête de la couleur d'accent. */
  styleTableau: StyleTableau;
  /** Texte du pied de page, à la place de la ligne du cabinet ; vide = ligne du cabinet. */
  piedDePageTexte: string;
}

export const LOGO_HAUTEUR_MIN_MM = 8;
export const LOGO_HAUTEUR_MAX_MM = 30;
export const PIED_DE_PAGE_MAX = 300;

export const THEME_PAR_DEFAUT: DocumentTheme = {
  police: 'sans',
  couleurAccent: null,
  logoHauteurMm: 14,
  styleTableau: 'gris',
  piedDePageTexte: '',
};

const POLICES: readonly PoliceDocument[] = ['sans', 'serif', 'mono'];
const STYLES: readonly StyleTableau[] = ['gris', 'filets', 'accent'];
const HEX = /^#[0-9a-fA-F]{6}$/;

export const LIBELLES_POLICE: Record<PoliceDocument, string> = {
  sans: 'Sans empattement (Helvetica, Arial, Calibri)',
  serif: 'Avec empattement (Times, Cambria)',
  mono: 'Chasse fixe (Courier, Consolas)',
};

export const LIBELLES_STYLE_TABLEAU: Record<StyleTableau, string> = {
  gris: 'Entête gris foncé, lignes alternées',
  filets: 'Entête blanc souligné, sans fond',
  accent: "Entête de la couleur d'accent",
};

/**
 * Rend un thème complet et sûr à partir de n'importe quelle valeur : champs
 * absents ou invalides remplacés par le défaut, valeurs bornées. Ne lève jamais.
 */
export function normaliserTheme(brut: unknown): DocumentTheme {
  const src = (brut && typeof brut === 'object' ? brut : {}) as Record<string, unknown>;
  const police = POLICES.includes(src.police as PoliceDocument) ? (src.police as PoliceDocument) : THEME_PAR_DEFAUT.police;
  const styleTableau = STYLES.includes(src.styleTableau as StyleTableau) ? (src.styleTableau as StyleTableau) : THEME_PAR_DEFAUT.styleTableau;
  const couleurAccent = typeof src.couleurAccent === 'string' && HEX.test(src.couleurAccent)
    ? src.couleurAccent.toUpperCase()
    : null;
  const hauteur = Number(src.logoHauteurMm);
  const logoHauteurMm = Number.isFinite(hauteur)
    ? Math.min(LOGO_HAUTEUR_MAX_MM, Math.max(LOGO_HAUTEUR_MIN_MM, Math.round(hauteur * 2) / 2))
    : THEME_PAR_DEFAUT.logoHauteurMm;
  const piedDePageTexte = typeof src.piedDePageTexte === 'string'
    // Une ligne de pied de page : pas de retour à la ligne ni de caractère de contrôle.
    ? src.piedDePageTexte.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, PIED_DE_PAGE_MAX)
    : '';
  return { police, couleurAccent, logoHauteurMm, styleTableau, piedDePageTexte };
}

// ── Thème actif ──────────────────────────────────────────────────────────────
// Les générateurs qui n'ont pas les réglages sous la main (tableauGris,
// docxSectionChrome) lisent le thème du cabinet courant ici ; useSettings et
// fetchAgencySettings le renseignent à chaque lecture des réglages.
let themeActif: DocumentTheme = THEME_PAR_DEFAUT;

export function setActiveDocumentTheme(brut: unknown): void {
  themeActif = normaliserTheme(brut);
}

export function getActiveDocumentTheme(): DocumentTheme {
  return themeActif;
}

/** Thème d'un jeu de réglages : le sien s'il en porte un, sinon le thème actif. */
export function themeDe(settings?: { documentTheme?: unknown } | null): DocumentTheme {
  return settings && settings.documentTheme ? normaliserTheme(settings.documentTheme) : themeActif;
}

// ── Traductions par format ───────────────────────────────────────────────────

export type Rgb = [number, number, number];

export function policePdf(t: DocumentTheme): 'helvetica' | 'times' | 'courier' {
  return t.police === 'serif' ? 'times' : t.police === 'mono' ? 'courier' : 'helvetica';
}

export function policeWord(t: DocumentTheme): string {
  return t.police === 'serif' ? 'Times New Roman' : t.police === 'mono' ? 'Courier New' : 'Arial';
}

export function policeExcel(t: DocumentTheme): string {
  return t.police === 'serif' ? 'Cambria' : t.police === 'mono' ? 'Consolas' : 'Calibri';
}

export function hexVersRgb(hex: string): Rgb {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

/** « #RRGGBB » vers l'ARGB d'ExcelJS (« FFRRGGBB »). */
export function hexVersArgb(hex: string): string {
  return `FF${hex.slice(1).toUpperCase()}`;
}

/** Couleur des filets et titres : l'accent s'il y en a un, sinon le gris donné. */
export function accentOu(t: DocumentTheme, repli: Rgb): Rgb {
  return t.couleurAccent ? hexVersRgb(t.couleurAccent) : repli;
}

/** Fond de l'entête de tableau (PDF). null : pas de fond (style « filets »). */
export function fondEnteteTableau(t: DocumentTheme, grisEntete: Rgb): Rgb | null {
  if (t.styleTableau === 'filets') return null;
  if (t.styleTableau === 'accent' && t.couleurAccent) return hexVersRgb(t.couleurAccent);
  return grisEntete;
}

/** Mélange une couleur avec du blanc (part = poids de la couleur, 0 à 1) : fond pâle des lignes alternées. */
export function eclaircir(rgb: Rgb, part: number): Rgb {
  const m = (c: number) => Math.round(255 - (255 - c) * part);
  return [m(rgb[0]), m(rgb[1]), m(rgb[2])];
}
