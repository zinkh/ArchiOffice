// Formule de notation du prix et pondération du critère prix lues dans le
// règlement de consultation (DCE). Calcul pur et déterministe, sans IA : on
// cherche les écritures usuelles (« Note = 40 × Pmin / P », « prix de l'offre
// la moins-disante / prix de l'offre analysée », « 1 − (P − Pmin) / Pmin ») et
// on rend l'extrait trouvé pour que l'architecte le relise. Rien n'est deviné :
// une formule absente ou d'une autre forme reste null.
import type { PriceFormula } from './competitorFees';

export interface PriceRule {
  formula: PriceFormula | null;
  /** Extrait du règlement où la formule a été lue. */
  formulaExcerpt: string | null;
  /** Note maximale (ou pondération en %) du critère prix. */
  weight: number | null;
  weightExcerpt: string | null;
  /** Formule trouvée mais d'une forme que l'outil ne sait pas calculer. */
  unsupported: string | null;
}

function fold(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’']/g, "'").replace(/[×∗]/g, '*').replace(/[–—−]/g, '-');
}

/** Lignes du texte, avec un peu de contexte : une formule est souvent écrite sur deux lignes. */
function windows(text: string): Array<{ raw: string; folded: string }> {
  const lines = text.replace(/\r/g, '').split('\n').map(l => l.trim()).filter(Boolean);
  // Chaque ligne seule d'abord, puis avec ses deux suivantes : l'extrait rendu reste le plus court possible.
  const singles = lines.map(l => ({ raw: l, folded: fold(l) }));
  const joined = lines.map((l, i) => {
    const raw = [l, lines[i + 1] ?? '', lines[i + 2] ?? ''].join(' ').replace(/\s+/g, ' ').trim();
    return { raw, folded: fold(raw) };
  });
  return [...singles, ...joined];
}

const MIN = String.raw`(?:p\s*min\w*|pmin\w*|p\s*m\b|pm\b|o\s*min|omin|om\b|m\s*min|mmin|prix (?:le plus bas|minimum|mini)|(?:offre|prix|montant)(?: de l'offre)? (?:la )?(?:plus basse|moins[- ]?disante|la moins chere)|offre (?:economiquement )?la plus basse|moins[- ]?disant)`;
const CAND = String.raw`(?:p\b|po\b|pc\b|pa\b|pn\b|px\b|p\s*\(?(?:i|n|c|o|a)\)?|o\b|oc\b|oa\b|on\b|prix (?:de l'offre|du candidat|propose|analyse)|offre (?:analysee|consideree|du candidat|examinee)|montant (?:de l'offre|propose))`;

const PROPORTIONAL = new RegExp(String.raw`${MIN}\s*\)?\s*(?:/|divise par|sur)\s*\(?\s*${CAND}`);
const LINEAR = [
  new RegExp(String.raw`1\s*-\s*\(?\s*\(?\s*${CAND}\s*-\s*${MIN}\s*\)?\s*(?:/|divise par)\s*${MIN}`),
  new RegExp(String.raw`2\s*-\s*\(?\s*${CAND}\s*(?:/|divise par)\s*${MIN}`),
];
const OTHER = [
  { re: /moyenne des (?:offres|prix)|prix moyen|offre moyenne/, label: "formule fondée sur la moyenne des offres" },
  { re: /estimation (?:de l'acheteur|du pouvoir adjudicateur|administrative)|prix de reference/, label: "formule fondée sur une estimation de l'acheteur" },
  { re: /\^\s*2|au carre|quadratique/, label: 'formule quadratique' },
];

function priceContext(folded: string): boolean {
  return /prix|financ|honorair|montant|offre|note/.test(folded);
}

function weightOf(wins: Array<{ raw: string; folded: string }>): { weight: number | null; excerpt: string | null } {
  const patterns = [
    /(?:crit[eè]re\s*(?:n°\s*\d\s*)?[:-]?\s*)?(?:le\s+)?prix(?: des prestations| de l'offre| global| \(?honoraires\)?|\s*\/\s*honoraires)?\s*(?:\(|:|-|=|pondere a|pondere|ponderation de|ponderation|note sur|sur|pour)?\s*(\d{1,2}(?:[.,]\d)?)\s*(%|points?|pts)/,
    /(\d{1,2}(?:[.,]\d)?)\s*(%|points?|pts)\s*(?:\)|:|-|pour|:\s*le)?\s*(?:le\s+)?(?:critere\s+)?(?:du\s+)?prix/,
    /(?:valeur|offre) financiere\s*(?:\(|:|-|=|ponderee a|ponderation)?\s*(\d{1,2}(?:[.,]\d)?)\s*(%|points?|pts)/,
  ];
  for (const w of wins) {
    if (/sous[- ]critere/.test(w.folded)) continue;
    for (const re of patterns) {
      const m = w.folded.match(re);
      if (!m) continue;
      const v = Number(m[1].replace(',', '.'));
      if (v >= 5 && v <= 80) return { weight: v, excerpt: w.raw.slice(0, 300) };
    }
  }
  return { weight: null, excerpt: null };
}

export function detectPriceRule(text: string): PriceRule {
  const wins = windows(text || '');
  let formula: PriceFormula | null = null;
  let formulaExcerpt: string | null = null;
  let unsupported: string | null = null;
  for (const w of wins) {
    if (!priceContext(w.folded)) continue;
    if (LINEAR.some(re => re.test(w.folded))) { formula = 'lineaire'; formulaExcerpt = w.raw.slice(0, 300); break; }
    if (PROPORTIONAL.test(w.folded)) { formula = 'proportionnelle'; formulaExcerpt = w.raw.slice(0, 300); break; }
  }
  if (!formula) {
    for (const w of wins) {
      if (!/prix|financ|honorair/.test(w.folded) || !/note|formule|calcul/.test(w.folded)) continue;
      const other = OTHER.find(o => o.re.test(w.folded));
      if (other) { unsupported = `${other.label} : ${w.raw.slice(0, 300)}`; break; }
    }
  }
  const { weight, excerpt } = weightOf(wins);
  return { formula, formulaExcerpt, weight, weightExcerpt: excerpt, unsupported };
}
