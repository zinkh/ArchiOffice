// Aides de lecture des offres reçues hors plateforme (src/lib/offresHorsPlateformeSynthese.ts).
import { describe, expect, it } from 'vitest';
import {
  FILTRE_OFFRES_VIDE, estPieceAdministrative, filtrerOffres, libelleActionOffres, pieceMarquableOffre, replierVersionsOffres, syntheseOffres,
} from '../offresHorsPlateformeSynthese';
import { marquerOffresRecues, offresRecues, type OffreFichierRecu } from '../offresRecues';

let n = 0;
const piece = (s: Partial<OffreFichierRecu> = {}): OffreFichierRecu => ({
  id: `o${++n}`, entreprise_id: 'e1', entreprise_nom: 'SELIA', lots_ids: ['l1'], document_id: 'doc', file_url: 'u', nom: 'devis.pdf',
  taille: 1000, recu_le: '2026-11-03T09:00:00Z', statut: 'recu', origine: 'hors_plateforme', ...s,
});

describe('estPieceAdministrative', () => {
  it('reconnaît les pièces administratives à leur nom', () => {
    for (const nom of ['Kbis 2026.pdf', 'attestation_assurance_decennale.pdf', 'URSSAF vigilance.pdf', 'RIB.pdf', 'Certificat Qualibat.pdf', 'Attestation fiscale.pdf']) {
      expect(estPieceAdministrative({ nom }), nom).toBe(true);
    }
  });
  it('ne prend jamais pour administratif un document d\'offre', () => {
    for (const nom of ['Devis lot 03.pdf', 'DPGF chiffré.xlsx', 'Offre attestation de prix.pdf', 'BPU renseigné.xlsx', 'Mémoire technique.pdf', 'scan001.pdf']) {
      expect(estPieceAdministrative({ nom }), nom).toBe(false);
    }
  });
  it('lit aussi le dossier d\'une archive', () => {
    expect(estPieceAdministrative({ nom: 'scan.pdf', chemin: 'Attestations/scan.pdf' })).toBe(true);
  });
  it('un mot dans un autre mot ne compte pas', () => {
    expect(estPieceAdministrative({ nom: 'Corrige.pdf' })).toBe(false);
  });
});

describe('marquage groupé', () => {
  it('seules les pièces administratives encore à faire sont marquables', () => {
    expect(pieceMarquableOffre(piece({ nom: 'Kbis.pdf' }))).toBe(true);
    expect(pieceMarquableOffre(piece({ nom: 'Kbis.pdf', statut: 'traite' }))).toBe(false);
    expect(pieceMarquableOffre(piece({ nom: 'devis.pdf' }))).toBe(false);
  });
});

describe('marquerOffresRecues', () => {
  it('change le statut de plusieurs pièces en une seule mise à jour, sans toucher aux autres', () => {
    const a = piece({ nom: 'Kbis.pdf' });
    const b = piece({ nom: 'RIB.pdf' });
    const c = piece({ nom: 'devis.pdf' });
    const suivante = marquerOffresRecues({ offres_recues_fichiers: [a, b, c] } as any, [a.id, b.id], 'traite');
    expect(offresRecues(suivante).map(o => o.statut)).toEqual(['traite', 'traite', 'recu']);
  });
  it('une liste vide ne change rien', () => {
    const a = piece();
    expect(offresRecues(marquerOffresRecues({ offres_recues_fichiers: [a] } as any, [], 'traite'))[0].statut).toBe('recu');
  });
});

