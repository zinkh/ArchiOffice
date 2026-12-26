// Classement des pièces d'une offre reçue hors plateforme (financier, technique, administratif) et choix du
// bordereau à analyser parmi les tableurs déposés, contenu d'un ZIP compris.
//
// Tout se lit au NOM du fichier, puis de ses dossiers : aucun contenu n'est ouvert. C'est une proposition, que
// l'architecte corrige dans la fenêtre d'import ou dans le panneau ; sa correction (`nature` enregistrée) l'emporte.
import { nomComparable } from './depotsSynthese';
import { estTableur, type NaturePiece, type PieceRecue } from './offresRecues';

export const NATURES_PIECES: readonly NaturePiece[] = ['financier', 'technique', 'administratif', 'autre'];

export const LIBELLES_NATURES: Record<NaturePiece, string> = {
  financier: 'Financier', technique: 'Technique', administratif: 'Administratif', autre: 'À classer',
};

const MOTS_BORDEREAU = ['dpgf', 'bpu', 'dqe', 'bordereau', 'detail quantitatif'];

/** Financier dans un nom de fichier ; muet dans un nom de dossier, qui contient souvent tout l'envoi (« Offre/Kbis.pdf »). */
const MOTS_OFFRE = ['offre', 'variante', 'option'];

/**
 * Règles lues dans l'ordre, la première qui répond l'emporte. Les mots de l'offre passent avant les mots
 * administratifs (« Offre attestation de prix » n'est pas une attestation) : une pièce de l'offre ne doit jamais
 * partir dans le marquage groupé des pièces administratives.
 */
const REGLES: ReadonlyArray<{ nature: NaturePiece; mots: readonly string[] }> = [
  { nature: 'financier', mots: [...MOTS_BORDEREAU, 'devis', 'chiffrage', 'estimatif', 'prix', 'financier', 'financiere', 'acte d engagement', 'acte engagement'] },
  { nature: 'technique', mots: ['memoire', 'planning', 'technique', 'methodologie', 'methodologique', 'notice', 'fdes', 'ppsps', 'soged', 'organigramme', 'moyen humain', 'moyen materiel', 'reference'] },
  { nature: 'financier', mots: MOTS_OFFRE },
  {
    nature: 'administratif',
    mots: [
      'kbis', 'k bis', 'extrait', 'attestation', 'assurance', 'decennale', 'urssaf', 'vigilance', 'fiscale', 'fiscal', 'regularite',
      'rib', 'iban', 'siret', 'siren', 'qualibat', 'qualifelec', 'qualit enr', 'rge', 'certificat', 'habilitation', 'cni', 'identite',
      'pouvoir', 'delegation', 'statut', 'administratif', 'administrative', 'candidature', 'dc1', 'dc2', 'dc4', 'dume',
    ],
  },
  { nature: 'technique', mots: ['fiche', 'plan', 'documentation', 'catalogue'] },
];

// Un mot entier, au singulier ou au pluriel (« Attestations », « Certificats »), jamais dans un autre mot.
const contient = (texte: string, mots: readonly string[]): boolean => mots.some(m => new RegExp(`(^| )${m}s?( |$)`).test(texte));

const natureDuTexte = (nom: string, regles: typeof REGLES): NaturePiece | null => {
  const texte = nomComparable(nom);
  return texte ? regles.find(r => contient(texte, r.mots))?.nature ?? null : null;
};

const REGLES_DOSSIER = REGLES.filter(r => r.mots !== MOTS_OFFRE);

/** Nature proposée : le nom du fichier d'abord, puis ses dossiers, du plus proche au plus lointain. */
export function classerPiece(chemin: string): NaturePiece {
  const [fichier = '', ...dossiers] = chemin.split('/').filter(Boolean).reverse();
  const duFichier = natureDuTexte(fichier, REGLES);
  if (duFichier) return duFichier;
  for (const d of dossiers) {
    const nature = natureDuTexte(d, REGLES_DOSSIER);
    if (nature) return nature;
  }
  return 'autre';
}

/** Nature d'une pièce : celle enregistrée, à défaut (pièces antérieures au classement) celle que dit son nom. */
export const natureDe = (o: { nature?: NaturePiece; nom: string; chemin?: string }): NaturePiece =>
  o.nature ?? classerPiece(o.chemin || o.nom);

/** Range des éléments par nature, dans l'ordre d'affichage, sans les groupes vides. */
export function grouperParNature<T>(liste: readonly T[], nature: (x: NoInfer<T>) => NaturePiece): { nature: NaturePiece; pieces: T[] }[] {
  return NATURES_PIECES
    .map(n => ({ nature: n, pieces: liste.filter(x => nature(x) === n) }))
    .filter(g => g.pieces.length > 0);
}

/** 3 : bordereau nommé comme tel ; 2 : pièce financière ; 1 : nom muet ; 0 : pièce technique ou administrative. */
const rangBordereau = (p: PieceRecue): number => {
  if (contient(nomComparable(p.file.name), MOTS_BORDEREAU)) return 3;
  const nature = classerPiece(p.chemin);
  return nature === 'financier' ? 2 : nature === 'autre' ? 1 : 0;
};

export interface ChoixBordereau {
  bordereau: PieceRecue | null;
  /** Plusieurs tableurs d'un ZIP se valent : rien n'est choisi, l'architecte désigne le bon. */
  ambigu: boolean;
}

/**
 * Le tableur à analyser comme bordereau. Un tableur déposé seul passe avant ceux d'un ZIP (il a été choisi
 * exprès) ; dans un ZIP, le mieux nommé est proposé, sauf égalité (un DPGF par lot, par exemple).
 */
export function choisirBordereau(pieces: readonly PieceRecue[]): ChoixBordereau {
  const tableurs = pieces.filter(p => estTableur(p.file.name));
  const meilleurs = (liste: PieceRecue[]): PieceRecue[] => {
    const max = Math.max(...liste.map(rangBordereau));
    return liste.filter(p => rangBordereau(p) === max);
  };
  const isoles = tableurs.filter(p => !p.archive);
  if (isoles.length > 0) return { bordereau: meilleurs(isoles)[0], ambigu: false };
  const possibles = tableurs.filter(p => rangBordereau(p) > 0);
  if (possibles.length === 0) return { bordereau: null, ambigu: false };
  const retenus = meilleurs(possibles);
  return retenus.length === 1 ? { bordereau: retenus[0], ambigu: false } : { bordereau: null, ambigu: true };
}
