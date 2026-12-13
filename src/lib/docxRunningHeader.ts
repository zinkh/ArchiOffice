// ── En-tête des pages suivantes d'un document Word ───────────────────────────
// Même règle que les PDF (pdfLetterhead.drawCompactHeader) : le logo et les
// coordonnées ne figurent que sur la PREMIÈRE page ; les suivantes portent une
// seule ligne, l'agence en texte à gauche et le nom du document à droite.
import type { Header, Footer, Paragraph } from 'docx';
import { largeurUtileWord, type Orientation } from './exportOrientation';
import { getActiveDocumentTheme, policeWord } from './documentTheme';

/** Dimensions d'une page A4 portrait en twips : docx les permute lui-même en paysage. */
const A4_LARGEUR = 11906;
const A4_HAUTEUR = 16838;

/**
 * Police de la charte pour les documents Word : sans style par défaut, Word
 * retombe sur Times New Roman. Ne fixe que la police (tailles et couleurs
 * restent à chaque document).
 *
 * Le nom reste historique (Arial est la police par défaut), mais la police est
 * celle du thème des documents du cabinet (documentTheme.ts). Elle est lue par
 * un accesseur, à la construction du Document, et non à l'import du module : un
 * thème chargé après coup est donc bien pris en compte.
 */
const policeDuThemeActif = () => ({ get font(): string { return policeWord(getActiveDocumentTheme()); } });
export const STYLES_WORD_ARIAL = {
  default: {
    document: { run: policeDuThemeActif() },
    title: { run: policeDuThemeActif() },
    heading1: { run: policeDuThemeActif() },
    heading2: { run: policeDuThemeActif() },
    heading3: { run: policeDuThemeActif() },
    heading4: { run: policeDuThemeActif() },
    heading5: { run: policeDuThemeActif() },
    heading6: { run: policeDuThemeActif() },
  },
};

export interface SectionChrome {
  properties: { titlePage: true; page: { size: { width: number; height: number; orientation: any } } };
  headers: { first: Header; default: Header };
  footers?: { first: Footer; default: Footer };
}

/**
 * Propriétés d'une section Word : en-tête complet sur la première page, ligne
 * réduite ensuite, même pied de page partout. `firstHeader` vide : la première
 * page n'a pas d'en-tête (le document porte déjà le sien dans son corps).
 */
export async function docxSectionChrome(opts: {
  agencyName?: string;
  documentTitle: string;
  firstHeader?: Paragraph[];
  footer?: Paragraph[];
  /** Pied de la première page, quand il diffère du pied des autres pages. */
  firstFooter?: Paragraph[];
  /** Orientation de la page A4 ; absente, vertical comme avant. */
  orientation?: Orientation;
}): Promise<SectionChrome> {
  const { Header, Footer, Paragraph, TextRun, BorderStyle, PageOrientation } = await import('docx');
  const orientation = opts.orientation ?? 'portrait';
  const theme = getActiveDocumentTheme();
  const police = policeWord(theme);
  const accent = theme.couleurAccent ? theme.couleurAccent.slice(1) : null;
  const compact = new Header({
    children: [new Paragraph({
      tabStops: [{ type: 'right' as any, position: largeurUtileWord(orientation) }],
      border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: accent ?? 'D1D5DB', space: 2 } },
      spacing: { after: 160 },
      children: [
        new TextRun({ text: opts.agencyName || '', bold: true, size: 16, color: accent ?? '111827', font: police }),
        new TextRun({ text: `\t${opts.documentTitle}`, size: 16, color: '6B7280', font: police }),
      ],
    })],
  });
  const first = new Header({ children: opts.firstHeader?.length ? opts.firstHeader : [new Paragraph({})] });
  return {
    properties: {
      titlePage: true,
      page: {
        size: {
          width: A4_LARGEUR, height: A4_HAUTEUR,
          orientation: orientation === 'paysage' ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
        },
      },
    },
    headers: { first, default: compact },
    ...(opts.footer ? { footers: { first: new Footer({ children: opts.firstFooter ?? opts.footer }), default: new Footer({ children: opts.footer }) } } : {}),
  };
}
