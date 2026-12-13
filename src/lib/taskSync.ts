// Tâches alimentées automatiquement depuis le chantier : logique pure, partagée par le
// serveur (server/taskSync.ts) et testée (src/lib/__tests__/taskSync.test.ts).
//
// Sources et règles (proposition validée le 4 décembre 2026) :
// - observation adressée à l'agence (`pour_agence`) : une tâche par observation ;
// - observations des entreprises échues et non levées : UNE tâche de relance par entreprise ;
// - réserves OPR (`reserves`) et GPA (`gpa_reserves`) non levées : UNE tâche par entreprise ;
// - jalon du planning de chantier : « Préparer » dans les 7 jours qui le précèdent ;
// - pièce reçue au VISA et pas encore visée (dernier indice) : « Viser », réception + 8 jours.
//
// La source fait foi : une source levée ferme la tâche, une source rouverte (ou un groupe qui
// grossit) la rouvre si c'est la synchronisation qui l'avait fermée. Une tâche masquée par
// l'utilisateur (`dismissed_at`) n'est plus jamais touchée.

export type TaskSourceType = 'observation' | 'observation_relance' | 'reserve_opr' | 'reserve_gpa' | 'jalon' | 'visa';

export const TASK_SOURCE_TYPES: readonly TaskSourceType[] = ['observation', 'observation_relance', 'reserve_opr', 'reserve_gpa', 'jalon', 'visa'];

/** Onglet de la fiche affaire où se trouve la source. */
export type TaskSourceTab = 'DET' | 'AOR' | 'GPA' | 'VISA';

export interface TaskSourceRef {
  /** Libellé court de l'origine, affiché en badge (« Obs. n°34 », « OPR · 5 réserves »). */
  label: string;
  tab: TaskSourceTab;
  /** Nombre d'éléments d'un groupe (réserves, observations échues). */
  count?: number;
  /** Posé quand la synchronisation a fermé la tâche : elle seule peut la rouvrir. */
  closed?: boolean;
}

export const TASK_SOURCE_TABS: Record<TaskSourceType, TaskSourceTab> = {
  observation: 'DET', observation_relance: 'DET', jalon: 'DET',
  reserve_opr: 'AOR', reserve_gpa: 'GPA', visa: 'VISA',
};

export const JALON_PREAVIS_JOURS = 7;
export const VISA_DELAI_JOURS = 8;

const OBSERVATION_CLOSED = new Set(['Levée', 'Refusée']);
const RESERVE_CLOSED = new Set(['Levée', 'Quitus Transmis', 'Pour mémoire']);
const MAX_TITLE = 200;

// ---------------------------------------------------------------------------
// Entrées (lignes telles que lues en base, champs utiles seulement)

export interface SyncObservation {
  id: string; number?: number | null; texte?: string | null; statut?: string | null; due_date?: string | null;
  pour_agence?: boolean | null; lot_id?: string | null; lot_ids?: unknown; tce?: boolean | null; contact_id?: string | null;
  urgence?: string | null; created_at?: string | null;
}
export interface SyncLot { id: string; lot_number?: string | null; lot_title?: string | null; entreprise?: string | null }
export interface SyncReserve { id: string; status?: string | null; entreprises?: unknown; lots?: unknown; due_date?: string | null }
export interface SyncJalon { id: string; libelle?: string; debut?: string; fin?: string; jalon?: boolean; avancement?: number }
export interface SyncVisaDocument {
  id: string; visa_id?: string | null; suite_key?: string | null; designation?: string | null; indice?: string | null;
  etat?: string | null; date_reception?: string | null; created_at?: string | null; position?: number | null;
}
export interface SyncVisa { id: string; lot_id?: string | null; entreprise_nom?: string | null }

export interface TaskSyncInput {
  today: string; // AAAA-MM-JJ
  observations: SyncObservation[];
  lots: SyncLot[];
  /** Nom des contacts désignés sur une observation sans lot. */
  contactNames: Record<string, string>;
  reserves: SyncReserve[];
  gpaReserves: SyncReserve[];
  jalons: SyncJalon[];
  visaDocuments: SyncVisaDocument[];
  visas: SyncVisa[];
}

export interface DesiredTask {
  source_key: string;
  source_type: TaskSourceType;
  title: string;
  description: string;
  start_date: string;
  due_date: string;
  priority: 'low' | 'normal' | 'high' | 'urgent';
  /** false : la source est levée, la tâche doit être terminée. */
  open: boolean;
  source_ref: TaskSourceRef;
}

