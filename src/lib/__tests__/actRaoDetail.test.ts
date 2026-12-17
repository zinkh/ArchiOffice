import { beforeEach, describe, expect, it, vi } from 'vitest';

const { saveAsMock, pdfSaveSpy } = vi.hoisted(() => ({ saveAsMock: vi.fn(), pdfSaveSpy: vi.fn() }));
vi.mock('file-saver', () => ({ saveAs: saveAsMock }));
vi.mock('jspdf', async importOriginal => {
  const actual = await importOriginal<typeof import('jspdf')>();
  class TestJsPDF extends (actual as any).default {
    constructor(...args: any[]) {
      super(...args);
      (this as any).save = (...a: any[]) => { pdfSaveSpy(this, ...a); return this; };
    }
  }
  return { ...actual, default: TestJsPDF };
});

import { construireRaoDetaille, pressentiDuLot, type BlocRao, type EntreeRaoDetail } from '../actRaoDetail';
import { generateRAODetaille } from '../actAnalysisExport';
import { blocsDeTexte } from '../actAnalyseDetail';

const lots = [
  { id: 'l1', lot_number: '01', lot_title: 'VRD' },
  { id: 'l2', lot_number: '02', lot_title: 'Gros-œuvre' },
  { id: 'l3', lot_number: '03', lot_title: 'Couverture' },
];

const criteres = [
  { id: 'prix', nom: 'Prix des prestations', poids: 60 },
  { id: 'methode', nom: 'Méthodologie', poids: 20, points_max: 5 },
  { id: 'moyens', nom: 'Moyens', poids: 10, points_max: 5 },
  { id: 'produits', nom: 'Produits', poids: 10, points_max: 5 },
];

const entree = (plus: Partial<EntreeRaoDetail> = {}): EntreeRaoDetail => ({
  projectName: 'Ecole',
  lots,
  entreprises: [
    { id: 'a', nom: 'DIMEY TP', lots_ids: ['l1'], dce_transmis_le: '2026-03-02' },
    { id: 'b', nom: 'GCT', lots_ids: ['l1'], dce_transmis_le: '2026-03-02' },
    { id: 'c', nom: 'FARON', lots_ids: ['l2'], dce_transmis_le: '2026-03-02' },
    { id: 'd', nom: 'Silencieux', lots_ids: ['l3'], dce_transmis_le: '2026-03-02' },
  ],
  offres: [
    { lot_id: 'l1', entreprise_id: 'a', montant_base: 43489.45, conforme: true, notes_criteres: { methode: 4, moyens: 5, produits: 4 },
      analyse_financiere: 'Aucune quantité modifiée.\nLe poste 1.5.1 est très élevé.', pistes_economie: '- Portail manuel\n- Revoir la clôture' },
    { lot_id: 'l1', entreprise_id: 'b', montant_base: 47181.38, conforme: true, notes_criteres: { methode: 4, moyens: 5, produits: 4 } },
    { lot_id: 'l2', entreprise_id: 'c', montant_base: 51802, conforme: false, motif_nc: 'Planning non signé' },
  ],
  offresOuverture: [{ lot_id: 'l1', entreprise_id: 'a', montant_base: 43489.45 }],
  criteres,
  attributions: [],
  afficherEstimation: false,
  sautsDePage: true,
  ...plus,
});

const textes = (blocs: BlocRao[]) => blocs.flatMap(b => (
  b.t === 'tableau' ? [...b.entete, ...b.lignes.flat(), ...(b.pied ?? [])] : b.t === 'puces' ? b.items : 'texte' in b ? [b.texte] : []
));

describe('texte saisi', () => {
  it('découpe en paragraphes et en puces', () => {
    expect(blocsDeTexte('Un.\n\n- Deux\n• Trois')).toEqual([
      { puce: false, texte: 'Un.' }, { puce: true, texte: 'Deux' }, { puce: true, texte: 'Trois' },
    ]);
    expect(blocsDeTexte(undefined)).toEqual([]);
  });
});

describe('régularisations au rapport détaillé', () => {
  const demande = {
    id: 'r1', lot_id: 'l1', entreprise_id: 'a', type: 'regularisation' as const, signalement_code: 'incomplete',
    objet: 'Offre incomplète : DIMEY TP', motif: 'Postes 1.2 et 1.3 sans prix', statut: 'acceptee' as const,
    demandee_le: '2026-03-02T09:00:00.000Z', demande_par: 'K. Sektaoui', reponse_le: '2026-03-04T09:00:00.000Z',
    decide_le: '2026-03-05T09:00:00.000Z', decide_par: 'K. Sektaoui', decision_motif: 'Ajout seul, offre inchangée',
  };

  it('reprend l\'historique daté à la fiche de l\'offre concernée', () => {
    const t = textes(construireRaoDetaille(entree({ regularisations: [demande] })).blocs).join('\n');
    expect(t).toContain('Offre incomplète : DIMEY TP');
    expect(t).toContain('Régularisation demandée le 02/03/2026');
    expect(t).toContain('Réponse reçue le 04/03/2026');
    expect(t).toContain('Acceptée le 05/03/2026');
    expect(t).toContain('Ajout seul, offre inchangée');
  });

  it('ne reprend pas la demande d\'une autre entreprise ni d\'un autre lot', () => {
    const autre = { ...demande, entreprise_id: 'b', lot_id: 'l2', objet: 'Demande de GCT' };
    const ailleurs = { ...demande, id: 'r2', lot_id: 'l2', objet: 'Demande du lot 2' };
    const t = textes(construireRaoDetaille(entree({ regularisations: [autre, ailleurs] })).blocs).join('\n');
    expect(t).not.toContain('Demande de GCT');
    expect(t).not.toContain('Demande du lot 2');
  });

  it('sans demande, le rapport est celui d\'avant', () => {
    const sans = textes(construireRaoDetaille(entree()).blocs);
    expect(sans.some(s => s.includes('Régularisation demandée'))).toBe(false);
  });
});

