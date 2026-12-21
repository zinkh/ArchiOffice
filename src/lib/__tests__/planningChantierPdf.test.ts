import { describe, expect, it, vi } from 'vitest';
import { AFFICHAGE_PLANNING, periodesPlanning, sanitizePlanning } from '../planningChantier';
import { bandesAxePlanning, exportPlanningToPDF, indiceDiffusion, periodesDansPlage, periodesParPageValide, tacheDansPlage, tranchesPeriodes } from '../planningChantierPdf';
import type { AgencySettings } from '../proposalExport';
const capture = vi.hoisted(() => ({ textes: [] as string[], couleurs: [] as unknown[][], rectangles: [] as number[][], triangles: [] as number[][] }));
vi.mock('../pdfLetterhead', () => ({ drawAgencyHeader: () => 30, drawAgencyFooters: vi.fn(), loadLogoDataUrl: async () => null }));
vi.mock('jspdf', async original => {
  const { default: RealPdf } = await original<typeof import('jspdf')>();
  return { default: class {
    constructor(options: any) {
      const doc = new RealPdf(options);
      const text = doc.text.bind(doc);
      const rect = doc.rect.bind(doc);
      doc.rect = ((...args: any[]) => { capture.rectangles.push(args.slice(0, 4)); return (rect as any)(...args); }) as any;
      const triangle = doc.triangle.bind(doc);
      doc.triangle = ((...args: any[]) => { capture.triangles.push(args.slice(0, 6)); return (triangle as any)(...args); }) as any;
      const color = doc.setFillColor.bind(doc);
      doc.text = ((value: any, ...args: any[]) => { capture.textes.push(...(Array.isArray(value) ? value : [value])); return (text as any)(value, ...args); }) as any;
      doc.setFillColor = ((...args: any[]) => { capture.couleurs.push(args); return (color as any)(...args); }) as any;
      return doc;
    }
  } };
});
const planning = sanitizePlanning({ taches: [
  { id: 'g', libelle: 'Installation', debut: '2026-12-30', fin: '2027-01-02' },
  { id: 'a', lotId: 'lot', libelle: 'Fondations', debut: '2027-01-03', fin: '2027-01-09', avancement: 35, dependencies: ['g'] },
] });
const lots = [{ id: 'lot', lot_number: '01', lot_title: 'GO' }];
describe('périmètre PDF du chantier', () => {
  it('exporte les tâches repliées, masque seulement les générales, conserve origine et couleurs', async () => {
    capture.textes.length = 0; capture.couleurs.length = 0;
    const pdf = await exportPlanningToPDF(planning, lots, {} as AgencySettings, {
      project: { name: 'École' }, couleurs: new Map([['lot', '#dc2626']]),
      affichage: { ...AFFICHAGE_PLANNING, relatif: true, echelle: 'mois', generales: false, replies: ['lot'] },
    });
    expect(pdf.blob.size).toBeGreaterThan(1000);
    expect(capture.textes.join('\n')).toContain('Fondations');
    expect(capture.textes.join('\n')).not.toContain('Tâches générales du chantier');
    expect(capture.textes.join('\n')).toContain('Origine S1 / M1 : 2026-12-30');
    expect(capture.textes).toContain('M1');
    expect(capture.textes.join('\n')).toContain('prédécesseur hors périmètre');
    expect(capture.couleurs).toContainEqual([220, 38, 38]);
  });
  it('porte les numéros ISO et toutes les tâches dans le mode complet', async () => {
    capture.textes.length = 0;
    await exportPlanningToPDF(planning, lots, {} as AgencySettings, { project: { name: 'École' } });
    expect(capture.textes).toContain('2026-S53');
    expect(capture.textes).toContain('2027-S01');
    expect(capture.textes.join('\n')).toContain('Tâches générales du chantier');
    expect(capture.textes.join('\n')).toContain('Installation');
  });
  it('masque les pourcentages et le réalisé, et applique la largeur des libellés au PDF', async () => {
    capture.textes.length = 0; capture.couleurs.length = 0; capture.rectangles.length = 0;
    await exportPlanningToPDF(planning, lots, {} as AgencySettings, { project: { name: 'École' },
      affichage: { ...AFFICHAGE_PLANNING, relatif: true, echelle: 'mois', avancement: false, largeurLibelles: 560 } });
    expect(capture.textes.join(' ')).not.toMatch(/35 %|Réalisé/);
    expect(capture.couleurs).not.toContainEqual([45, 45, 45]);
    expect(capture.rectangles.some(([x]) => x === 152)).toBe(true);
    expect(capture.textes.join(' ')).toContain('Fondations');
  });
  it('représente les fériés et congés configurés, et respecte leur masquage', async () => {
    const avecCalendrier = { ...planning, calendrier: { joursFeries: 'france' as const, periodes: [{ id: 'h', libelle: 'Fermeture de fin d’année', debut: '2026-12-31', fin: '2027-01-03', type: 'conge' as const }] } };
    capture.textes.length = 0; capture.couleurs.length = 0;
    await exportPlanningToPDF(avecCalendrier, lots, {} as AgencySettings, { project: { name: 'École' } });
    expect(capture.textes.join(' ')).toContain('Jour de l’an');
    expect(capture.textes.join(' ')).toContain('Fermeture de fin d’année');
    expect(capture.couleurs).toContainEqual([225, 236, 250]);
    capture.textes.length = 0; capture.couleurs.length = 0;
    await exportPlanningToPDF(avecCalendrier, lots, {} as AgencySettings, { project: { name: 'École' }, affichage: { ...AFFICHAGE_PLANNING, joursFeries: false, conges: false } });
    expect(capture.textes.join(' ')).not.toContain('Fermeture de fin d’année');
    expect(capture.textes.join(' ')).not.toContain('Jour de l’an');
    expect(capture.couleurs).not.toContainEqual([225, 236, 250]);
  });

  it('pose un bandeau mois ou année, le repère Aujourd’hui et une légende qui suit le contenu', async () => {
    // Date figée loin de tout jour férié : le 21 décembre, Noël tombait dans la plage et la légende « Jour férié » apparaissait.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-11T10:00:00Z'));
    try {
      const aujourdhui = new Date().toISOString().slice(0, 10);
      const enCours = sanitizePlanning({ taches: [{ id: 'a', lotId: 'lot', libelle: 'Fondations', debut: aujourdhui, fin: aujourdhui }] });
      capture.textes.length = 0;
      await exportPlanningToPDF(enCours, lots, {} as AgencySettings, { project: { name: 'École' } });
      expect(capture.textes.join(' ')).toMatch(/janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre/);
      expect(capture.textes).toContain('Aujourd’hui');
      expect(capture.textes).toContain('Prévu');
      expect(capture.textes).toContain('Jalon');
      expect(capture.textes).not.toContain('Jour férié');
      capture.textes.length = 0;
      await exportPlanningToPDF(enCours, lots, {} as AgencySettings, { project: { name: 'École' }, affichage: { ...AFFICHAGE_PLANNING, relatif: true } });
      expect(capture.textes.join(' ')).not.toMatch(/janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre/);
    } finally {
      vi.useRealTimers();
    }
  });

  it('prépare une page A3 et limite le document à la plage choisie', async () => {
    capture.textes.length = 0;
    await exportPlanningToPDF(planning, lots, {} as AgencySettings, { project: { name: 'École' }, format: 'a3', plage: { debut: '2027-01-04' } });
    const texte = capture.textes.join('\n');
    expect(texte).toContain('Période imprimée : du 04/01/2027 jusqu’à la fin');
    expect(texte).toContain('Fondations');
    // La tâche générale n'est plus imprimée ; elle reste citée comme prédécesseur hors périmètre.
    expect(texte).not.toContain('Tâches générales du chantier');
    expect(texte).toContain('Installation -> Fondations (prédécesseur hors périmètre)');
    expect(texte).not.toContain('2026-S53');
    capture.textes.length = 0;
    await exportPlanningToPDF(planning, lots, {} as AgencySettings, { project: { name: 'École' }, plage: { debut: '2030-01-01' } });
    expect(capture.textes.join('\n')).toContain('Aucune tâche planifiée sur cette période.');
  });
});

