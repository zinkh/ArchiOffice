import { describe, expect, it } from 'vitest';
import { computeDesiredTasks, parseNameList, planTaskSync, type ExistingAutoTask, type TaskSyncInput } from '../taskSync';

const base = (over: Partial<TaskSyncInput> = {}): TaskSyncInput => ({
  today: '2026-12-04', observations: [], lots: [], contactNames: {}, reserves: [], gpaReserves: [],
  jalons: [], visaDocuments: [], visas: [], ...over,
});

const existingFrom = (key: string, over: Partial<ExistingAutoTask> = {}): ExistingAutoTask => ({
  id: `t-${key}`, source_key: key, title: 'x', start_date: '2026-12-01', end_date: '2026-12-10', status: 'todo', progress: 0, ...over,
});

describe('parseNameList', () => {
  it('lit un tableau JSON, un tableau ou une liste à virgules', () => {
    expect(parseNameList('["A","B","A"]')).toEqual(['A', 'B']);
    expect(parseNameList(['X'])).toEqual(['X']);
    expect(parseNameList('Dupont, Martin')).toEqual(['Dupont', 'Martin']);
    expect(parseNameList('[]')).toEqual([]);
    expect(parseNameList(null)).toEqual([]);
  });
});

describe('computeDesiredTasks', () => {
  it("crée une tâche par observation adressée à l'agence, fermée quand elle est levée", () => {
    const tasks = computeDesiredTasks(base({ observations: [
      { id: 'o1', number: 12, texte: 'Fournir le détail', statut: 'À faire', due_date: '2026-12-10', pour_agence: true },
      { id: 'o2', number: 13, texte: 'Levée', statut: 'Levée', pour_agence: true },
    ] }));
    const o1 = tasks.find(t => t.source_key === 'observation:o1')!;
    expect(o1).toMatchObject({ open: true, due_date: '2026-12-10', source_type: 'observation' });
    expect(o1.title).toBe('Observation n°12 : Fournir le détail');
    expect(tasks.find(t => t.source_key === 'observation:o2')!.open).toBe(false);
  });

  it('regroupe les observations échues des entreprises en une relance par entreprise', () => {
    const tasks = computeDesiredTasks(base({
      lots: [{ id: 'l1', lot_number: '02', lot_title: 'Gros œuvre', entreprise: 'Dupont BTP' }, { id: 'l2', lot_number: '03', lot_title: 'Charpente' }],
      observations: [
        { id: 'a', statut: 'À faire', due_date: '2026-11-20', lot_id: 'l1' },
        { id: 'b', statut: 'En cours', due_date: '2026-11-30', lot_ids: ['l1', 'l2'] },
        { id: 'c', statut: 'À faire', due_date: '2026-12-20', lot_id: 'l1' }, // pas échue
        { id: 'd', statut: 'Levée', due_date: '2026-11-01', lot_id: 'l1' }, // levée
      ],
    }));
    const relances = tasks.filter(t => t.source_type === 'observation_relance');
    expect(relances).toHaveLength(2);
    const dupont = relances.find(t => t.source_key === 'observation_relance:e:dupont-btp')!;
    expect(dupont.title).toBe('Relancer Dupont BTP : 2 observations échues');
    expect(dupont.due_date).toBe('2026-11-20');
    expect(dupont.source_ref.count).toBe(2);
    expect(relances.find(t => t.source_key === 'observation_relance:lot:l2')!.title).toContain('lot 03 · Charpente');
  });

  it('regroupe les réserves OPR et GPA non levées par entreprise', () => {
    const tasks = computeDesiredTasks(base({
      reserves: [
        { id: 'r1', status: 'A faire', entreprises: '["DESIGN PEINTURE"]', due_date: '2026-12-15' },
        { id: 'r2', status: 'En cours', entreprises: '["DESIGN PEINTURE"]', due_date: '2026-12-08' },
        { id: 'r3', status: 'Levée', entreprises: '["DESIGN PEINTURE"]' },
        { id: 'r4', status: 'A faire', entreprises: '[]', lots: '["Gros-Oeuvre"]' },
      ],
      gpaReserves: [{ id: 'g1', status: 'Quitus Transmis', entreprises: '["X"]' }],
    }));
    const peinture = tasks.find(t => t.source_key === 'reserve_opr:e:design-peinture')!;
    expect(peinture.title).toBe('Suivre la levée des réserves OPR de DESIGN PEINTURE (2 restantes)');
    expect(peinture.due_date).toBe('2026-12-08');
    expect(tasks.find(t => t.source_key === 'reserve_opr:lot:gros-oeuvre')).toBeTruthy();
    expect(tasks.some(t => t.source_type === 'reserve_gpa')).toBe(false);
  });

  it('ne crée un jalon que dans les 7 jours qui le précèdent, puis le suit', () => {
    const jalons = [
      { id: 'j1', libelle: 'Hors d’eau', debut: '2026-12-09', fin: '2026-12-09', jalon: true, avancement: 0 },
      { id: 'j2', libelle: 'Réception', debut: '2027-03-01', fin: '2027-03-01', jalon: true },
      { id: 'j3', libelle: 'Passé', debut: '2026-11-01', fin: '2026-11-01', jalon: true },
      { id: 't', libelle: 'Tâche', debut: '2026-12-05', fin: '2026-12-10' },
    ];
    const first = computeDesiredTasks(base({ jalons }));
    expect(first.filter(t => t.source_type === 'jalon').map(t => t.source_key)).toEqual(['jalon:j1']);
    expect(first[0]).toMatchObject({ start_date: '2026-12-02', due_date: '2026-12-09' });
    // Déjà créée, la tâche suit le jalon même hors de la fenêtre.
    const later = computeDesiredTasks(base({ jalons }), new Set(['jalon:j2']));
    expect(later.map(t => t.source_key)).toContain('jalon:j2');
  });

  it('crée « Viser » pour le dernier indice reçu et non visé', () => {
    const tasks = computeDesiredTasks(base({
      visas: [{ id: 'v1', entreprise_nom: 'Alu Concept' }],
      visaDocuments: [
        { id: 'd1', visa_id: 'v1', suite_key: 's1', designation: 'Plans menuiseries', indice: 'A', etat: 'VO', date_reception: '2026-11-01', created_at: '2026-11-01T00:00:00Z' },
        { id: 'd2', visa_id: 'v1', suite_key: 's1', designation: 'Plans menuiseries', indice: 'B', etat: 'en_attente', date_reception: '2026-12-01', created_at: '2026-12-01T00:00:00Z' },
        { id: 'd3', visa_id: 'v1', suite_key: 's2', designation: 'Fiche technique', etat: 'V', date_reception: '2026-11-10', created_at: '2026-11-10T00:00:00Z' },
      ],
    }));
    const s1 = tasks.find(t => t.source_key === 'visa:s1')!;
    expect(s1).toMatchObject({ open: true, due_date: '2026-12-09', title: 'Viser : Plans menuiseries (ind. B), Alu Concept' });
    expect(tasks.find(t => t.source_key === 'visa:s2')!.open).toBe(false);
  });
});

