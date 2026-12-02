import { describe, expect, it } from 'vitest';
import { detectCandidaturePiece, findMatchingPiece, normalizeFileLabel, CANDIDATURE_PIECE_TYPES } from '../candidaturePieceDetection';

describe('normalizeFileLabel', () => {
  it('retire extension, accents, séparateurs et casse', () => {
    expect(normalizeFileLabel('Attestation_Régularité-Fiscale (2026).PDF')).toBe('attestation regularite fiscale 2026');
  });
});

describe('detectCandidaturePiece', () => {
  it.each([
    ['DC1_lettre_candidature.pdf', 'dc1'],
    ['dc2 declaration du candidat.docx', 'dc2'],
    ['DUME_AAZS.xml', 'dume'],
    ['Extrait Kbis 2026.pdf', 'kbis'],
    ['attestation-regularite-fiscale.pdf', 'attestation_fiscale'],
    ['Attestation de vigilance URSSAF.pdf', 'attestation_sociale'],
    ['Attestation assurance RC pro MAF.pdf', 'assurance'],
    ['Attestation sur l’honneur.pdf', 'attestation_honneur'],
    ['RIB agence.pdf', 'rib'],
    ['Références_2020-2025.pdf', 'references'],
    ['CV_equipe.pdf', 'cv'],
    ['Chiffre d affaires 3 derniers exercices.xlsx', 'chiffre_affaires'],
    ['Inscription ordre des architectes.pdf', 'qualification'],
    ['Presentation de l agence.pdf', 'note_presentation'],
  ])('%s -> %s', (name, kind) => {
    expect(detectCandidaturePiece(name)?.kind).toBe(kind);
  });

  it('ne devine rien pour un nom sans indice', () => {
    expect(detectCandidaturePiece('scan0042.pdf')).toBeNull();
    expect(detectCandidaturePiece('')).toBeNull();
  });

  it('chaque type est joignable par son propre libellé de pièce', () => {
    for (const t of CANDIDATURE_PIECE_TYPES) {
      const label = normalizeFileLabel(t.label);
      expect(t.labelKeywords.some(k => k.test(label)), t.kind).toBe(true);
    }
  });
});

describe('findMatchingPiece', () => {
  const dc1 = detectCandidaturePiece('DC1.pdf')!;
  const pieces = [
    { id: 'a', section: 'offre_technique', label: 'DC1 (autre section)' },
    { id: 'b', section: 'candidature', label: 'Lettre de candidature (DC1)', document_id: 'deja' },
    { id: 'c', section: 'candidature', label: 'Lettre de candidature DC1' },
  ];

  it('reprend une pièce de candidature libre et ignore celles déjà rattachées ou d’une autre section', () => {
    expect(findMatchingPiece(dc1, pieces)?.id).toBe('c');
  });

  it('renvoie null sans pièce correspondante', () => {
    expect(findMatchingPiece(detectCandidaturePiece('Kbis.pdf')!, pieces)).toBeNull();
  });
});