export interface ExistingAutoTask {
  id: string;
  source_key: string | null;
  source_type?: string | null;
  title: string;
  description?: string | null;
  start_date: string;
  end_date: string;
  due_date?: string | null;
  status?: string | null;
  progress?: number | null;
  assignee_id?: string | null;
  source_ref?: TaskSourceRef | null;
  dismissed_at?: string | null;
}

export interface TaskSyncPlan {
  inserts: DesiredTask[];
  updates: { id: string; patch: Record<string, unknown> }[];
  deletes: string[];
}

// ---------------------------------------------------------------------------
// Utilitaires

const isoDate = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
  return m ? m[1] : null;
};

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const minDate = (dates: (string | null)[], fallback: string): string =>
  dates.filter((d): d is string => !!d).sort()[0] ?? fallback;

const truncate = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;

/** Lit une colonne TEXT contenant un tableau JSON (`["A","B"]`), un tableau, ou une liste séparée par des virgules. */
export function parseNameList(raw: unknown): string[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) list = raw;
  else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      list = Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      list = raw.split(',');
    }
  }
  return [...new Set(list.filter((v): v is string => typeof v === 'string').map(v => v.trim()).filter(Boolean))];
}

const lotLabel = (lot: SyncLot) => [lot.lot_number, lot.lot_title].filter(Boolean).join(' · ') || 'Lot';

// ---------------------------------------------------------------------------
// Règles par source

function observationTasks(input: TaskSyncInput): DesiredTask[] {
  const out: DesiredTask[] = [];
  for (const o of input.observations) {
    if (!o.pour_agence) continue;
    const num = o.number ? `n°${o.number}` : '';
    const texte = (o.texte || '').replace(/\s+/g, ' ').trim();
    const due = isoDate(o.due_date) ?? input.today;
    out.push({
      source_key: `observation:${o.id}`,
      source_type: 'observation',
      title: truncate(`Observation ${num}${texte ? ` : ${texte}` : ''}`.replace(/\s+:/, ' :'), MAX_TITLE),
      description: texte,
      start_date: minDate([isoDate(o.created_at), due], due),
      due_date: due,
      priority: o.urgence === 'bloquant' ? 'urgent' : o.urgence === 'urgent' || o.statut === 'Urgent' ? 'high' : 'normal',
      open: !OBSERVATION_CLOSED.has(o.statut || ''),
      source_ref: { label: `Obs. ${num}`.trim(), tab: 'DET' },
    });
  }
  return out;
}

/** Destinataires d'une observation d'entreprise : clé de groupe et nom affiché. */
function observationTargets(o: SyncObservation, lotsById: Map<string, SyncLot>, contactNames: Record<string, string>): { key: string; name: string }[] {
  if (o.tce) return [{ key: 'tce', name: 'toutes les entreprises (TCE)' }];
  const lotIds = parseNameList(o.lot_ids);
  const ids = lotIds.length ? lotIds : o.lot_id ? [o.lot_id] : [];
  const targets: { key: string; name: string }[] = [];
  for (const id of ids) {
    const lot = lotsById.get(id);
    if (!lot) continue;
    const entreprise = (lot.entreprise || '').trim();
    targets.push(entreprise ? { key: `e:${norm(entreprise)}`, name: entreprise } : { key: `lot:${id}`, name: `lot ${lotLabel(lot)}` });
  }
  if (targets.length === 0 && o.contact_id && contactNames[o.contact_id]) {
    const name = contactNames[o.contact_id];
    targets.push({ key: `e:${norm(name)}`, name });
  }
  return targets;
}

function observationRelanceTasks(input: TaskSyncInput): DesiredTask[] {
  const lotsById = new Map(input.lots.map(l => [l.id, l]));
  const groups = new Map<string, { name: string; dues: string[] }>();
  for (const o of input.observations) {
    if (o.pour_agence || OBSERVATION_CLOSED.has(o.statut || '')) continue;
    const due = isoDate(o.due_date);
    if (!due || due >= input.today) continue;
    for (const target of observationTargets(o, lotsById, input.contactNames)) {
      const group = groups.get(target.key) ?? { name: target.name, dues: [] };
      group.dues.push(due);
      groups.set(target.key, group);
    }
  }
  return [...groups.entries()].map(([key, g]) => ({
    source_key: `observation_relance:${key}`,
    source_type: 'observation_relance' as const,
    title: truncate(`Relancer ${g.name} : ${plural(g.dues.length, 'observation')} échue${g.dues.length > 1 ? 's' : ''}`, MAX_TITLE),
    description: `Observations des comptes-rendus de chantier dont l'échéance est dépassée et qui ne sont pas levées.`,
    start_date: input.today,
    due_date: minDate(g.dues, input.today),
    priority: 'high' as const,
    open: true,
    source_ref: { label: `CR · ${g.dues.length} obs. échue${g.dues.length > 1 ? 's' : ''}`, tab: 'DET' as const, count: g.dues.length },
  }));
}

