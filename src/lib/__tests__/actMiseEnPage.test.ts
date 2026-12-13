import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { saveAsMock, pdfSaveSpy } = vi.hoisted(() => ({ saveAsMock: vi.fn(), pdfSaveSpy: vi.fn() }));
vi.mock('file-saver', () => ({ saveAs: saveAsMock }));
// jsPDF écrit sur disque à `.save()` en Node : on l'intercepte (même procédé que actNegociationExport.test.ts).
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

import {
  MISE_EN_PAGE_DEFAUT, colonnesRetenues, lireMiseEnPage, memoriserMiseEnPage, resoudreMiseEnPage,
} from '../actMiseEnPage';
import { generateRAO } from '../actAnalysisExport';
import { genererPVOuverture, genererSynthesePDF, type ConsultationNegociationExport } from '../actNegociationExport';

const lots = [
  { id: 'l1', lot_number: '01', lot_title: 'Gros oeuvre' },
  { id: 'l2', lot_number: '02', lot_title: 'Charpente' },
  { id: 'l3', lot_number: '03', lot_title: 'Couverture' },
] as any[];

const consultation: any = {
  entreprises: [
    { id: 'a', nom: 'Bati SA', lots_ids: ['l1'], dce_transmis_le: '2026-03-02' },
    { id: 'b', nom: 'Alpha Construction', lots_ids: ['l2'], dce_transmis_le: '2026-03-02' },
    { id: 'c', nom: 'Cime', lots_ids: ['l3'], dce_transmis_le: '2026-03-02' },
  ],
  offres: [
    { lot_id: 'l1', entreprise_id: 'a', montant_base: 142608.2, note_technique: 60, conforme: true },
    { lot_id: 'l2', entreprise_id: 'b', montant_base: 216985.58, note_technique: 60, conforme: true },
    { lot_id: 'l3', entreprise_id: 'c', montant_base: 45030.01, note_technique: 60, conforme: true },
  ],
  attributions: [{ lot_id: 'l3', entreprise_id: 'c', montant: 45030.01 }],
  criteres: [{ id: 'prix', nom: 'Prix', poids: 60 }, { id: 'tech', nom: 'Technique', poids: 30 }, { id: 'secu', nom: 'Sécurité', poids: 10 }],
  negociations: [],
};

const dernierPdf = () => pdfSaveSpy.mock.calls[pdfSaveSpy.mock.calls.length - 1][0];
const largeur = (pdf: any) => pdf.internal.pageSize.getWidth();
const pages = (pdf: any) => pdf.internal.getNumberOfPages();
/** Le contenu brut de toutes les pages : un montant écrit d'un seul tenant s'y retrouve tel quel. */
const contenu = (pdf: any) => pdf.internal.pages.flat().filter((p: unknown) => typeof p === 'string').join('\n');

beforeEach(() => { pdfSaveSpy.mockClear(); saveAsMock.mockClear(); });

describe('mise en page par défaut', () => {
  it("garde celle d'avant : RAO et PV paysage une page par partie, synthèse d'un seul tenant", () => {
    expect(resoudreMiseEnPage('rao')).toEqual({ orientation: 'paysage', sautsDePage: true, colonnesMasquees: [], classementConsultes: 'nom', afficherEstimation: false });
    expect(resoudreMiseEnPage('pv')).toEqual({ orientation: 'paysage', sautsDePage: true, colonnesMasquees: [], classementConsultes: 'nom', afficherEstimation: false });
    expect(resoudreMiseEnPage('synthese')).toEqual({ orientation: 'paysage', sautsDePage: false, colonnesMasquees: [], classementConsultes: 'nom', afficherEstimation: false });
  });

  it('un choix partiel complète avec la valeur par défaut du document', () => {
    expect(resoudreMiseEnPage('rao', { orientation: 'portrait' })).toEqual({ orientation: 'portrait', sautsDePage: true, colonnesMasquees: [], classementConsultes: 'nom', afficherEstimation: false });
    expect(resoudreMiseEnPage('synthese', { sautsDePage: true })).toEqual({ orientation: 'paysage', sautsDePage: true, colonnesMasquees: [], classementConsultes: 'nom', afficherEstimation: false });
  });
});

