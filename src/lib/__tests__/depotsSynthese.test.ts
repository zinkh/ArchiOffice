// Lecture synthétique des remises reçues (src/lib/depotsSynthese.ts) : repli des versions, filtres, synthèse
// par entreprise et marquage groupé. Le repli ne doit jamais cacher une pièce encore à traiter.
import { describe, expect, it } from 'vitest';
import {
  FILTRE_VIDE, cleVersion, estAdministrative, filtrerDepots, filtreActif, libelleAction, nomComparable, pieceMarquable,
  replierVersions, syntheseEntreprise, type RemiseLue,
} from '../depotsSynthese';

let n = 0;
const remise = (s: Partial<RemiseLue> = {}): RemiseLue => ({
  id: `d${++n}`, entreprise_id: 'e1', lot_id: 'l1', kind: 'fichier', version: 1, status: 'recu', hors_delai: false,
  received_at: '2026-11-03T09:00:00Z', scelle: false, file_name: 'kbis.pdf', ...s,
});

describe('nomComparable', () => {
  it('ignore casse, accents, extension et suffixe de version', () => {
    expect(nomComparable('Attestation Assurance v2.PDF')).toBe('attestation assurance');
    expect(nomComparable('Attestation_assurance (3).pdf')).toBe('attestation assurance');
    expect(nomComparable('Attestation d’assurance - copie.pdf')).toBe('attestation d assurance');
    expect(nomComparable(null)).toBe('');
  });
});

describe('cleVersion', () => {
  it('un bordereau renvoyé est une nouvelle version, un Kbis n\'est pas une assurance', () => {
    expect(cleVersion(remise({ kind: 'bordereau', file_name: 'a.xlsx' }))).toBe(cleVersion(remise({ kind: 'bordereau', file_name: 'b.xlsx' })));
    expect(cleVersion(remise({ file_name: 'kbis.pdf' }))).not.toBe(cleVersion(remise({ file_name: 'assurance.pdf' })));
  });
  it('un autre lot est un autre document', () => {
    expect(cleVersion(remise({ kind: 'bordereau', lot_id: 'l1' }))).not.toBe(cleVersion(remise({ kind: 'bordereau', lot_id: 'l2' })));
  });
});

describe('replierVersions', () => {
  it('garde la dernière version et replie les précédentes déjà traitées', () => {
    const v1 = remise({ kind: 'bordereau', version: 1, status: 'integre' });
    const v2 = remise({ kind: 'bordereau', version: 2, status: 'integre' });
    const v3 = remise({ kind: 'bordereau', version: 3, status: 'recu' });
    const { visibles, anterieures } = replierVersions([v1, v2, v3]);
    expect(visibles.map(d => d.id)).toEqual([v3.id]);
    expect(anterieures.get(v3.id)?.map(d => d.id)).toEqual([v2.id, v1.id]);
  });

  it('ne replie jamais une ancienne version encore à traiter', () => {
    const v1 = remise({ kind: 'bordereau', version: 1, status: 'recu' });
    const v2 = remise({ kind: 'bordereau', version: 2, status: 'recu' });
    const { visibles, anterieures } = replierVersions([v1, v2]);
    expect(visibles.map(d => d.id)).toEqual([v1.id, v2.id]);
    expect(anterieures.size).toBe(0);
  });

  it('ne replie pas non plus un pli scellé : il est à traiter, on ne le voit pas', () => {
    const v1 = remise({ kind: 'bordereau', version: 1, status: 'recu', scelle: true });
    const v2 = remise({ kind: 'bordereau', version: 2, status: 'recu' });
    expect(replierVersions([v1, v2]).visibles).toHaveLength(2);
  });

  it('départage deux versions de même numéro par la date de réception', () => {
    const ancienne = remise({ kind: 'acte', version: 1, status: 'integre', received_at: '2026-11-01T09:00:00Z' });
    const recente = remise({ kind: 'acte', version: 1, status: 'integre', received_at: '2026-11-02T09:00:00Z' });
    expect(replierVersions([ancienne, recente]).visibles.map(d => d.id)).toEqual([recente.id]);
  });

  it('une pièce libre de nom différent n\'est pas repliée sous une autre', () => {
    const kbis = remise({ status: 'integre', file_name: 'kbis.pdf' });
    const assurance = remise({ status: 'integre', file_name: 'assurance.pdf' });
    expect(replierVersions([kbis, assurance]).visibles).toHaveLength(2);
  });

  it('garde l\'ordre d\'origine des remises visibles', () => {
    const a = remise({ kind: 'saisie', lot_id: 'l2' });
    const b = remise({ kind: 'bordereau' });
    expect(replierVersions([a, b]).visibles.map(d => d.id)).toEqual([a.id, b.id]);
  });
});