function reserveTasks(rows: SyncReserve[], kind: 'opr' | 'gpa', today: string): DesiredTask[] {
  const groups = new Map<string, { name: string; dues: (string | null)[] }>();
  for (const r of rows) {
    if (RESERVE_CLOSED.has(r.status || '')) continue;
    const entreprises = parseNameList(r.entreprises);
    const targets = entreprises.length
      ? entreprises.map(name => ({ key: `e:${norm(name)}`, name }))
      : parseNameList(r.lots).map(lot => ({ key: `lot:${norm(lot)}`, name: `lot ${lot}` }));
    if (targets.length === 0) targets.push({ key: 'sans-entreprise', name: 'entreprise à désigner' });
    for (const t of targets) {
      const group = groups.get(t.key) ?? { name: t.name, dues: [] };
      group.dues.push(isoDate(r.due_date));
      groups.set(t.key, group);
    }
  }
  const label = kind === 'opr' ? 'OPR' : 'GPA';
  return [...groups.entries()].map(([key, g]) => {
    const n = g.dues.length;
    return {
      source_key: `reserve_${kind}:${key}`,
      source_type: (kind === 'opr' ? 'reserve_opr' : 'reserve_gpa') as TaskSourceType,
      title: truncate(`Suivre la levée des réserves ${label} de ${g.name} (${n} restante${n > 1 ? 's' : ''})`, MAX_TITLE),
      description: `Réserves ${label} non levées ni en quitus pour ${g.name}.`,
      start_date: today,
      due_date: minDate(g.dues, today),
      priority: 'normal' as const,
      open: true,
      source_ref: { label: `${label} · ${plural(n, 'réserve')}`, tab: (kind === 'opr' ? 'AOR' : 'GPA') as TaskSourceTab, count: n },
    };
  });
}

/**
 * Jalons : la tâche naît dans les {@link JALON_PREAVIS_JOURS} jours qui précèdent le jalon (pas
 * pour un jalon déjà passé à la première synchronisation). Une fois créée, elle suit la date du
 * jalon ; elle se ferme quand le jalon est à 100 %.
 */
function jalonTasks(input: TaskSyncInput, existingKeys: Set<string>): DesiredTask[] {
  const out: DesiredTask[] = [];
  for (const j of input.jalons) {
    if (!j.jalon) continue;
    const date = isoDate(j.debut) ?? isoDate(j.fin);
    if (!date) continue;
    const key = `jalon:${j.id}`;
    const inWindow = input.today >= addDays(date, -JALON_PREAVIS_JOURS) && input.today <= date;
    if (!inWindow && !existingKeys.has(key)) continue;
    out.push({
      source_key: key,
      source_type: 'jalon',
      title: truncate(`Préparer le jalon : ${(j.libelle || 'Jalon').trim()}`, MAX_TITLE),
      description: 'Jalon du planning de chantier.',
      start_date: addDays(date, -JALON_PREAVIS_JOURS),
      due_date: date,
      priority: 'normal',
      open: (j.avancement ?? 0) < 100,
      source_ref: { label: 'Planning', tab: 'DET' },
    });
  }
  return out;
}

/** Pièces VISA : la dernière ligne de chaque suite (dernier indice) décide. */
function visaTasks(input: TaskSyncInput): DesiredTask[] {
  const visasById = new Map(input.visas.map(v => [v.id, v]));
  const latest = new Map<string, SyncVisaDocument>();
  for (const d of input.visaDocuments) {
    const key = d.suite_key || d.id;
    const prev = latest.get(key);
    if (!prev || (d.created_at || '') > (prev.created_at || '') || ((d.created_at || '') === (prev.created_at || '') && (d.position ?? 0) > (prev.position ?? 0))) {
      latest.set(key, d);
    }
  }
  const out: DesiredTask[] = [];
  for (const [suite, d] of latest) {
    const reception = isoDate(d.date_reception);
    if (!reception) continue;
    const visa = d.visa_id ? visasById.get(d.visa_id) : undefined;
    const designation = (d.designation || 'pièce').trim();
    const indice = d.indice ? ` (ind. ${d.indice})` : '';
    const entreprise = visa?.entreprise_nom ? `, ${visa.entreprise_nom}` : '';
    out.push({
      source_key: `visa:${suite}`,
      source_type: 'visa',
      title: truncate(`Viser : ${designation}${indice}${entreprise}`, MAX_TITLE),
      description: `Pièce reçue le ${reception}, à viser sous ${VISA_DELAI_JOURS} jours.`,
      start_date: reception,
      due_date: addDays(reception, VISA_DELAI_JOURS),
      priority: 'normal',
      open: (d.etat || 'en_attente') === 'en_attente',
      source_ref: { label: 'VISA', tab: 'VISA' },
    });
  }
  return out;
}

