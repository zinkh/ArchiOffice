// ── Texte sûr pour les polices standard de jsPDF ─────────────────────────────
// Helvetica n'écrit que le jeu WinAnsi (Windows-1252). Un seul caractère hors
// de ce jeu (≤, ≥, ≈, →, ∅, espace fine insécable...) fait passer TOUTE la
// ligne en encodage 2 octets : lettres espacées démesurément, largeur mesurée
// fausse, ligne qui déborde de la page. On remplace donc ces caractères par un
// équivalent lisible AVANT de mesurer et d'écrire.

const REMPLACEMENTS: Record<string, string> = {
  '≤': '<=', '≥': '>=', '≈': '~', '≠': '!=', '→': '->', '←': '<-', '↔': '<->',
  '−': '-', '‑': '-', '‒': '-', '―': '-', '∅': 'Ø', '⌀': 'Ø', '∞': 'infini',
  '√': 'racine', '∑': 'somme', 'Δ': 'delta', 'λ': 'lambda', 'Ω': 'ohm',
  '✓': 'x', '✔': 'x', '✗': 'x', '✘': 'x', '□': '[ ]', '☐': '[ ]', '☑': '[x]',
  '▪': '-', '■': '-', '●': '•', '◦': '-', '‣': '-', '′': "'", '″': '"',
  '㎡': 'm²', '㎥': 'm³', '㎜': 'mm', '㎝': 'cm', '㎞': 'km', '℃': '°C',
  ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ',
  ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ', '　': ' ',
  '​': '', '‌': '', '‍': '', '﻿': '',
};

// Les caractères de 0x80 à 0x9F de Windows-1252 qui ne sont pas du Latin-1.
const WINANSI_SPECIAUX = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');

const estWinAnsi = (c: string): boolean => {
  const code = c.charCodeAt(0);
  return c.length === 1 && (code === 9 || code === 10 || (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || WINANSI_SPECIAUX.has(c));
};

// Symboles que Liberation Sans porte en plus du WinAnsi (vérifiés sur ses quatre styles).
const GLYPHES_LIBERATION = new Set('≤≥≈≠→←↔−‒―∞√∑ΔλΩ□▪■●◦′″∂∆∏∫◊');

/**
 * Le texte, débarrassé de tout caractère que la police ne sait pas écrire. Par défaut
 * Helvetica (WinAnsi) ; `liberation: true` garde aussi les symboles de Liberation Sans
 * (≤, ≥, ≈, ≠, →...) quand cette police est embarquée dans le PDF.
 */
/** La police d'un PDF : sa famille (`LiberationSans` ou `helvetica`) et si Liberation Sans est bien embarquée. */
export interface PolicePdf { famille: string; liberation: boolean }

/**
 * Options d'un tableau jspdf-autotable avec la police du document : la famille s'applique à tout le tableau
 * (en-tête, corps, pied) et le texte de chaque cellule passe par `textePdf`, qui garde ≤ ≥ ≈ ≠ → avec Liberation
 * Sans et les remplace sinon. Le `didParseCell` d'origine est conservé et appelé ensuite. Liberation Sans a les
 * métriques d'Arial et d'Helvetica : colonnes et sauts de page ne bougent pas.
 */
export function optionsAvecPolice<T extends Record<string, any>>(options: T, police: PolicePdf): T & { didParseCell: (data: any) => void } {
  const origine = options.didParseCell;
  return {
    ...options,
    styles: { ...options.styles, font: police.famille },
    didParseCell: (data: any) => {
      if (Array.isArray(data.cell?.text)) data.cell.text = data.cell.text.map((t: string) => textePdf(String(t), { liberation: police.liberation }));
      origine?.(data);
    },
  };
}

export function textePdf(texte: string, opts: { liberation?: boolean } = {}): string {
  if (!texte) return texte;
  let sortie = '';
  for (const c of texte) {
    if (estWinAnsi(c) || (opts.liberation && GLYPHES_LIBERATION.has(c))) { sortie += c; continue; }
    if (c in REMPLACEMENTS) { sortie += REMPLACEMENTS[c]; continue; }
    // Lettre accentuée hors Latin-1 (ă, ő...) : on garde la lettre de base.
    const base = c.normalize('NFD').replace(/[̀-ͯ]/g, '');
    sortie += [...base].every(estWinAnsi) ? base : '';
  }
  return sortie;
}
