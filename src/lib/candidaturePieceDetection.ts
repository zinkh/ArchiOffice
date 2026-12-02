// ── Détection du type d'une pièce de candidature ─────────────────────────────
// Reconnaît, d'après le nom du fichier, la pièce habituellement demandée au stade
// candidature d'un marché public (DC1, DC2, DUME, Kbis, attestations, assurance...).
// Logique pure : aucune lecture du contenu du fichier, aucun appel réseau. Une pièce
// non reconnue renvoie `null` : l'écran la dépose sans rien deviner.

export type CandidaturePieceKind =
  | 'dc1' | 'dc2' | 'dume' | 'kbis' | 'attestation_fiscale' | 'attestation_sociale'
  | 'assurance' | 'attestation_honneur' | 'references' | 'cv' | 'note_presentation'
  | 'chiffre_affaires' | 'effectifs' | 'qualification' | 'rib' | 'pouvoir' | 'groupement';

export interface CandidaturePieceType {
  kind: CandidaturePieceKind;
  /** Libellé affiché et utilisé pour créer la pièce demandée si l'appel d'offres n'en a pas. */
  label: string;
  /** Motifs cherchés dans le nom du fichier normalisé (minuscules, sans accents, séparateurs en espaces). */
  patterns: RegExp[];
  /** Mots qui rattachent une pièce demandée existante (libellé du règlement) à ce type. */
  labelKeywords: RegExp[];
}

// L'ordre compte : le premier type dont un motif correspond l'emporte.
export const CANDIDATURE_PIECE_TYPES: CandidaturePieceType[] = [
  { kind: 'dc1', label: 'DC1 : lettre de candidature', patterns: [/\bdc ?1\b/, /lettre de candidature/], labelKeywords: [/\bdc ?1\b/, /lettre de candidature/] },
  { kind: 'dc2', label: 'DC2 : déclaration du candidat', patterns: [/\bdc ?2\b/, /declaration du candidat/], labelKeywords: [/\bdc ?2\b/, /declaration du candidat/] },
  { kind: 'dume', label: 'DUME', patterns: [/\bdume\b/, /document unique de marche/], labelKeywords: [/\bdume\b/, /document unique de marche/] },
  { kind: 'groupement', label: 'Convention de groupement', patterns: [/groupement/, /cotraitan/, /co traitan/, /sous traitan/, /\bdc ?4\b/], labelKeywords: [/groupement/, /cotraitan/, /sous traitan/, /\bdc ?4\b/] },
  { kind: 'kbis', label: 'Extrait Kbis', patterns: [/\bk ?bis\b/, /extrait (d )?immatriculation/, /\binsee\b/, /avis de situation/], labelKeywords: [/\bk ?bis\b/, /immatriculation/, /\binsee\b/] },
  { kind: 'attestation_fiscale', label: 'Attestation de régularité fiscale', patterns: [/fiscal/, /\bdgfip\b/, /\bnoti ?2\b/], labelKeywords: [/fiscal/, /\bnoti ?2\b/, /impots?/] },
  { kind: 'attestation_sociale', label: 'Attestation de vigilance (URSSAF)', patterns: [/\burssaf\b/, /vigilance/, /regularite sociale/, /attestation.*sociale/, /\bnoti ?3\b/], labelKeywords: [/\burssaf\b/, /vigilance/, /sociale?s?\b/, /\bnoti ?3\b/] },
  { kind: 'assurance', label: 'Attestation d’assurance (RC et décennale)', patterns: [/assurance/, /\brc ?pro\b/, /responsabilite civile/, /decennale/, /\bmaf\b/], labelKeywords: [/assurance/, /responsabilite civile/, /decennal/, /\brc\b/] },
  { kind: 'attestation_honneur', label: 'Attestation sur l’honneur', patterns: [/sur l honneur/, /\bhonneur\b/, /interdiction de soumissionner/], labelKeywords: [/honneur/, /interdiction de soumissionner/, /exclusion/] },
  { kind: 'rib', label: 'RIB', patterns: [/\brib\b/, /\biban\b/, /releve d identite bancaire/], labelKeywords: [/\brib\b/, /\biban\b/, /identite bancaire/] },
  { kind: 'pouvoir', label: 'Pouvoir du signataire', patterns: [/pouvoir/, /habilitation/, /delegation de signature/], labelKeywords: [/pouvoir/, /habilitation/, /delegation/] },
  { kind: 'chiffre_affaires', label: 'Chiffre d’affaires', patterns: [/chiffre d affaires?/, /\bbilan\b/, /liasse fiscale/], labelKeywords: [/chiffre d affaires?/, /capacites? (economiques?|financieres?)/, /bilan/] },
  { kind: 'effectifs', label: 'Effectifs', patterns: [/effectifs?/, /\bdsn\b/], labelKeywords: [/effectifs?/] },
  { kind: 'qualification', label: 'Qualifications professionnelles', patterns: [/qualification/, /\bopqibi\b/, /\bqualibat\b/, /\brge\b/, /diplomes?/, /ordre des architectes/, /certificat/], labelKeywords: [/qualification/, /\bopqibi\b/, /\brge\b/, /diplomes?/, /ordre des architectes/, /certificat/] },
  { kind: 'references', label: 'Références', patterns: [/\breferences?\b/, /\brealisations?\b/, /fiches? (de )?projets?/], labelKeywords: [/references?/, /realisations?/] },
  { kind: 'cv', label: 'CV de l’équipe', patterns: [/\bcv\b/, /curriculum/, /moyens humains/, /organigramme/], labelKeywords: [/\bcv\b/, /curriculum/, /moyens humains/, /competences/] },
  { kind: 'note_presentation', label: 'Note de présentation de l’agence', patterns: [/presentation (de )?l ?agence/, /presentation (de )?la societe/, /note de presentation/, /plaquette/, /moyens techniques/], labelKeywords: [/presentation/, /moyens techniques/, /capacites? techniques?/] },
];

/** Minuscules, sans accents, extension retirée, tout séparateur ramené à une espace. */
export function normalizeFileLabel(name: string): string {
  return name
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’']/g, ' ')
    .replace(/[_\-.()[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Type de pièce reconnu d'après le nom du fichier, ou `null` quand rien ne le désigne. */
export function detectCandidaturePiece(fileName: string): CandidaturePieceType | null {
  const normalized = normalizeFileLabel(fileName);
  if (!normalized) return null;
  return CANDIDATURE_PIECE_TYPES.find(type => type.patterns.some(p => p.test(normalized))) ?? null;
}

export interface PieceLike { id: string; section: string; label: string; status?: string; document_id?: string | null }

/**
 * Pièce demandée de la candidature qui correspond au type détecté : celle dont le libellé porte
 * un mot du type et qui n'est pas encore rattachée à un document.
 */
export function findMatchingPiece<T extends PieceLike>(type: CandidaturePieceType, pieces: T[]): T | null {
  return pieces.find(p => {
    if (p.section !== 'candidature' || p.document_id) return false;
    const label = normalizeFileLabel(p.label);
    return type.labelKeywords.some(k => k.test(label));
  }) ?? null;
}
