import { describe, expect, it } from 'vitest';
import { POINTILLES, construireCCAP, construireRC, formuleDepuisMarche, moisZeroDe, objetDuMarche, type ContexteMarche, type DocModele } from '../actMarche';
import { variationPrixMarche } from '../marcheAct';

const ctx: ContexteMarche = {
  operation: { nom: 'Villa Martin', code: '26014', adresse: '1 rue des Lilas, Nancy' },
  params: { moa_nom: 'M. Martin', nature_travaux: 'la construction d\'une maison', retenue_garantie_pct: 5 },
  agence: { nom: 'AAZS', adresse: 'Nancy' },
};
const texte = (d: DocModele) => d.blocs.map(b => ('text' in b ? b.text : b.t === 'kv' ? b.rows.flat().join(' ') : '')).join('\n');

describe('documents du marché', () => {
  it('le CCAP reprend les 17 articles du modèle', () => {
    const titres = construireCCAP(ctx).blocs.filter(b => b.t === 'h').map(b => (b as { text: string }).text);
    expect(titres).toHaveLength(17);
    expect(titres[16]).toBe('17. Conditions diverses');
  });

  it('une valeur absente reste en pointillés, jamais inventée', () => {
    const t = texte(construireCCAP(ctx));
    expect(t).toContain(`pénalité forfaitaire de ${POINTILLES} € TTC`);
    expect(t).toContain('Retenue de garantie : elle correspond à 5 %');
  });

  it('le financement par prêt n\'apparaît que s\'il est activé', () => {
    expect(texte(construireCCAP(ctx))).toContain('Sans objet : le maître d\'ouvrage acquitte');
    const avec = texte(construireCCAP({ ...ctx, params: { ...ctx.params, financement_pret: true } }));
    expect(avec).toContain('12.1');
  });

  it('le CCAP renvoie à la norme NF P 03-001 et jamais au sigle CCAG', () => {
    const t = texte(construireCCAP(ctx));
    expect(t).not.toContain('CCAG');
    expect(t).toContain('article 9.5 de la norme NF P 03-001');
    expect(t).toContain('article 20.5 de la norme NF P 03-001');
  });

  it('le RC liste critères, pièces et lots de la consultation', () => {
    const rc = construireRC(ctx, {
      dce: [{ nom: 'CCTP', type_doc: 'CCTP' }], piecesAdmin: [{ id: 'k', nom: 'Extrait Kbis' }], piecesOffre: [{ id: 'a', nom: 'Acte d\'engagement' }],
      criteres: [{ nom: 'Prix', poids: 60 }, { nom: 'Technique', poids: 40 }], lots: [{ numero: '01', titre: 'Gros œuvre' }],
    });
    const t = texte(rc);
    expect(t).toContain('Prix : 60 %');
    expect(t).toContain('Extrait Kbis');
    expect(t).toContain('Lot 01 : Gros œuvre');
  });
});

describe("objet du marché", () => {
  it('prend le texte saisi, sinon le déduit de la nature des travaux, sinon du nom', () => {
    expect(objetDuMarche({ objet: '  Construction d\'une école  ' }, 'Ecole')).toBe("Construction d'une école");
    expect(objetDuMarche({ nature_travaux: 'la réhabilitation d\'une mairie', lieu_construction: '2 rue A' }, 'Mairie')).toBe("Consultation des entreprises pour la réhabilitation d'une mairie, situés 2 rue A.");
    expect(objetDuMarche(undefined, 'Ecole')).toBe("Consultation des entreprises pour l'opération « Ecole ».");
  });
});

describe('forme du prix de la consultation', () => {
  const avec = (params: object): ContexteMarche => ({ ...ctx, params: { ...ctx.params, ...params } });

  it('prix ferme : ni actualisé ni révisé, sans formule', () => {
    const p = { forme_prix: 'ferme' as const };
    expect(texte(construireCCAP(avec(p)))).toContain('prix GLOBAL, FORFAITAIRE et FERME');
    expect(texte(construireRC(avec(p), { dce: [], piecesAdmin: [], piecesOffre: [], criteres: [], lots: [] }))).toContain('ni actualisés ni révisés');
    expect(formuleDepuisMarche(p)).toBeNull();
  });

  it('actualisable par défaut, mois zéro = mois de remise des offres', () => {
    const p = { rc_date_limite: '2027-02-12' };
    expect(moisZeroDe(p)).toBe('2027-02');
    expect(texte(construireCCAP(avec(p)))).toContain('mois zéro, février 2027');
    expect(formuleDepuisMarche(p)).toMatchObject({ type: 'actualisation', mois_zero: '2027-02', fixe: 0, indices: [{ code: 'BT01', poids: 1 }] });
  });

  it('révisable : partie fixe et index choisis', () => {
    const p = { forme_prix: 'revisable' as const, prix_index: 'bt16b', prix_mois_zero: '2026-11', prix_partie_fixe: 0.125 };
    const f = formuleDepuisMarche(p)!;
    expect(f).toMatchObject({ type: 'revision', mois_zero: '2026-11', fixe: 0.125, indices: [{ code: 'BT16B', poids: 0.875 }] });
    expect(texte(construireCCAP(avec(p)))).toContain('Cn = 0,125 + 0,875 × I(n) / I(0)');
    expect(variationPrixMarche(p)).toMatchObject({ revision_active: true });
    expect(variationPrixMarche({ forme_prix: 'ferme' })).toEqual({ revision_active: false, revision_formule: null });
  });
});

describe('index par lot', () => {
  const p = { forme_prix: 'revisable' as const, prix_index: 'BT01', prix_mois_zero: '2026-11',
    prix_index_lots: [{ lot_id: 'L2', lot_numero: '02', lot_titre: 'Maçonnerie', index: 'bt03' }, { lot_id: 'L5', lot_numero: '05', index: 'BT01' }] };

  it('le marché d’un lot prend son index, les autres l’index de référence', () => {
    expect(formuleDepuisMarche(p, 'L2')!.indices[0].code).toBe('BT03');
    expect(formuleDepuisMarche(p, 'L3')!.indices[0].code).toBe('BT01');
    expect(variationPrixMarche(p, 'L2').revision_formule!.indices[0].code).toBe('BT03');
  });

  it('le CCAP liste les lots à index propre, sans répéter l’index général', () => {
    const t = texte(construireCCAP({ ...ctx, params: { ...ctx.params, ...p } }));
    expect(t).toContain('Index retenu : BT01 pour tous les lots, sauf le lot 02 (Maçonnerie) : BT03.');
    expect(t).toContain("l'index retenu pour le lot");
    expect(t).not.toContain('lot 05');
  });
});
