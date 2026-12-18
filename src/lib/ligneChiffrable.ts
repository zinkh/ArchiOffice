// ── Ligne chiffrable d'un DPGF ou d'un bordereau : UNE seule règle ───────────
//
// Une ligne porte un prix (et compte dans les totaux, le comparatif, la saisie des offres, l'import des offres et
// les exports) si et seulement si :
//   - elle n'a pas de sous-article (un parent porte la somme de ses enfants) ;
//   - elle n'est pas réservée au CCTP ;
//   - son type n'est pas un titre, un commentaire ou un sous-total.
//
// Avant (incident SELIA, lot 03, déc. 2026), les totaux retenaient toute ligne sans enfant et le comparatif
// excluait en plus les titres : un titre sans sous-article mais chiffré était compté par le DPGF et ignoré par
// la saisie des offres (« introuvable »). Le paquet des agents en garde une copie conforme
// (packages/archioffice-agents/src/server/consultationPostes.ts, `estTypeChiffrable`).

export const TYPES_NON_CHIFFRABLES = ['titre', 'commentaire', 'sous-total'] as const;

interface LigneTypee { type?: string; children?: unknown[]; cctpOnly?: boolean }

/** Le type de la ligne admet-il un prix ? (un type absent vaut « ouvrage »). */
export const estTypeChiffrable = (l: Pick<LigneTypee, 'type'>): boolean =>
  !(TYPES_NON_CHIFFRABLES as readonly string[]).includes(String(l.type ?? ''));

/** Feuille chiffrable : sans sous-article, hors CCTP seul, d'un type qui admet un prix. */
export const estArticleChiffrable = (l: LigneTypee): boolean =>
  !l.cctpOnly && !(Array.isArray(l.children) && l.children.length > 0) && estTypeChiffrable(l);

/**
 * Saisir une quantité ou un prix non nul sur une feuille qui n'admet pas de prix (un titre resté sans
 * sous-article) en fait un article : sinon le montant serait affiché mais compté nulle part.
 */
export const typeApresChiffrage = (l: LigneTypee, valeur: number): { type?: 'ouvrage' } =>
  valeur > 0 && !(Array.isArray(l.children) && l.children.length > 0) && !estTypeChiffrable(l) ? { type: 'ouvrage' } : {};