describe('dernier choix retenu', () => {
  const stockage = new Map<string, string>();
  beforeEach(() => {
    stockage.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => stockage.get(k) ?? null,
      setItem: (k: string, v: string) => { stockage.set(k, v); },
    });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('se relit par document', () => {
    memoriserMiseEnPage('rao', { orientation: 'portrait', sautsDePage: false, colonnesMasquees: ['dce'], classementConsultes: 'lot', afficherEstimation: true });
    expect(lireMiseEnPage('rao')).toEqual({ orientation: 'portrait', sautsDePage: false, colonnesMasquees: ['dce'], classementConsultes: 'lot', afficherEstimation: true });
    expect(lireMiseEnPage('pv')).toEqual(MISE_EN_PAGE_DEFAUT.pv);
  });

  it('une valeur illisible ou inconnue retombe sur la mise en page par défaut', () => {
    stockage.set('act:mise-en-page:rao', '{pas du json');
    expect(lireMiseEnPage('rao')).toEqual(MISE_EN_PAGE_DEFAUT.rao);
    stockage.set('act:mise-en-page:pv', JSON.stringify({ orientation: 'diagonale', sautsDePage: 'oui' }));
    expect(lireMiseEnPage('pv')).toEqual(MISE_EN_PAGE_DEFAUT.pv);
  });

  it('sans stockage, rien ne casse', () => {
    vi.unstubAllGlobals();
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('bloqué'); }, setItem: () => { throw new Error('bloqué'); } });
    expect(lireMiseEnPage('rao')).toEqual(MISE_EN_PAGE_DEFAUT.rao);
    expect(() => memoriserMiseEnPage('rao', MISE_EN_PAGE_DEFAUT.rao)).not.toThrow();
  });
});

describe('RAO : orientation et sauts de page', () => {
  it('vertical : page de 210 mm, horizontal : 297 mm', async () => {
    await generateRAO(lots, consultation, 'Projet', {}, undefined, { orientation: 'portrait' });
    expect(largeur(dernierPdf())).toBeCloseTo(210, 0);
    await generateRAO(lots, consultation, 'Projet', {}, undefined, { orientation: 'paysage' });
    expect(largeur(dernierPdf())).toBeCloseTo(297, 0);
  });

  it("sans saut de page, les parties s'enchaînent : moins de pages qu'avec", async () => {
    await generateRAO(lots, consultation, 'Projet', {}, undefined, { sautsDePage: true });
    const avec = pages(dernierPdf());
    await generateRAO(lots, consultation, 'Projet', {}, undefined, { sautsDePage: false });
    const sans = pages(dernierPdf());
    // entreprises consultées + réponses + grille de notation + 3 lots + synthèse des offres pressenties
    expect(avec).toBe(7);
    expect(sans).toBeLessThan(avec);
  });

  it('sans choix : paysage, une page par partie (comme avant)', async () => {
    await generateRAO(lots, consultation, 'Projet', {});
    expect(largeur(dernierPdf())).toBeCloseTo(297, 0);
    expect(pages(dernierPdf())).toBe(7);
  });

  it("un montant s'écrit d'un seul tenant (espace insécable), dans les deux orientations", async () => {
    for (const orientation of ['portrait', 'paysage'] as const) {
      await generateRAO(lots, consultation, 'Projet', {}, undefined, { orientation, sautsDePage: false });
      const t = contenu(dernierPdf());
      expect(t).toMatch(/142\u00A0608,20\u00A0./);
      expect(t).toMatch(/216\u00A0985,58\u00A0./);
    }
  });
});

describe("PV d'ouverture : orientation et sauts de page", () => {
  const neg: ConsultationNegociationExport = consultation;

  it('une page par lot avec saut de page, un seul document continu sans', async () => {
    await genererPVOuverture(lots, neg, 'Projet', {}, undefined, { sautsDePage: true });
    expect(pages(dernierPdf())).toBe(3);
    await genererPVOuverture(lots, neg, 'Projet', {}, undefined, { sautsDePage: false, orientation: 'portrait' });
    expect(pages(dernierPdf())).toBe(1);
    expect(largeur(dernierPdf())).toBeCloseTo(210, 0);
  });

  it('sans choix : paysage, une page par lot (comme avant)', async () => {
    await genererPVOuverture(lots, neg, 'Projet', {});
    expect(largeur(dernierPdf())).toBeCloseTo(297, 0);
    expect(pages(dernierPdf())).toBe(3);
  });

  it("un montant s'écrit d'un seul tenant", async () => {
    await genererPVOuverture(lots, neg, 'Projet', {}, undefined, { orientation: 'portrait', sautsDePage: false });
    expect(contenu(dernierPdf())).toMatch(/142\u00A0608,20\u00A0./);
  });
});