describe('contenu du rapport détaillé', () => {
  const { blocs } = construireRaoDetaille(entree());

  it('suit le plan : présentation, consultées et réponses, analyse, synthèse des offres pressenties', () => {
    const chapitres = blocs.filter(b => b.t === 'chapitre').map(b => (b as { texte: string }).texte);
    expect(chapitres).toEqual([
      '1. Présentation de la consultation', '2. Entreprises consultées et réponses', '3. Analyse des offres', '4. Synthèse des offres pressenties',
    ]);
  });

  it('présente la grille : critères, pondérations, barème et coefficient (20 % sur 5 points : 4)', () => {
    const t = textes(blocs);
    expect(t).toContain('Méthodologie');
    expect(t).toContain('De 0 à 5');
    expect(t).toContain('4');
    expect(t).toContain('100 %');
  });

  it('une fiche par offre : commentaires, notes par critère, puces', () => {
    const t = textes(blocs);
    expect(t).toContain('Offre DIMEY TP');
    expect(t).toContain('Le poste 1.5.1 est très élevé.');
    expect(t).toContain('Portail manuel');
    // DIMEY : prix 60, méthodologie 16, moyens 10, produits 8 = 94
    expect(t).toContain('94');
  });

  it('classe après analyse et signale une offre non conforme', () => {
    const t = textes(blocs);
    expect(t).toContain('Classement après analyse');
    expect(t).toContain('Offre non conforme : Planning non signé.');
    expect(t).toContain('NC');
  });

  it("le montant à l'ouverture vient des offres ouvertes", () => {
    const t = textes(construireRaoDetaille(entree({
      offres: entree().offres.map(o => (o.entreprise_id === 'a' ? { ...o, montant_base: 40000 } : o)),
    })).blocs);
    expect(t.some(x => x.includes('43') && x.includes('489,45'))).toBe(true);
  });

  it("un lot sans offre le dit, et l'estimation n'apparaît que si le réglage l'affiche", () => {
    expect(textes(blocs)).toContain('Aucune offre reçue pour ce lot.');
    expect(textes(blocs).some(x => x.includes('Rappel estimation'))).toBe(false);
    const avec = construireRaoDetaille(entree({ afficherEstimation: true, synthese: { l1: { estimation_pro_base: 40000 } } })).blocs;
    expect(textes(avec).some(x => x.startsWith('Rappel estimation'))).toBe(true);
    expect(textes(avec)).toContain("Récapitulatif de l'estimation des travaux");
  });

  it("la décision de la commission garde un cadre à remplir tant qu'elle n'est pas saisie", () => {
    expect(blocs.some(b => b.t === 'saisie')).toBe(true);
    const saisie = construireRaoDetaille(entree({ analysesLots: { l1: { proposition_commission: 'Attribution à GCT.' } } })).blocs;
    expect(textes(saisie)).toContain('Attribution à GCT.');
  });

  it('la synthèse reste sur une page neuve, même sans saut de page', () => {
    const sans = construireRaoDetaille(entree({ sautsDePage: false })).blocs;
    expect(sans.filter(b => b.t === 'saut').every(b => (b as { force?: boolean }).force)).toBe(true);
    const synthese = sans.findIndex(b => b.t === 'chapitre' && b.texte.startsWith('4.'));
    expect(sans[synthese - 1]).toEqual({ t: 'saut', force: true });
    // avec les sauts : un par lot, plus ceux des chapitres
    expect(blocs.filter(b => b.t === 'saut').length).toBeGreaterThan(sans.filter(b => b.t === 'saut').length);
  });
});

describe('décisions motivées reprises au rapport', () => {
  it('cite la levée d\'un signalement et la décision sur une pièce hors délai, avec auteur, date et motif', () => {
    const { blocs } = construireRaoDetaille(entree({
      offres: [{
        lot_id: 'l1', entreprise_id: 'a', montant_base: 1000, conforme: true,
        irregularites: [{ code: 'non_titulaire', source: 'auto', motif: 'Pas titulaire du lot 1.', levee: { motif: 'Titulaire confirmé par le maître d\'ouvrage', par: 'K. Sektaoui', le: '2026-12-12T10:00:00Z' } }],
        pieces: [{ id: 'p', type: 'dpgf', depose_le: '2026-12-10', decision_tardive: { decision: 'acceptee', motif: 'Retard de deux minutes, panne du portail', par: 'K. Sektaoui', le: '2026-12-12T11:00:00Z' } }],
      }],
    }));
    const t = textes(blocs).join('\n');
    expect(t).toContain('Signalement levé (Irrégulière, non titulaire)');
    expect(t).toContain('Titulaire confirmé par le maître d\'ouvrage');
    expect(t).toContain('Pièce remise hors délai (DPGF) : acceptée par K. Sektaoui');
    expect(t).toContain('panne du portail');
  });
});