describe('lot qui déborde sur la page suivante', () => {
  it('rappelle le lot en tête de page et ne laisse pas un titre de lot seul en bas', async () => {
    const taches = Array.from({ length: 60 }, (_, i) => ({ id: `t${i}`, lotId: 'lot', libelle: `Tâche ${i + 1}`, debut: '2027-01-04', fin: '2027-01-08' }));
    capture.textes.length = 0;
    await exportPlanningToPDF(sanitizePlanning({ taches }), lots, {} as AgencySettings, { project: { name: 'École' } });
    expect(capture.textes.filter(t => t === 'Lot 01  GO (suite)').length).toBeGreaterThanOrEqual(1);
    expect(capture.textes.filter(t => t === 'Lot 01  GO')).toHaveLength(1);
  });
});

describe('jalons de mission dans le PDF', () => {
  const exporter = (p: ReturnType<typeof sanitizePlanning>, options: Record<string, unknown> = {}) =>
    exportPlanningToPDF(p, lots, {} as AgencySettings, { project: { name: 'École' }, ...options } as any);
  const missions = [{ id: 'm-aor', title: 'AOR', due_date: '2027-02-01', completed: false }];
  const avecJalon = (debut: string) => sanitizePlanning({ taches: [
    { id: 'a', lotId: 'lot', libelle: 'Gros œuvre', debut: '2027-01-04', fin: '2027-01-15' },
    { id: 'r', lotId: 'lot', libelle: 'Réception', debut, fin: debut, jalon: true, jalonMission: 'm-aor' },
    { id: 'f', lotId: 'lot', libelle: 'Finitions', debut: '2027-02-08', fin: '2027-02-12' }, // l'axe couvre la date de la mission
  ] });

  it('dit la mission liée et la date de la mission quand elle diffère, avec une entrée de légende', async () => {
    capture.textes.length = 0;
    await exporter(avecJalon('2027-01-25'), { jalonsMission: missions });
    expect(capture.textes).toContain('Réception (mission AOR 01/02)');
    expect(capture.textes).toContain('Date du jalon de mission');
  });

  it('ne cite que le nom de la mission quand les dates coïncident, et rien sans les jalons de mission', async () => {
    capture.textes.length = 0;
    await exporter(avecJalon('2027-02-01'), { jalonsMission: missions });
    expect(capture.textes).toContain('Réception (mission AOR)');
    expect(capture.textes).not.toContain('Date du jalon de mission');
    capture.textes.length = 0;
    await exporter(avecJalon('2027-01-25'));
    expect(capture.textes).toContain('Réception');
    expect(capture.textes.join('\n')).not.toContain('mission');
  });
});