describe('synthèse économique : orientation et saut de page', () => {
  const neg: ConsultationNegociationExport = consultation;

  it('vertical et horizontal tiennent sur une page ; le saut de page isole les contrôles de tolérance', async () => {
    await genererSynthesePDF(lots, neg, 'Projet', {}, 'courant', { orientation: 'portrait' });
    expect(largeur(dernierPdf())).toBeCloseTo(210, 0);
    expect(pages(dernierPdf())).toBe(1);
    await genererSynthesePDF(lots, neg, 'Projet', {}, 'courant', { orientation: 'paysage', sautsDePage: true });
    expect(pages(dernierPdf())).toBe(2);
  });

  it('sans choix : paysage, tout sur la même page (comme avant)', async () => {
    await genererSynthesePDF(lots, neg, 'Projet', {}, 'courant');
    expect(largeur(dernierPdf())).toBeCloseTo(297, 0);
    expect(pages(dernierPdf())).toBe(1);
  });

  it("un montant s'écrit d'un seul tenant", async () => {
    await genererSynthesePDF(lots, neg, 'Projet', {}, 'courant', { orientation: 'portrait' });
    expect(contenu(dernierPdf())).toMatch(/142\u00A0608,20\u00A0./);
  });
});

describe('colonnes masquées', () => {
  const neg: ConsultationNegociationExport = consultation;

  it('colonnesRetenues retire les cellules et recale les styles', () => {
    const c = colonnesRetenues([null, 'a', null, 'b'], ['a']);
    expect(c.filtrer(['w', 'x', 'y', 'z'])).toEqual(['w', 'y', 'z']);
    expect(c.styles({ 0: 'S0', 1: 'S1', 3: 'S3' })).toEqual({ 0: 'S0', 2: 'S3' });
  });

  it('un identifiant inconnu ne masque rien et une colonne obligatoire ne se masque pas', () => {
    expect(resoudreMiseEnPage('synthese', { colonnesMasquees: ['n_importe_quoi', 'objectif'] }).colonnesMasquees).toEqual(['objectif']);
    expect(colonnesRetenues([null, 'a'], ['null']).filtrer(['lot', 'a'])).toEqual(['lot', 'a']);
  });

  it("la synthèse n'imprime plus les estimations masquées", async () => {
    await genererSynthesePDF(lots, neg, 'Projet', {}, 'courant');
    expect(contenu(dernierPdf())).toContain('Est. APD');
    await genererSynthesePDF(lots, neg, 'Projet', {}, 'courant', { colonnesMasquees: ['est_apd', 'est_pro_base', 'est_pro_options', 'evolution'] });
    const t = contenu(dernierPdf());
    expect(t).not.toContain('Est. APD');
    expect(t).not.toContain('Est. PRO');
    expect(t).toMatch(/142 608,20 ./);
  });

  it("le PV n'imprime plus les remarques masquées", async () => {
    await genererPVOuverture(lots, neg, 'Projet', {});
    expect(contenu(dernierPdf())).toContain('Remarques');
    await genererPVOuverture(lots, neg, 'Projet', {}, undefined, { colonnesMasquees: ['remarques', 'variantes'] });
    expect(contenu(dernierPdf())).not.toContain('Remarques');
  });

  it("le RAO n'imprime plus les colonnes masquées", async () => {
    await generateRAO(lots, consultation, 'Projet', {});
    expect(contenu(dernierPdf())).toContain('NOTE');
    await generateRAO(lots, consultation, 'Projet', {}, undefined, { colonnesMasquees: ['classement', 'notes', 'dce'] });
    const t = contenu(dernierPdf());
    expect(t).not.toContain('NOTE');
    expect(t).not.toContain('DCE transmis le');
    expect(t).toMatch(/142 608,20 ./);
  });
});

describe('RAO : classement des consultées et estimation', () => {
  const avecEstimations = { ...consultation, synthese: { l1: { estimation_pro_base: 100000 } } };

  it('par nom (défaut) ou par lot : la phrase de synthèse dit le classement', async () => {
    await generateRAO(lots, consultation, 'Projet', {});
    expect(contenu(dernierPdf())).not.toContain('classées par lot');
    await generateRAO(lots, consultation, 'Projet', {}, undefined, { classementConsultes: 'lot' });
    expect(contenu(dernierPdf())).toContain('classées par lot');
  });

  it("l'estimation ne s'imprime que si le réglage l'affiche", async () => {
    await generateRAO(lots, avecEstimations, 'Projet', {});
    expect(contenu(dernierPdf())).not.toContain('Estimation');
    await generateRAO(lots, avecEstimations, 'Projet', {}, undefined, { afficherEstimation: true });
    const t = contenu(dernierPdf());
    expect(t).toContain('Estimation du lot');
    expect(t).toMatch(/100\u00A0000,00\u00A0./);
    expect(t).toContain('+42,6 %');
  });
});