describe('filtres', () => {
  const recu = remise({ entreprise_id: 'e1', lot_id: 'l1', hors_delai: true });
  const traite = remise({ entreprise_id: 'e2', lot_id: 'l2', status: 'integre' });
  const toutLots = remise({ entreprise_id: 'e1', lot_id: null });
  const tout = [recu, traite, toutLots];

  it('sans filtre, tout passe et le filtre est inactif', () => {
    expect(filtreActif(FILTRE_VIDE)).toBe(false);
    expect(filtrerDepots(tout, FILTRE_VIDE)).toHaveLength(3);
  });
  it('« à traiter » écarte le traité', () => {
    expect(filtrerDepots(tout, { ...FILTRE_VIDE, aTraiter: true }).map(d => d.id)).toEqual([recu.id, toutLots.id]);
  });
  it('« hors délai » ne garde que les remises tardives', () => {
    expect(filtrerDepots(tout, { ...FILTRE_VIDE, horsDelai: true }).map(d => d.id)).toEqual([recu.id]);
  });
  it('un lot garde aussi les remises « tous lots »', () => {
    expect(filtrerDepots(tout, { ...FILTRE_VIDE, lotId: 'l1' }).map(d => d.id)).toEqual([recu.id, toutLots.id]);
  });
  it('une entreprise, combinée à un autre filtre', () => {
    expect(filtrerDepots(tout, { ...FILTRE_VIDE, entrepriseId: 'e1', horsDelai: true }).map(d => d.id)).toEqual([recu.id]);
  });
});

describe('syntheseEntreprise', () => {
  it('une entreprise sans rien à traiter', () => {
    const s = syntheseEntreprise([remise({ status: 'integre' })]);
    expect(s).toMatchObject({ aTraiter: 0, administratives: 0, action: { type: 'rien' } });
    expect(libelleAction(s.action)).toBe('Rien à traiter');
  });

  it('la saisie passe avant le bordereau, l\'acte, puis les pièces administratives', () => {
    const admin = remise();
    const acte = remise({ kind: 'acte' });
    const bordereau = remise({ kind: 'bordereau' });
    const saisie = remise({ kind: 'saisie', file_name: null });
    expect(syntheseEntreprise([admin]).action).toEqual({ type: 'administratives', nombre: 1 });
    expect(syntheseEntreprise([admin, acte]).action).toEqual({ type: 'acte' });
    expect(syntheseEntreprise([admin, acte, bordereau]).action).toEqual({ type: 'bordereau' });
    expect(syntheseEntreprise([admin, acte, bordereau, saisie]).action).toEqual({ type: 'saisie' });
  });

  it('compte à part les pièces administratives, le hors délai et les versions repliées', () => {
    const s = syntheseEntreprise([
      remise(), remise({ file_name: 'assurance.pdf', hors_delai: true }),
      remise({ kind: 'bordereau', version: 1, status: 'integre' }), remise({ kind: 'bordereau', version: 2, status: 'recu' }),
    ]);
    expect(s).toMatchObject({ aTraiter: 3, administratives: 2, horsDelai: 1, versionsRepliees: 1 });
    expect(libelleAction({ type: 'administratives', nombre: 2 })).toBe('Marquer 2 pièces administratives');
    expect(libelleAction({ type: 'administratives', nombre: 1 })).toBe('Marquer 1 pièce administrative');
  });

  it('un pli scellé est compté à traiter mais n\'ouvre aucune action', () => {
    const s = syntheseEntreprise([remise({ kind: 'bordereau', scelle: true })]);
    expect(s).toMatchObject({ aTraiter: 1, administratives: 0, action: { type: 'scelle' } });
  });
});

describe('marquage groupé', () => {
  it('seules les pièces administratives à traiter et ouvrables sont marquables', () => {
    expect(pieceMarquable(remise())).toBe(true);
    expect(pieceMarquable(remise({ status: 'integre' }))).toBe(false);
    expect(pieceMarquable(remise({ scelle: true }))).toBe(false);
    expect(pieceMarquable(remise({ kind: 'bordereau' }))).toBe(false);
    expect(estAdministrative(remise({ kind: 'acte' }))).toBe(false);
  });
});
