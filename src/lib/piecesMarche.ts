// Pièces d'un marché public signées par le maître d'ouvrage, importées sur l'affaire à la
// place d'un contrat du cabinet. Le type se devine du nom du fichier et reste modifiable.

export const PIECES_MARCHE = ['acte_engagement', 'ccap', 'cctp', 'autre'] as const;
export type PieceMarche = (typeof PIECES_MARCHE)[number];

/** Classement des pièces importées dans les documents de l'affaire. */
export const CATEGORIE_PIECES_MARCHE = 'Marché signé';

const LIBELLES: Record<PieceMarche, string> = {
  acte_engagement: "Acte d'engagement", ccap: 'CCAP', cctp: 'CCTP', autre: '',
};

const normaliser = (nom: string): string =>
  nom.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function devinerPiece(nomFichier: string): PieceMarche {
  const nom = normaliser(nomFichier);
  if (/\bccap\b|clauses administratives/.test(nom)) return 'ccap';
  if (/\bcctp\b|clauses techniques/.test(nom)) return 'cctp';
  if (/\bae\b|\battri1\b|acte d engagement|acte engagement/.test(nom)) return 'acte_engagement';
  return 'autre';
}

/** Nom du document : préfixé de son type, sauf si le fichier le porte déjà. */
export function nomDocumentPiece(nomFichier: string, type: PieceMarche): string {
  if (type === 'autre' || devinerPiece(nomFichier) === type) return nomFichier;
  return `${LIBELLES[type]} - ${nomFichier}`;
}
