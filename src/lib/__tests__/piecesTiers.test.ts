import { describe, expect, it } from 'vitest';
import {
  ajouterMois, echeance, etatDossier, etatPiece, piecesARemettre, piecesExigees, prochaineRelance,
  REGLAGES_TIERS_DEFAUT, signatureAlerte, statutTiers, type DocumentTiers,
} from '../piecesTiers';

const AUJOURDHUI = '2026-06-01';
const doc = (p: Partial<DocumentTiers>): DocumentTiers => ({ id: 'd', doc_type: 'urssaf', statut: 'valide', uploaded_at: '2026-01-01', ...p });

describe('pièces exigées et échéances', () => {
  it('dépend du rôle, sauf liste choisie par le cabinet', () => {
    expect(piecesExigees('entreprise')).toContain('travailleurs_etrangers');
    expect(piecesExigees('cotraitant')).not.toContain('travailleurs_etrangers');
    expect(piecesExigees('entreprise', ['rib', 'inconnu'])).toEqual(['rib']);
  });

  it('compte la validité depuis l’émission en restant dans le mois', () => {
    expect(ajouterMois('2026-08-31', 6)).toBe('2027-02-28');
    expect(echeance('urssaf', '2026-01-15', null)).toBe('2026-07-15');
    expect(echeance('urssaf', '2026-01-15', '2026-03-01')).toBe('2026-03-01');
    expect(echeance('rib', '2026-01-15', null)).toBeNull();
  });
});

describe('statut d’une pièce', () => {
  const etat = (documents: DocumentTiers[]) => etatPiece('urssaf', true, documents, AUJOURDHUI, 30).statut;

  it('va de manquante à périmée', () => {
    expect(etat([])).toBe('manquante');
    expect(etat([doc({ statut: 'a_verifier' })])).toBe('a_verifier');
    expect(etat([doc({ date_expiration: '2026-12-31' })])).toBe('valide');
    expect(etat([doc({ date_expiration: '2026-06-15' })])).toBe('expire_bientot');
    expect(etat([doc({ date_expiration: '2026-05-31' })])).toBe('expiree');
    expect(etat([doc({ statut: 'refuse', commentaire: 'illisible' })])).toBe('refusee');
  });

  it('une pièce à jour reste valable quand un nouvel envoi est refusé', () => {
    expect(etat([doc({ date_expiration: '2026-12-31' }), doc({ id: 'e', statut: 'refuse', uploaded_at: '2026-02-01' })])).toBe('valide');
  });
});

describe('dossier, relances et alertes', () => {
  const pieces = etatDossier(['urssaf', 'kbis'], [doc({ date_expiration: '2026-05-01' })], AUJOURDHUI, 30);

  it('signale un dossier non conforme et liste ce qui est à remettre', () => {
    expect(statutTiers(pieces)).toBe('non_conforme');
    expect(piecesARemettre(pieces).map(p => p.type)).toEqual(['kbis', 'urssaf']);
    expect(signatureAlerte(pieces, false)).toBe('urssaf:expiree:2026-05-01');
    expect(signatureAlerte(pieces, true)).toContain('sans_reponse');
  });

  it('ne prévoit une relance qu’après un premier envoi et sous le plafond', () => {
    const envoye = { sent_at: '2026-06-01T00:00:00.000Z', reminder_count: 0 };
    expect(prochaineRelance({}, REGLAGES_TIERS_DEFAUT, 2)).toBeNull();
    expect(prochaineRelance(envoye, REGLAGES_TIERS_DEFAUT, 0)).toBeNull();
    expect(prochaineRelance(envoye, REGLAGES_TIERS_DEFAUT, 2)?.toISOString().slice(0, 10)).toBe('2026-06-08');
    expect(prochaineRelance({ ...envoye, reminder_count: 4 }, REGLAGES_TIERS_DEFAUT, 2)).toBeNull();
  });
});