export function computeDesiredTasks(input: TaskSyncInput, existingKeys: Set<string> = new Set()): DesiredTask[] {
  return [
    ...observationTasks(input),
    ...observationRelanceTasks(input),
    ...reserveTasks(input.reserves, 'opr', input.today),
    ...reserveTasks(input.gpaReserves, 'gpa', input.today),
    ...jalonTasks(input, existingKeys),
    ...visaTasks(input),
  ];
}

// ---------------------------------------------------------------------------
// Rapprochement avec les tâches existantes

const sameRef = (a: TaskSourceRef | null | undefined, b: TaskSourceRef) =>
  !!a && a.label === b.label && a.tab === b.tab && (a.count ?? null) === (b.count ?? null) && !!a.closed === !!b.closed;

/**
 * Compare les tâches voulues aux tâches automatiques de l'affaire. N'écrit jamais l'assigné ni la
 * priorité d'une tâche existante (l'utilisateur les règle) ; une tâche masquée n'est pas touchée.
 * Une source disparue supprime la tâche si personne n'y a touché (à faire, 0 %, sans assigné),
 * sinon la termine.
 */
export function planTaskSync(desired: DesiredTask[], existing: ExistingAutoTask[]): TaskSyncPlan {
  const plan: TaskSyncPlan = { inserts: [], updates: [], deletes: [] };
  const byKey = new Map(existing.filter(t => t.source_key).map(t => [t.source_key as string, t]));
  const seen = new Set<string>();

  for (const want of desired) {
    if (seen.has(want.source_key)) continue;
    seen.add(want.source_key);
    const task = byKey.get(want.source_key);
    if (!task) {
      // Une source déjà levée ne crée pas de tâche.
      if (want.open) plan.inserts.push(want);
      continue;
    }
    if (task.dismissed_at) continue;

    const patch: Record<string, unknown> = {};
    const done = task.status === 'done';
    let ref: TaskSourceRef = { ...want.source_ref, ...(task.source_ref?.closed ? { closed: true } : {}) };
    if (!want.open && !done) {
      patch.status = 'done';
      patch.progress = 100;
      ref = { ...want.source_ref, closed: true };
    } else if (want.open && done) {
      const grew = (want.source_ref.count ?? 0) > (task.source_ref?.count ?? 0);
      if (task.source_ref?.closed || grew) {
        patch.status = 'todo';
        patch.progress = 0;
        ref = { ...want.source_ref };
      }
    } else if (want.open && !done) {
      ref = { ...want.source_ref };
    }
    if (task.title !== want.title) patch.title = want.title;
    if ((task.description ?? '') !== want.description) patch.description = want.description;
    if ((task.due_date ?? null) !== want.due_date) patch.due_date = want.due_date;
    if (task.end_date !== want.due_date) patch.end_date = want.due_date;
    if (task.start_date !== want.start_date) patch.start_date = want.start_date <= want.due_date ? want.start_date : want.due_date;
    if (task.source_type !== want.source_type) patch.source_type = want.source_type;
    if (!sameRef(task.source_ref, ref)) patch.source_ref = ref;
    if (Object.keys(patch).length) plan.updates.push({ id: task.id, patch });
  }

  for (const task of existing) {
    if (!task.source_key || seen.has(task.source_key) || task.dismissed_at) continue;
    const untouched = (task.status || 'todo') === 'todo' && !(task.progress ?? 0) && !task.assignee_id;
    if (untouched) plan.deletes.push(task.id);
    else if (task.status !== 'done') {
      plan.updates.push({ id: task.id, patch: { status: 'done', progress: 100, source_ref: { ...(task.source_ref ?? { label: '', tab: 'DET' }), closed: true } } });
    }
  }
  return plan;
}
