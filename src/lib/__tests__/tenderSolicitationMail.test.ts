import { describe, expect, it, vi } from 'vitest';
import { completerMessage, estReglementConsultation, piecesDuDce, selectionParDefaut, tropPourUnMessage, type PieceDce } from '../tenderSolicitationMail';

// Module réseau (session Supabase) : seul le plafond d'un message sert ici.
vi.mock('../emailAttachments', () => ({ MAX_EMAIL_TOTAL_BYTES: 25 * 1024 * 1024 }));

const Mo = 1024 * 1024;
const piece = (id: string, name: string, size_bytes = Mo, category = 'DCE'): PieceDce => ({ id, name, size_bytes, category, file_url: `supabase://${id}` });
const MODELE = 'Bonjour,\n\nNous sollicitons votre structure.\n\nCordialement,';

describe('estReglementConsultation', () => {
  it.each(['01_RC phase candidature_Ind1.pdf', 'RC MOE.pdf', '26-038 - Moe - RC V2.pdf', 'Règlement de la consultation.pdf', 'REGLEMENT_CONSULTATION.pdf'])('reconnaît %s', n => {
    expect(estReglementConsultation(n)).toBe(true);
  });
  it.each(['CCTP MOE.pdf', 'RCP.pdf', 'Annexe recherche.pdf', 'Marché.pdf'])('écarte %s', n => {
    expect(estReglementConsultation(n)).toBe(false);
  });
});

describe('piecesDuDce', () => {
  it('garde la catégorie DCE et le RC, RC en tête, sans fichier temporaire de Word', () => {
    const docs = [piece('a', 'CCTP.pdf'), piece('b', '~$ogramme.docx'), piece('c', 'Notre offre.pdf', Mo, 'Offre'), piece('d', 'RC.pdf', Mo, 'Autre')];
    expect(piecesDuDce(docs).map(p => p.id)).toEqual(['d', 'a']);
  });
});

describe('selectionParDefaut', () => {
  it('coche tout le DCE quand il tient dans un message', () => {
    expect(selectionParDefaut([piece('rc', 'RC.pdf'), piece('c', 'CCTP.pdf')])).toEqual(['rc', 'c']);
  });
  it('ne coche que le RC au-delà de 25 Mo', () => {
    expect(selectionParDefaut([piece('rc', 'RC.pdf'), piece('p', 'Plans.pdf', 30 * Mo)])).toEqual(['rc']);
  });
  it('compte aussi le nombre de fichiers', () => {
    expect(tropPourUnMessage(Mo, 20)).toBe(false);
    expect(tropPourUnMessage(Mo, 21)).toBe(true);
  });
});

describe('completerMessage', () => {
  it('laisse le modèle intact sans pièce ni lien', () => {
    expect(completerMessage(MODELE, [], null)).toBe(MODELE);
  });
  it('annonce les pièces et le lien avant la formule de politesse', () => {
    const texte = completerMessage(MODELE, [piece('rc', 'RC.pdf'), piece('c', 'CCTP.pdf'), piece('p', 'Programme.pdf')], 'https://acheteur.example.fr/dce?id=1');
    expect(texte).toBe('Bonjour,\n\nNous sollicitons votre structure.\n\n'
      + 'Vous trouverez ci-joint le règlement de la consultation (RC) et 2 autres pièces du dossier de consultation (DCE).\n'
      + 'Le dossier de consultation complet est disponible à cette adresse : https://acheteur.example.fr/dce?id=1\n\nCordialement,');
  });
  it("parle du profil d'acheteur quand le lien ne mène qu'à l'accueil", () => {
    expect(completerMessage(MODELE, [], 'https://acheteur.example.fr/')).toContain("à retirer sur le profil d'acheteur");
  });
  it('ajoute à la fin quand le modèle du cabinet n\'a pas de formule reconnue', () => {
    expect(completerMessage('Bonjour,\nÀ bientôt', [piece('rc', 'RC.pdf')])).toMatch(/À bientôt\n\nVous trouverez ci-joint le règlement de la consultation \(RC\)\.$/);
  });
  it('refuse un lien qui n\'est pas une adresse web', () => {
    expect(completerMessage(MODELE, [], 'javascript:alert(1)')).toBe(MODELE);
  });
});