describe('planTaskSync', () => {
  const want = computeDesiredTasks(base({ observations: [{ id: 'o1', number: 1, texte: 'A', statut: 'À faire', due_date: '2026-12-10', pour_agence: true }] }))[0];

  it('crée une tâche absente, sans doublon', () => {
    const plan = planTaskSync([want, want], []);
    expect(plan.inserts).toHaveLength(1);
  });

  it("ne crée pas de tâche pour une source déjà levée", () => {
    expect(planTaskSync([{ ...want, open: false }], []).inserts).toHaveLength(0);
  });

  it('ferme la tâche quand la source est levée, la rouvre si elle repart', () => {
    const existing = existingFrom(want.source_key, { title: want.title, description: want.description, start_date: want.start_date, end_date: want.due_date, due_date: want.due_date, source_type: 'observation', source_ref: want.source_ref });
    const closed = planTaskSync([{ ...want, open: false }], [existing]);
    expect(closed.updates[0].patch).toMatchObject({ status: 'done', progress: 100, source_ref: { closed: true } });

    const reopened = planTaskSync([want], [{ ...existing, status: 'done', source_ref: { ...want.source_ref, closed: true } }]);
    expect(reopened.updates[0].patch).toMatchObject({ status: 'todo', progress: 0 });
  });

  it("ne rouvre pas une tâche terminée à la main tant que la source n'a pas grossi", () => {
    const group = { ...want, source_key: 'reserve_opr:e:x', source_type: 'reserve_opr' as const, source_ref: { label: 'OPR · 2 réserves', tab: 'AOR' as const, count: 2 } };
    const existing = existingFrom(group.source_key, { status: 'done', source_ref: { label: 'OPR · 2 réserves', tab: 'AOR', count: 2 } });
    expect(planTaskSync([group], [existing]).updates.find(u => 'status' in u.patch)).toBeUndefined();
    const grown = { ...group, source_ref: { ...group.source_ref, count: 3, label: 'OPR · 3 réserves' } };
    expect(planTaskSync([grown], [existing]).updates[0].patch).toMatchObject({ status: 'todo' });
  });

  it("ne touche jamais une tâche masquée, ni l'assigné ni la priorité", () => {
    const dismissed = existingFrom(want.source_key, { dismissed_at: '2026-12-01T00:00:00Z' });
    expect(planTaskSync([{ ...want, title: 'Autre' }], [dismissed])).toEqual({ inserts: [], updates: [], deletes: [] });
    const assigned = existingFrom(want.source_key, { assignee_id: 'u1' });
    const plan = planTaskSync([want], [assigned]);
    expect(plan.updates[0].patch).not.toHaveProperty('assignee_id');
    expect(plan.updates[0].patch).not.toHaveProperty('priority');
  });

  it('supprime une tâche orpheline intacte, termine celle qui a été prise en main', () => {
    const untouched = existingFrom('jalon:old');
    const started = existingFrom('jalon:other', { status: 'in_progress', progress: 30 });
    const plan = planTaskSync([], [untouched, started]);
    expect(plan.deletes).toEqual(['t-jalon:old']);
    expect(plan.updates[0]).toMatchObject({ id: 't-jalon:other', patch: { status: 'done', progress: 100 } });
  });
});