describe('entreprise pressentie', () => {
  const e = entree();

  it("la mieux classée, à défaut d'attribution", () => {
    expect(pressentiDuLot(lots[0], e)).toEqual({ entrepriseId: 'a', montant: 43489.45 });
  });

  it("l'attributaire l'emporte", () => {
    expect(pressentiDuLot(lots[0], { ...e, attributions: [{ lot_id: 'l1', entreprise_id: 'b', montant: 47000 }] }))
      .toEqual({ entrepriseId: 'b', montant: 47000 });
  });

  it('une relance ou un lot sans offre notable : aucune entreprise', () => {
    expect(pressentiDuLot(lots[0], { ...e, analysesLots: { l1: { proposition_moe: 'relance' } } })).toBeNull();
    expect(pressentiDuLot(lots[1], e)).toBeNull(); // offre non conforme
    expect(pressentiDuLot(lots[2], e)).toBeNull(); // aucune offre
  });
});

describe('génération PDF et Word', () => {
  const consultation: any = {
    entreprises: entree().entreprises, offres: entree().offres, criteres, attributions: [],
    analyses_lots: { l1: { proposition_moe: 'negociation', negociations: 'Confirmer les prix.' } },
  };
  beforeEach(() => { saveAsMock.mockClear(); pdfSaveSpy.mockClear(); });

  it('PDF : vertical par défaut, pagination et nom de fichier', async () => {
    await generateRAODetaille(lots as any, consultation, 'Ecole', {}, 'pdf');
    const [doc, nom] = pdfSaveSpy.mock.calls[0];
    expect(nom).toBe('RAO_Ecole_Detaille.pdf');
    expect(doc.internal.pageSize.getWidth()).toBeCloseTo(210, 0);
    expect(doc.internal.getNumberOfPages()).toBeGreaterThan(3);
  });

  it('PDF : horizontal à la demande, sans saut de page moins de pages', async () => {
    await generateRAODetaille(lots as any, consultation, 'Ecole', {}, 'pdf', { sautsDePage: true });
    const avec = pdfSaveSpy.mock.calls[0][0].internal.getNumberOfPages();
    await generateRAODetaille(lots as any, consultation, 'Ecole', {}, 'pdf', { sautsDePage: false, orientation: 'paysage' });
    const [doc] = pdfSaveSpy.mock.calls[1];
    expect(doc.internal.pageSize.getWidth()).toBeCloseTo(297, 0);
    expect(doc.internal.getNumberOfPages()).toBeLessThanOrEqual(avec + 1);
  });

  it('Word : un .docx est remis, nommé comme le PDF', async () => {
    await generateRAODetaille(lots as any, consultation, 'Ecole', {}, 'word');
    expect(pdfSaveSpy).not.toHaveBeenCalled();
    const [blob, nom] = saveAsMock.mock.calls[0];
    expect(nom).toBe('RAO_Ecole_Detaille.docx');
    expect(blob.size).toBeGreaterThan(5000);
  });
});

describe('bonus de visite de site (sous-critères)', () => {
  const grille = [
    { id: 'prix', nom: 'Prix des prestations', poids: 60 },
    { id: 'orga', nom: 'Organisation', poids: 40, points_max: 5, sous_criteres: [
      { id: 's21', nom: 'Compréhension du site', points_max: 3, bonus_visite: 1 },
      { id: 's22', nom: 'Moyens humains', points_max: 2 },
    ] },
  ];
  const construire = (presence?: 'presente' | 'absente') => construireRaoDetaille(entree({
    criteres: grille,
    entreprises: entree().entreprises.map(x => (x.id === 'a' ? { ...x, visite_creneau_id: 'c1', visite_presence: presence } : x)),
    offres: [{ lot_id: 'l1', entreprise_id: 'a', montant_base: 43489.45, conforme: true, notes_criteres: { orga: 4 },
      notes_sous_criteres: { 'orga:s21': 2, 'orga:s22': 1 } }],
  }));

  it('trace le bonus comme élément extérieur au mémoire pour une entreprise qui a visité', () => {
    expect(textes(construire('presente').blocs).join('\n')).toContain('Bonus visite de site : +1 point sur « Compréhension du site », élément extérieur au mémoire technique.');
  });

  it('ne dit rien du bonus pour une entreprise absente ou sans visite', () => {
    expect(textes(construire('absente').blocs).join('\n')).not.toContain('Bonus visite de site');
    expect(textes(construire().blocs).join('\n')).not.toContain('Bonus visite de site');
  });
});
