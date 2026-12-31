import { describe, it, expect } from 'vitest';
import { dessinerAnnotations, dessinerTraces, preparerReperage } from '../metreReperage';
import { annotationSousLePoint, libelleAnnotation } from '../metreAnnotations';
import { exporterReperages } from '../metreReperagePdf';
import type { DonneesMetres } from '../metresApi';

const page = (id: string, nom: string, extra: object = {}) => ({
  id, nom, source_type: 'plan' as const, source_id: id, page_number: 1, largeur: 800, hauteur: 600,
  calage: null, metres_par_unite: 0.02, file_url: '/p.pdf', source_disponible: true, updated_at: 'x', ...extra,
});
const poste = (id: string, numero: number, parPage: Record<string, number>, extra: object = {}) => ({
  id, numero, repere: `M0${numero}`, nom: id, type: 'surface' as const, couleur: '#2563eb', hauteur: null, coefficient: 1,
  unite: 'm²', total: 0, parPage, pagesSansEchelle: [], negatif: false, updated_at: 'x', ...extra,
});
const forme = (id: string, poste_id: string, page_id: string, nature: 'ajout' | 'deduction' = 'ajout') => ({
  id, poste_id, page_id, nature, hauteur: null, libelle: null, valeur: 1, longueur: null, updated_at: 'x',
  points: [{ x: 10, y: 10 }, { x: 110, y: 10 }, { x: 110, y: 90 }],
});

const donnees: DonneesMetres = {
  disponible: true,
  pages: [page('g', 'RDC'), page('h', 'Étage', { metres_par_unite: null }), page('i', 'Perdu', { file_url: null }), page('v', 'Vide')],
  postes: [poste('Sols', 1, { g: 24, i: 3 }), poste('Cloisons', 2, { g: 10 }, { lot_id: 'L' })],
  formes: [forme('1', 'Sols', 'g', 'deduction'), forme('2', 'Sols', 'g'), forme('3', 'Cloisons', 'g'), forme('4', 'Sols', 'h'), forme('5', 'Sols', 'i')],
};
const lots = [{ id: 'L', lot_number: '07', lot_title: 'Cloisons' }];
const toutes = ['g', 'h', 'i', 'v'];

describe('repérages : préparation', () => {
  const r = preparerReperage(donnees, lots, toutes, false);

  it('ne fait de planche que pour les pages tracées dont le fichier est accessible', () => {
    expect(r.planches.map(p => p.page.id)).toEqual(['g', 'h']);
    expect(r.sansFichier).toEqual(['Perdu']);
    expect(r.nonCalees).toEqual(['Étage']);
  });

  it('dessine les déductions par-dessus, classe par lot et totalise les pages retenues', () => {
    expect(r.planches[0].traces.map(t => t.deduction)).toEqual([false, false, true]);
    expect(r.planches[0].legende.map(e => e.poste.id)).toEqual(['Cloisons', 'Sols']);
    expect(r.recapitulatif.map(e => [e.lot, e.quantite])).toEqual([['07 Cloisons', 10], ['', 27]]);
    expect(r.planches[1].legende[0].quantite).toBeNull();
  });

  it('respecte le choix des pages', () => {
    const une = preparerReperage(donnees, lots, ['g'], true);
    expect(une.recapitulatif.map(e => e.quantite)).toEqual([10, 24]);
    expect(une.planches[0].traces.every(t => t.style.nb)).toBe(true);
  });
});

/** Contexte de dessin qui note les couleurs employées et les textes écrits. */
function contexte() {
  const couleurs: string[] = [];
  const textes: string[] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (cible, cle: string) => cible[cle] ?? (cle === 'fillText' ? (t: string) => textes.push(t) : () => {}),
    set: (cible, cle: string, valeur) => {
      if (cle === 'fillStyle' || cle === 'strokeStyle') couleurs.push(String(valeur));
      cible[cle] = valeur;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, couleurs, textes };
}

describe('repérages : dessin', () => {
  it('écrit le repère, et n’emploie que des gris en noir et blanc', () => {
    for (const [nb, attendu] of [[false, true], [true, false]] as const) {
      const c = contexte();
      dessinerTraces(c.ctx, preparerReperage(donnees, lots, ['g'], nb).planches[0].traces, 2, 8);
      expect(c.textes.sort()).toEqual(['M01', 'M02']);
      expect(c.couleurs.includes('#2563eb')).toBe(attendu);
    }
  });
});

describe('repérages : PDF', () => {
  const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';

  it('produit une page par planche puis le récapitulatif, numérotées P1|3', async () => {
    let pdf = '';
    let nom = '';
    await exporterReperages(preparerReperage(donnees, lots, toutes, false), { agencyName: 'Atelier Fictif' } as never, {
      format: 'a3', projectName: 'Maison témoin', pastille: () => PIXEL,
      imagePlan: async () => ({ dataUrl: PIXEL, format: 'PNG' }),
      sortie: async (n, blob) => { nom = n; pdf = Buffer.from(await blob.arrayBuffer()).toString('latin1'); },
    });
    expect(nom).toBe('Reperages_Maison_temoin.pdf');
    for (const attendu of ['(P1|3)', '(P3|3)', 'du tirage', 'M02 Cloisons', '07 Cloisons']) expect(pdf).toContain(attendu);
  });
});

describe('annotations', () => {
  const points = [{ x: 0, y: 0 }, { x: 300, y: 400 }];
  const note = (id: string, type: 'fleche' | 'cote' | 'cadre', page_id = 'v') => ({ id, page_id, type, points, texte: 'Note', couleur: '#dc2626', updated_at: 'x' });
  const avecNotes = { ...donnees, annotations: [note('n1', 'cote')] };

  it('calcule la longueur d’une cote d’après le calage', () => {
    expect(libelleAnnotation(note('n', 'cote'), 0.02)).toBe('10\u00a0m Note');
    expect(libelleAnnotation(note('n', 'cote'), null)).toBe('Note');
    expect(libelleAnnotation(note('n', 'fleche'), 0.02)).toBe('Note');
  });

  it('se sélectionne sur le trait, un cadre seulement par son bord', () => {
    expect(annotationSousLePoint([note('f', 'fleche')], { x: 150, y: 200 }, 5)).toBe('f');
    expect(annotationSousLePoint([note('c', 'cadre')], { x: 150, y: 200 }, 5)).toBeNull();
    expect(annotationSousLePoint([note('c', 'cadre')], { x: 300, y: 200 }, 5)).toBe('c');
  });

  it('entre dans les repérages, même sur une page sans tracé, sauf si on l’écarte', () => {
    expect(preparerReperage(avecNotes, lots, toutes, false).planches.map(p => p.page.id)).toContain('v');
    expect(preparerReperage(avecNotes, lots, toutes, false, false).planches.map(p => p.page.id)).not.toContain('v');
  });

  it('se dessine avec son texte, en noir en noir et blanc', () => {
    const c = contexte();
    dessinerAnnotations(c.ctx, [note('n1', 'cote')], 0.02, true, 1, 8);
    expect(c.textes).toEqual(['10\u00a0m Note']);
    expect(c.couleurs).not.toContain('#dc2626');
  });
});