describe('RAO global : chapitres numérotés, sauts obligatoires, lots sans réponse', () => {
  const lotsSansOffre = [...lots, { id: 'l4', lot_number: '04', lot_title: 'Menuiseries' }];
  const avecLotSansOffre = {
    ...consultation,
    entreprises: [...consultation.entreprises, { id: 'd', nom: 'Delta', lots_ids: ['l4'], dce_transmis_le: '2026-03-02' }],
  };

  it('numérote les chapitres, dans l\'ordre', async () => {
    await generateRAO(lots, consultation, 'Projet', {});
    const t = contenu(dernierPdf());
    const rang = (x: string) => t.indexOf(x);
    expect(rang('1. Entreprises consultées')).toBeGreaterThan(-1);
    expect(rang('2. Réponses des entreprises')).toBeGreaterThan(rang('1. Entreprises consultées'));
    expect(rang('3. Grille de notation')).toBeGreaterThan(rang('2. Réponses des entreprises'));
    expect(rang('4. Analyse des offres par lot')).toBeGreaterThan(rang('3. Grille de notation'));
    expect(rang('5. Synthèse des offres pressenties')).toBeGreaterThan(rang('4. Analyse des offres par lot'));
    expect(t).not.toContain('Synthèse des entreprises retenues');
  });

  it("les réponses et la synthèse des offres pressenties ouvrent toujours une page neuve, même sans saut de page", async () => {
    await generateRAO(lots, consultation, 'Projet', {}, undefined, { sautsDePage: false });
    // chapitre 1, chapitre 2 (forcé), lots (à la suite), chapitre 4 (forcé) : au moins trois pages
    expect(pages(dernierPdf())).toBeGreaterThanOrEqual(3);
    const pdf = dernierPdf();
    const pagesTexte: string[] = pdf.internal.pages.filter((p: unknown) => Array.isArray(p) || typeof p === 'string').map((p: any) => (Array.isArray(p) ? p.join('\n') : p));
    const pageDe = (x: string) => pagesTexte.findIndex(p => p.includes(x));
    expect(pageDe('2. Réponses des entreprises')).toBeGreaterThan(pageDe('1. Entreprises consultées'));
    expect(pageDe('5. Synthèse des offres pressenties')).toBeGreaterThan(pageDe('4. Analyse des offres par lot'));
  });

  it('signale les lots sans aucune réponse', async () => {
    await generateRAO(lotsSansOffre, avecLotSansOffre, 'Projet', {});
    const t = contenu(dernierPdf());
    expect(t).toContain('Lot sans aucune réponse');
    expect(t).toContain('Lot 04 : Menuiseries');
    expect(t).toContain('Aucune réponse');
  });

  it("dit qu'aucun lot n'est sans réponse quand tous en ont", async () => {
    await generateRAO(lots, consultation, 'Projet', {});
    expect(contenu(dernierPdf())).toContain('Chaque lot a reçu au moins une réponse.');
  });

  it('la phrase des entreprises consultées est mise en lignes, jamais sur une seule ligne trop longue', async () => {
    await generateRAO(lots, consultation, 'Projet', {}, undefined, { orientation: 'portrait', classementConsultes: 'lot' });
    // chaque ligne de texte du paragraphe tient dans la largeur utile : la phrase se coupe en plusieurs `Tj`
    const t = contenu(dernierPdf());
    expect(t).toContain('classées par lot');
    expect(t).not.toMatch(/classées par lot \(une entreprise consultée sur plusieurs lots figure sous chacun\)\./);
  });

  it('renomme la synthèse et ses colonnes', async () => {
    await generateRAO(lots, consultation, 'Projet', {});
    const t = contenu(dernierPdf());
    expect(t).toContain('Entreprise pressentie');
    expect(t).toContain('Total pressenti HT');
  });
});

describe('RAO global : grille de notation', () => {
  it('rappelle les critères, leurs pondérations et les formules de note', async () => {
    await generateRAO(lots, consultation, 'Projet', {});
    const t = contenu(dernierPdf());
    expect(t).toContain('3. Grille de notation');
    // les phrases se coupent en lignes : on cherche des fragments courts
    expect(t).toContain('Note de prix');
    expect(t).toContain('Note globale');
    expect(t).toContain('Bar');
    expect(t).toContain('Coefficient');
    expect(t).toContain('60 %');
    expect(t).toContain('30 %');
    expect(t).toContain('100 %');
    // chaque critère entre dans la note globale : plus de critère « rappelé à titre d'information »
    expect(t).not.toContain('ne sont pas intégrés au calcul automatique');
  });

  it('sans critère enregistré, la grille reprend la pondération par défaut (prix 60, technique 40)', async () => {
    await generateRAO(lots, { ...consultation, criteres: [] }, 'Projet', {});
    const t = contenu(dernierPdf());
    expect(t).toContain('Valeur technique');
    expect(t).toContain('40 %');
  });

  it("le RAO d'un seul lot n'a pas de grille", async () => {
    await generateRAO(lots, consultation, 'Projet', {}, 'l1');
    expect(contenu(dernierPdf())).not.toContain('Grille de notation');
  });
});