describe('replierVersionsOffres', () => {
  it('replie les versions traitées sous la plus récente', () => {
    const v1 = piece({ nom: 'devis.pdf', statut: 'traite', recu_le: '2026-11-01T09:00:00Z' });
    const v2 = piece({ nom: 'devis v2.pdf', statut: 'traite', recu_le: '2026-11-02T09:00:00Z' });
    const v3 = piece({ nom: 'devis_v3.pdf', recu_le: '2026-11-03T09:00:00Z' });
    const { visibles, anterieures } = replierVersionsOffres([v1, v2, v3]);
    expect(visibles.map(o => o.id)).toEqual([v3.id]);
    expect(anterieures.get(v3.id)?.map(o => o.id)).toEqual([v2.id, v1.id]);
  });
  it('ne replie jamais une ancienne version encore à faire', () => {
    const v1 = piece({ nom: 'devis.pdf', recu_le: '2026-11-01T09:00:00Z' });
    const v2 = piece({ nom: 'devis v2.pdf', recu_le: '2026-11-02T09:00:00Z' });
    expect(replierVersionsOffres([v1, v2]).visibles).toHaveLength(2);
  });
  it('deux lots différents ou deux noms différents ne sont pas des versions', () => {
    const a = piece({ nom: 'devis.pdf', statut: 'traite', lots_ids: ['l1'] });
    const b = piece({ nom: 'devis.pdf', statut: 'traite', lots_ids: ['l2'] });
    const c = piece({ nom: 'assurance.pdf', statut: 'traite', lots_ids: ['l1'] });
    expect(replierVersionsOffres([a, b, c]).visibles).toHaveLength(3);
  });
});

describe('filtres', () => {
  const recu = piece({ lots_ids: ['l1'] });
  const traite = piece({ entreprise_id: 'e2', entreprise_nom: 'AUTRE', lots_ids: ['l2'], statut: 'traite' });
  const toutLots = piece({ lots_ids: [] });
  const sansFiche = piece({ entreprise_id: undefined, entreprise_nom: 'SANS FICHE' });
  const tout = [recu, traite, toutLots, sansFiche];

  it('sans filtre tout passe', () => {
    expect(filtrerOffres(tout, FILTRE_OFFRES_VIDE)).toHaveLength(4);
  });
  it('« à traiter » écarte le traité', () => {
    expect(filtrerOffres(tout, { ...FILTRE_OFFRES_VIDE, aTraiter: true }).map(o => o.id)).toEqual([recu.id, toutLots.id, sansFiche.id]);
  });
  it('un lot garde aussi les pièces « tous lots »', () => {
    expect(filtrerOffres(tout, { ...FILTRE_OFFRES_VIDE, lotId: 'l1' }).map(o => o.id)).toEqual([recu.id, toutLots.id, sansFiche.id]);
  });
  it('une entreprise se filtre par sa fiche, à défaut par son nom', () => {
    expect(filtrerOffres(tout, { ...FILTRE_OFFRES_VIDE, entrepriseId: 'e2' }).map(o => o.id)).toEqual([traite.id]);
    expect(filtrerOffres(tout, { ...FILTRE_OFFRES_VIDE, entrepriseId: 'SANS FICHE' }).map(o => o.id)).toEqual([sansFiche.id]);
  });
});

describe('syntheseOffres', () => {
  it('l\'offre à lire passe avant les pièces administratives', () => {
    const s = syntheseOffres([piece({ nom: 'Kbis.pdf' }), piece({ nom: 'devis.pdf' })]);
    expect(s).toMatchObject({ aTraiter: 2, administratives: 1, action: { type: 'offres', nombre: 1 } });
    expect(libelleActionOffres(s.action)).toBe('1 document à lire');
  });
  it('seules des pièces administratives : proposer de les marquer', () => {
    const s = syntheseOffres([piece({ nom: 'Kbis.pdf' }), piece({ nom: 'RIB.pdf' })]);
    expect(s.action).toEqual({ type: 'administratives', nombre: 2 });
    expect(libelleActionOffres(s.action)).toBe('Marquer 2 pièces administratives');
  });
  it('tout traité : rien à faire, versions repliées comptées', () => {
    const s = syntheseOffres([
      piece({ nom: 'devis.pdf', statut: 'traite', recu_le: '2026-11-01T09:00:00Z' }),
      piece({ nom: 'devis v2.pdf', statut: 'traite', recu_le: '2026-11-02T09:00:00Z' }),
    ]);
    expect(s).toMatchObject({ aTraiter: 0, versionsRepliees: 1, action: { type: 'rien' } });
  });
});
