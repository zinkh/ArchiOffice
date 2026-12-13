// ── Thème des documents du cabinet, côté agents ──────────────────────────────
// Copie volontaire de src/lib/documentTheme.ts : ce paquet n'importe rien du code
// applicatif (même raison que parseStorageRef dans context.ts). Les deux fichiers
// doivent rester identiques sur la normalisation : tests/documentThemeParity.test.ts
// compare leurs sorties et échoue à la moindre dérive.
//
// Le thème par défaut est la charte sobre d'origine (noir, blanc, gris, Helvetica /
// Arial / Calibri) ; un cabinet qui n'a rien réglé obtient les mêmes fichiers qu'avant.

export type PoliceDocument = 'sans' | 'serif' | 'mono';
export type StyleTableau = 'gris' | 'filets' | 'accent';

export interface DocumentTheme {
  police: PoliceDocument;
  /** « #RRGGBB », ou null pour la charte sobre en gris. */
  couleurAccent: string | null;
  logoHauteurMm: number;
  styleTableau: StyleTableau;
  /** Texte du pied de page à la place de la ligne du cabinet ; vide = ligne du cabinet. */
  piedDePageTexte: string;
}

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

/** Valide tout : champs absents ou invalides remplacés par le défaut, valeurs bornées. Ne lève jamais. */
export function normaliserTheme(brut: unknown): DocumentTheme {
  const src = (brut && typeof brut === 'object' ? brut : {}) as Record<string, unknown>;
  const police = POLICES.includes(src.police as PoliceDocument) ? (src.police as PoliceDocument) : THEME_PAR_DEFAUT.police;
  const styleTableau = STYLES.includes(src.styleTableau as StyleTableau) ? (src.styleTableau as StyleTableau) : THEME_PAR_DEFAUT.styleTableau;
  const couleurAccent = typeof src.couleurAccent === 'string' && HEX.test(src.couleurAccent)
    ? src.couleurAccent.toUpperCase()
    : null;
  const hauteur = Number(src.logoHauteurMm);
  const logoHauteurMm = Number.isFinite(hauteur)
    ? Math.min(30, Math.max(8, Math.round(hauteur * 2) / 2))
    : THEME_PAR_DEFAUT.logoHauteurMm;
  const piedDePageTexte = typeof src.piedDePageTexte === 'string'
    ? src.piedDePageTexte.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 300)
    : '';
  return { police, couleurAccent, logoHauteurMm, styleTableau, piedDePageTexte };
}

export type Rgb = [number, number, number];

export const policePdf = (t: DocumentTheme): 'helvetica' | 'times' | 'courier' =>
  t.police === 'serif' ? 'times' : t.police === 'mono' ? 'courier' : 'helvetica';

export const policeWord = (t: DocumentTheme): string =>
  t.police === 'serif' ? 'Times New Roman' : t.police === 'mono' ? 'Courier New' : 'Arial';

export const policeExcel = (t: DocumentTheme): string =>
  t.police === 'serif' ? 'Cambria' : t.police === 'mono' ? 'Consolas' : 'Calibri';

export const hexVersRgb = (hex: string): Rgb =>
  [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];

/** « #RRGGBB » vers l'ARGB d'ExcelJS. */
export const hexVersArgb = (hex: string): string => `FF${hex.slice(1).toUpperCase()}`;

/** Sans le « # », pour docx. */
export const hexSansDiese = (hex: string): string => hex.slice(1).toUpperCase();