describe('nombre de périodes par page', () => {
  const exporter = (p: ReturnType<typeof sanitizePlanning>, options: Record<string, unknown> = {}) =>
    exportPlanningToPDF(p, lots, {} as AgencySettings, { project: { name: 'École' }, ...options } as any);
  // Janvier à juin 2027 : une vingtaine de semaines, trois tâches espacées.
  const longue = sanitizePlanning({ taches: [
    { id: 'a', lotId: 'lot', libelle: 'Gros œuvre', debut: '2027-01-04', fin: '2027-01-15' },
    { id: 'b', lotId: 'lot', libelle: 'Charpente', debut: '2027-03-01', fin: '2027-03-12', dependencies: ['a'] },
    { id: 'c', lotId: 'lot', libelle: 'Finitions', debut: '2027-06-07', fin: '2027-06-18', dependencies: ['b'] },
  ] });

  it('valide et découpe l’axe', () => {
    expect([periodesParPageValide(undefined), periodesParPageValide(3), periodesParPageValide(4), periodesParPageValide(12.5), periodesParPageValide(500)]).toEqual([0, 0, 4, 0, 120]);
    expect(tranchesPeriodes([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 4)).toEqual([[1, 2, 3, 4], [5, 6, 7, 8], [9, 10]]);
    expect(tranchesPeriodes([1, 2, 3], 0)).toEqual([[1, 2, 3]]);
    expect(tranchesPeriodes([1, 2, 3], 10)).toEqual([[1, 2, 3]]);
    expect(tranchesPeriodes([], 4)).toEqual([]);
  });

  it('imprime chaque tranche sur sa page, colonne des libellés répétée, avec les seules lignes qui la rencontrent', async () => {
    capture.textes.length = 0;
    await exporter(longue);
    expect(capture.textes.filter(t => t === 'Lot / tâche')).toHaveLength(1);
    expect(capture.textes).not.toContain('Tranche 1/3 : 2027-S01 à 2027-S08');
    capture.textes.length = 0;
    await exporter(longue, { periodesParPage: 8 });
    const tranches = capture.textes.filter(t => t.startsWith('Tranche '));
    expect(tranches.length).toBeGreaterThanOrEqual(3);
    expect(tranches[0]).toMatch(/^Tranche 1\/\d+ : 2027-S01 à 2027-S08$/);
    expect(capture.textes.filter(t => t === 'Lot / tâche').length).toBe(tranches.length);
    expect(capture.textes.join('\n')).toContain('Axe découpé en');
    // Chaque tâche n'est imprimée que sur la tranche où elle se trouve.
    for (const nom of ['Gros œuvre', 'Charpente', 'Finitions']) expect(capture.textes.filter(t => t === nom)).toHaveLength(1);
  });

  it('garde la même échelle sur toutes les tranches', async () => {
    const courtes = sanitizePlanning({ taches: [
      { id: 'a', lotId: 'lot', libelle: 'Première', debut: '2027-01-04', fin: '2027-01-10' },
      { id: 'b', lotId: 'lot', libelle: 'Dernière', debut: '2027-06-07', fin: '2027-06-13' },
    ] });
    capture.rectangles.length = 0;
    await exporter(courtes, { periodesParPage: 8 });
    // Une semaine = une colonne : A4 paysage, libellés de 78 mm, 8 périodes par page, soit (297 - 12 - 90) / 8 mm.
    // Les deux barres, sur deux tranches différentes, ont cette même largeur.
    const colonne = (297 - 12 - 90) / 8;
    const barres = capture.rectangles.filter(r => Math.abs(r[3] - 3.2) < 0.01 && r[2] > 15);
    expect(barres).toHaveLength(2);
    for (const b of barres) expect(b[2]).toBeCloseTo(colonne, 2);
  });

  it('ne trace une flèche que dans une même tranche, et liste les autres liens', async () => {
    capture.triangles.length = 0; capture.textes.length = 0;
    await exporter(longue, { periodesParPage: 8 });
    expect(capture.triangles).toHaveLength(0); // a, b et c sont sur trois tranches
    expect(capture.textes.join('\n')).toContain('Gros œuvre -> Charpente');
    expect(capture.textes.join('\n')).toContain('Charpente -> Finitions');
    const proches = sanitizePlanning({ taches: [
      { id: 'a', lotId: 'lot', libelle: 'Gros œuvre', debut: '2027-01-04', fin: '2027-01-08' },
      { id: 'b', lotId: 'lot', libelle: 'Charpente', debut: '2027-01-12', fin: '2027-01-15', dependencies: ['a'] },
      { id: 'c', lotId: 'lot', libelle: 'Finitions', debut: '2027-06-07', fin: '2027-06-18' },
    ] });
    capture.triangles.length = 0;
    await exporter(proches, { periodesParPage: 8 });
    expect(capture.triangles).toHaveLength(2); // la flèche de a vers b et la pastille de légende
  });

  it('ne change rien sans l’option ou si tout tient sur une tranche', async () => {
    capture.textes.length = 0;
    await exporter(longue, { periodesParPage: 120 });
    expect(capture.textes.some(t => t.startsWith('Tranche '))).toBe(false);
    expect(capture.textes.join('\n')).not.toContain('Axe découpé en');
    expect(capture.textes.filter(t => t === 'Lot / tâche')).toHaveLength(1);
  });
});

describe('axe du PDF chantier', () => {
  it('regroupe les semaines par mois du jeudi, les mois par année, rien en relatif', () => {
    const semaines = periodesPlanning('2026-12-28', '2027-01-20', AFFICHAGE_PLANNING);
    expect(bandesAxePlanning(semaines, AFFICHAGE_PLANNING).map(b => b.libelle)).toEqual(['décembre 2026', 'janvier 2027']);
    const mois = periodesPlanning('2026-11-05', '2027-02-10', { ...AFFICHAGE_PLANNING, echelle: 'mois' });
    expect(bandesAxePlanning(mois, { ...AFFICHAGE_PLANNING, echelle: 'mois' }).map(b => [b.libelle, b.debut, b.fin])).toEqual([['2026', 0, 2], ['2027', 2, 4]]);
    expect(bandesAxePlanning(semaines, { ...AFFICHAGE_PLANNING, relatif: true })).toEqual([]);
  });
  it('garde la numérotation du planning complet quand une plage est imprimée', () => {
    const toutes = periodesPlanning('2026-12-30', '2027-02-20', { ...AFFICHAGE_PLANNING, relatif: true });
    const plage = periodesDansPlage(toutes, { debut: '2027-01-20' });
    expect(plage[0].libelle).toBe('S4');
    expect(tacheDansPlage({ debut: '2027-01-01', fin: '2027-01-10' }, { debut: '2027-01-11' })).toBe(false);
    expect(tacheDansPlage({ debut: '2027-01-01', fin: '2027-01-11' }, { debut: '2027-01-11' })).toBe(true);
  });
});

describe('dépendances tracées, synthèse par lot, retard coloré et indice', () => {
  const taches = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, lotId: 'lot', libelle: `Tâche ${i + 1}`, debut: '2027-01-04', fin: '2027-01-08' }));
  const exporter = (p: ReturnType<typeof sanitizePlanning>, options: Record<string, unknown> = {}) =>
    exportPlanningToPDF(p, lots, {} as AgencySettings, { project: { name: 'École', project_code: 'P-1' }, ...options } as any);

  it('trace une flèche entre deux tâches de la même page, en pointillés en cas de conflit, et la légende le dit', async () => {
    const lie = sanitizePlanning({ taches: [
      { id: 'a', lotId: 'lot', libelle: 'Fondations', debut: '2027-01-04', fin: '2027-01-08' },
      { id: 'b', lotId: 'lot', libelle: 'Dallage', debut: '2027-01-12', fin: '2027-01-15', dependencies: ['a'] },
    ] });
    capture.triangles.length = 0; capture.textes.length = 0;
    await exporter(lie);
    expect(capture.triangles).toHaveLength(2); // la flèche du lien et la pastille de la légende
    expect(capture.textes).toContain('Dépendance fin à début');
    expect(capture.textes).not.toContain('Dépendance en conflit');
    const conflit = sanitizePlanning({ taches: [
      { id: 'a', lotId: 'lot', libelle: 'Fondations', debut: '2027-01-04', fin: '2027-01-08' },
      { id: 'b', lotId: 'lot', libelle: 'Dallage', debut: '2027-01-06', fin: '2027-01-15', dependencies: ['a'] },
    ] });
    capture.triangles.length = 0; capture.textes.length = 0;
    await exporter(conflit);
    expect(capture.triangles).toHaveLength(1);
    expect(capture.textes).toContain('Dépendance en conflit');
    expect(capture.textes.join('\n')).toContain('dates incohérentes');
  });

  it('ne trace rien sans lien, ni en synthèse, ni entre deux pages (le lien reste listé)', async () => {
    capture.triangles.length = 0;
    await exporter(sanitizePlanning({ taches: taches(3) }));
    expect(capture.triangles).toHaveLength(0);
    const lies = sanitizePlanning({ taches: taches(3).map((t, i) => i ? { ...t, dependencies: ['t0'] } : t) });
    await exporter(lies, { synthese: true });
    expect(capture.triangles).toHaveLength(0);
    const loin = taches(60).map((t, i) => i === 59 ? { ...t, dependencies: ['t0'] } : t);
    capture.textes.length = 0;
    await exporter(sanitizePlanning({ taches: loin }));
    expect(capture.triangles).toHaveLength(0);
    expect(capture.textes.join('\n')).toContain('Tâche 1 -> Tâche 60');
  });

  it('résume chaque lot sur une ligne en synthèse et le dit dans le résumé et le nom du fichier', async () => {
    capture.textes.length = 0;
    const pdf = await exporter(sanitizePlanning({ taches: taches(5) }), { synthese: true });
    const texte = capture.textes.join('\n');
    expect(texte).toContain('Lot 01  GO');
    expect(texte).toContain('5 tâches');
    expect(texte).toContain('Synthèse : une barre par lot');
    expect(texte).not.toContain('Tâche 3');
    expect(pdf.filename).toContain('_synthese');
    // Un export limité à un lot reste détaillé : c'est le planning que l'on remet à l'entreprise.
    capture.textes.length = 0;
    const lotSeul = await exporter(sanitizePlanning({ taches: taches(5) }), { synthese: true, lotId: 'lot' });
    expect(capture.textes.join('\n')).toContain('Tâche 3');
    expect(lotSeul.filename).not.toContain('_synthese');
  });

  it('marque un retard en rouge (texte et barre) et le dit dans la légende', async () => {
    const enRetard = sanitizePlanning({ taches: [{ id: 'a', lotId: 'lot', libelle: 'Gros œuvre', debut: '2020-01-06', fin: '2020-01-10', avancement: 20 }] });
    capture.textes.length = 0; capture.couleurs.length = 0;
    await exporter(enRetard);
    expect(capture.textes).toContain('[Retard] ');
    expect(capture.textes).toContain('Gros œuvre');
    expect(capture.textes).toContain('Tâche en retard');
    expect(capture.couleurs).toContainEqual([185, 28, 28]);
    capture.textes.length = 0; capture.couleurs.length = 0;
    await exporter(sanitizePlanning({ taches: [{ id: 'a', lotId: 'lot', libelle: 'Gros œuvre', debut: '2020-01-06', fin: '2020-01-10', avancement: 100 }] }));
    expect(capture.textes).not.toContain('[Retard] ');
    expect(capture.couleurs).not.toContainEqual([185, 28, 28]);
  });

  it('imprime l’indice de diffusion nettoyé dans le résumé et le nom du fichier', async () => {
    capture.textes.length = 0;
    const pdf = await exporter(sanitizePlanning({ taches: taches(1) }), { indice: ' B / 2 é ' });
    expect(capture.textes.join('\n')).toContain('Indice B2e');
    expect(pdf.filename).toContain('_indB2e');
    expect(indiceDiffusion('x'.repeat(40))).toHaveLength(12);
    capture.textes.length = 0;
    const sans = await exporter(sanitizePlanning({ taches: taches(1) }), { indice: '   ' });
    expect(capture.textes.join('\n')).not.toContain('Indice');
    expect(sans.filename).not.toContain('_ind');
  });
});
