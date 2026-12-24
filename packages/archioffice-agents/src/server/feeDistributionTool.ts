// Répartition des honoraires d'une proposition, par mission et par tranche (grille « Répartition des
// honoraires » de la section Honoraires du détail d'une proposition, src/components/FeeDistributionGrid.tsx).
//
// Elle vit dans le JSON `proposals.fee_distribution` :
// `{ tranches?: [{ id, label, type, condition? }], contrat_tranches?, missions: [{ id, name, category,
// amount, percentages: { architect, <contact_id>: % }, tranche_id? }] }` (logique de l'écran : src/lib/tranches.ts,
// src/lib/feeDistribution.ts). Un agent ne pouvait pas l'écrire : la ressource `proposals` ne la connaît pas
// et il fallait la régler à la main à l'écran.
//
// L'outil n'est qu'un client de `GET /api/proposals` et `PUT /api/proposals/:id` : même jeton, même cabinet,
// mêmes validations de tranches que l'écran (400 « Tranches invalides »). Ce paquet n'importe rien de `src/` :
// les règles utiles (tranche ferme implicite, totaux, parts) sont recopiées ici.
//
// Deux pièges évités : le PUT d'une proposition SUPPRIME puis réinsère ses spécialités (cotraitants) quand
// `specialties_list` manque, donc l'outil renvoie toujours la liste lue ; et le serveur recalcule `amount` (total
// net HT du devis) d'après toutes les missions : l'outil ne l'envoie jamais, il rend celui que le serveur a enregistré.
import type { FunctionDeclarationLike } from './toolTypes.js';
import type { InternalAuth } from './internalApi.js';
import { createContactResolver, failure, makeRequest, norm, text, type Json, type ToolRequest } from './toolRequest.js';
import { buildRecordUrl } from './recordLinks.js';

export const MANAGE_FEE_DISTRIBUTION_TOOL_NAME = 'manage_fee_distribution';

const ACTIONS = ['list', 'set_tranches', 'set_missions', 'remove_missions'];
const CATEGORIES = ['Mission base', 'Mission Exécution', 'Missions complémentaires'];
const MAX_TRANCHES = 20;
const MAX_ITEMS = 100;
const TRANCHE_FERME_ID = 'tranche-ferme';

// Missions proposées quand la proposition n'a encore aucune répartition (DEFAULT_MISSIONS de l'écran).
const DEFAULT_MISSIONS: Array<{ id: string; name: string; category: string; default_pct?: number }> = [
  { id: 'esquisse', name: 'Esquisse', category: 'Mission base', default_pct: 10 },
  { id: 'aps', name: 'A.P.S.', category: 'Mission base', default_pct: 12 },
  { id: 'apd', name: 'A.P.D.', category: 'Mission base', default_pct: 14 },
  { id: 'projet', name: 'Projet', category: 'Mission base', default_pct: 18 },
  { id: 'act', name: 'A.C.T.', category: 'Mission base', default_pct: 7 },
  { id: 'visa', name: 'VISA', category: 'Mission base', default_pct: 7 },
  { id: 'det', name: 'D.E.T.', category: 'Mission base', default_pct: 25 },
  { id: 'aor', name: 'A.O.R.', category: 'Mission base', default_pct: 7 },
  { id: 'opc', name: 'OPC', category: 'Mission Exécution' },
];

type Result = { response: Json; summary?: string };

export const MANAGE_FEE_DISTRIBUTION_TOOL: FunctionDeclarationLike = {
  name: MANAGE_FEE_DISTRIBUTION_TOOL_NAME,
  description:
    "Lit et écrit la RÉPARTITION DES HONORAIRES d'une proposition (devis), par MISSION et par TRANCHE : montant HT de chaque mission, tranches fermes et conditionnelles, " +
    "parts de l'architecte et de chaque cotraitant sur chaque mission. Utilise cet outil dès que l'utilisateur demande de répartir, de chiffrer ou de corriger les honoraires par mission ou par tranche, " +
    "jamais update_record sur proposals (qui ne les connaît pas) ni une tâche comme substitut. proposal_id : search_records sur proposals. " +
    "list : tranches, missions (montant, tranche, parts par intervenant), totaux par tranche (ferme, conditionnel, global) et écart avec les honoraires HT du devis. " +
    "set_tranches : REMPLACE la liste des tranches (tranches: [{id?, label, type: ferme|conditionnelle, condition?}], au moins une ferme ; une tranche déjà présente se désigne par id ou libellé et garde ses missions) ; " +
    "contrat_tranches « ferme » ou « toutes » règle le contenu du contrat à l'acceptation ; tranches vide = désactive le mode tranches. Retirer une tranche renvoie ses missions dans la première tranche ferme. " +
    "set_missions : crée ou modifie des missions (missions: [{id | nom, tranche?, montant?, repartition?: [{intervenant, pct}], categorie?, creer?, copie?}]). " +
    "Une mission existante se désigne par id ou par nom exact (avec tranche si le nom se répète). Une mission nouvelle exige creer: true et un nom. " +
    "montant = montant HT de la mission en euros. repartition : intervenant « architecte » ou un cotraitant de la proposition (nom ou contact_id) ; les parts sont en % et leur somme doit faire 100 pour la mission (donne toutes les parts modifiées dans le même appel). " +
    "tranche = identifiant ou libellé d'une tranche existante (set_tranches d'abord) : déplace la mission ; avec copie: true, la mission est répartie sur cette tranche par une COPIE de sa ligne (même nom, mêmes parts, montant à donner). " +
    "remove_missions : retire des missions (missions: [{id | nom, tranche?}]). " +
    "Modifier un montant déjà renseigné, retirer une tranche ou une mission passe par une confirmation en deux temps : premier appel sans confirm (needs_confirmation, anciennes et nouvelles valeurs), " +
    "puis confirm: true seulement après l'accord explicite de l'utilisateur. Un appel est accepté en entier ou refusé en entier. " +
    "Les montants des missions sont AVANT remise. Le total HT du devis est toujours la somme de toutes les missions (forfaits compris), moins la remise : l'ajout ou la modification d'une mission le change, " +
    "dis-le à l'utilisateur en citant honoraires_ht_avant et honoraires_ht_du_devis. ecart_avec_honoraires = remise et arrondi. Les cotraitants à ajouter se règlent à l'écran. " +
    "Les appels d'offres ne sont pas couverts.",
  parametersJsonSchema: {
    type: 'object',
    properties: {
      proposal_id: { type: 'string', description: 'Identifiant de la proposition (search_records sur proposals)' },
      action: { type: 'string', enum: ACTIONS, description: 'list, set_tranches, set_missions ou remove_missions' },
      tranches: {
        type: 'array',
        description: 'set_tranches : la liste complète des tranches voulues (vide = désactiver le mode tranches)',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: "Identifiant d'une tranche existante (list) ; absent pour une nouvelle" },
            label: { type: 'string', description: 'Libellé de la tranche (ex. « Tranche ferme », « Tranche conditionnelle 1 »)' },
            type: { type: 'string', enum: ['ferme', 'conditionnelle'] },
            condition: { type: 'string', description: "Condition d'affermissement d'une tranche conditionnelle" },
          },
          required: ['label', 'type'],
        },
      },
      contrat_tranches: { type: 'string', enum: ['ferme', 'toutes'], description: "set_tranches : contenu du contrat MOE à l'acceptation (tranche ferme seule ou toutes les tranches)" },
      missions: {
        type: 'array',
        description: 'set_missions ou remove_missions : les missions visées',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Identifiant de la mission (list)' },
            nom: { type: 'string', description: 'Nom de la mission (exact) si id manque ; nom de la nouvelle mission avec creer: true' },
            tranche: { type: 'string', description: 'Identifiant ou libellé de la tranche (désigne la mission si le nom se répète ; destination avec une mise à jour)' },
            montant: { type: 'number', description: 'Montant HT de la mission en euros (0 ou plus)' },
            categorie: { type: 'string', enum: CATEGORIES, description: "Catégorie d'une nouvelle mission (« Mission base » par défaut)" },
            creer: { type: 'boolean', description: "true pour créer la mission si elle n'existe pas" },
            copie: { type: 'boolean', description: 'true : répartit la mission sur la tranche donnée par une copie de sa ligne au lieu de la déplacer' },
            repartition: {
              type: 'array',
              description: 'Parts en % par intervenant ; la somme finale de la mission doit faire 100',
              items: {
                type: 'object',
                properties: {
                  intervenant: { type: 'string', description: "« architecte » ou le nom (ou contact_id) d'un cotraitant de la proposition" },
                  pct: { type: 'number', description: 'Part en %, de 0 à 100' },
                },
                required: ['intervenant', 'pct'],
              },
            },
          },
        },
      },
      confirm: { type: 'boolean', description: "Laisser vide au premier appel ; true seulement après l'accord explicite de l'utilisateur (montant déjà renseigné modifié, tranche ou mission retirée)." },
    },
    required: ['proposal_id', 'action'],
  },
};

const arrondi = (n: number, p = 2): number => { const f = 10 ** p; return Math.round(n * f) / f; };
const montantOuNull = (v: unknown): number | null => (v !== undefined && v !== null && Number.isFinite(Number(v)) ? Number(v) : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

interface Tranche { id: string; label: string; type: 'ferme' | 'conditionnelle'; condition?: string }
interface Mission { id: string; name: string; category: string; amount?: number; percentages: Record<string, number>; tranche_id?: string; [k: string]: any }
interface Data { missions: Mission[]; tranches?: Tranche[]; contrat_tranches?: string; [k: string]: any }

const tranchesActives = (d: Data): boolean => Array.isArray(d.tranches) && d.tranches.length > 0;
const listeTranches = (d: Data): Tranche[] => (tranchesActives(d) ? d.tranches! : [{ id: TRANCHE_FERME_ID, label: 'Tranche ferme', type: 'ferme' }]);
const trancheParDefaut = (t: Tranche[]): Tranche => t.find(x => x.type === 'ferme') ?? t[0];
const trancheDe = (m: Mission, t: Tranche[]): Tranche => t.find(x => x.id === m.tranche_id) ?? trancheParDefaut(t);

function totaux(d: Data) {
  const tranches = listeTranches(d);
  const parTranche = tranches.map(t => ({
    id: t.id, libelle: t.label, type: t.type,
    total_ht: arrondi(d.missions.filter(m => trancheDe(m, tranches).id === t.id).reduce((s, m) => s + (m.amount || 0), 0)),
  }));
  const somme = (type: string) => arrondi(parTranche.filter(p => p.type === type).reduce((s, p) => s + p.total_ht, 0));
  return { par_tranche: parTranche, ferme: somme('ferme'), conditionnel: somme('conditionnelle'), global: arrondi(somme('ferme') + somme('conditionnelle')) };
}

function nouvelId(prefixe: string, existants: Set<string>): string {
  let i = existants.size + 1;
  let id = `${prefixe}-${i}`;
  while (existants.has(id)) { i += 1; id = `${prefixe}-${i}`; }
  return id;
}

/** Lit le JSON enregistré ; `null` pour une proposition sans répartition, erreur pour un JSON illisible (jamais traité comme vide). */
function parseData(raw: unknown): { data: Data | null } | { error: string } {
  if (raw === null || raw === undefined || raw === '') return { data: null };
  try {
    const d = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!d || typeof d !== 'object' || !Array.isArray((d as Data).missions)) return { error: "La répartition enregistrée a un format inattendu : rien n'est écrit, corrige-la à l'écran." };
    return { data: d as Data };
  } catch {
    return { error: "La répartition enregistrée est illisible (JSON invalide) : rien n'est écrit, corrige-la à l'écran." };
  }
}

const startData = (): Data => ({ missions: DEFAULT_MISSIONS.map(m => ({ ...m, percentages: { architect: 100 } })) });

interface Intervenant { cle: string; nom: string; role: string }

/** Intervenants de la proposition : l'architecte (cabinet) et chaque cotraitant (clé = contact_id, à défaut l'id de la ligne). */
function intervenantsDe(specialties: Json[], contacts: Json[]): Intervenant[] {
  const out: Intervenant[] = [{ cle: 'architect', nom: 'Architecte (cabinet)', role: 'architecte' }];
  for (const s of specialties) {
    const cle = text(s.contact_id) || text(s.id);
    if (!cle) continue;
    const c = contacts.find(x => String(x.id) === text(s.contact_id));
    const nom = c ? (text(c.company_name) || [text(c.first_name), text(c.last_name)].filter(Boolean).join(' ')) : text(s.specialty_name);
    out.push({ cle, nom: nom || text(s.specialty_name), role: text(s.specialty_name) });
  }
  return out;
}

function missionView(m: Mission, d: Data, intervenants: Intervenant[]) {
  const t = trancheDe(m, listeTranches(d));
  const montant = m.amount || 0;
  return {
    id: m.id, nom: m.name, categorie: m.category,
    tranche: { id: t.id, libelle: t.label, type: t.type },
    montant_ht: montant,
    repartition: intervenants.map(i => {
      const pct = i.cle === 'architect' ? (m.percentages?.architect ?? 100) : (m.percentages?.[i.cle] ?? 0);
      return { intervenant: i.nom, cle: i.cle, pct, montant_ht: arrondi(montant * pct / 100) };
    }),
  };
}

function snapshot(d: Data, intervenants: Intervenant[], honoraires: number | null) {
  const t = totaux(d);
  return {
    tranches_actives: tranchesActives(d),
    tranches: listeTranches(d).map(x => ({ id: x.id, libelle: x.label, type: x.type, condition: x.condition || null })),
    contrat_tranches: d.contrat_tranches || null,
    intervenants: intervenants.map(i => ({ cle: i.cle, nom: i.nom, role: i.role })),
    missions: d.missions.map(m => missionView(m, d, intervenants)),
    totaux: t,
    honoraires_ht_du_devis: honoraires,
    ecart_avec_honoraires: honoraires === null ? null : arrondi(t.global - honoraires),
  };
}

const confirmation = (concerne: unknown): Result => ({
  response: { needs_confirmation: true, concerne, instruction: "Présente cela à l'utilisateur. Ne rappelle l'outil avec confirm: true qu'après son accord explicite." },
});

function pickTranche(d: Data, ref: string): Tranche | { error: string } {
  const tranches = listeTranches(d);
  const byId = tranches.find(t => t.id === ref);
  if (byId) return byId;
  const byLabel = tranches.filter(t => norm(t.label) === norm(ref));
  if (byLabel.length === 1) return byLabel[0];
  if (byLabel.length > 1) return { error: `plusieurs tranches portent le libellé « ${ref} » : utilise leur identifiant.` };
  return { error: `tranche « ${ref} » introuvable (disponibles : ${tranches.map(t => `${t.label} [${t.id}]`).join(', ')}).${tranchesActives(d) ? '' : ' Le mode tranches est désactivé : crée les tranches avec set_tranches.'}` };
}

/** Mission désignée par id, à défaut par nom exact (et tranche si le nom se répète). */
function pickMission(d: Data, it: Json): Mission | { error: string; absente?: boolean } {
  const id = text(it.id);
  if (id) {
    const m = d.missions.find(x => x.id === id);
    return m ?? { error: `mission d'identifiant « ${id} » introuvable.`, absente: true };
  }
  const nom = text(it.nom);
  if (!nom) return { error: 'id ou nom est requis pour désigner une mission.' };
  let matches = d.missions.filter(x => norm(x.name) === norm(nom));
  if (matches.length > 1 && text(it.tranche)) {
    const t = pickTranche(d, text(it.tranche));
    if ('error' in t) return { error: t.error };
    const tranches = listeTranches(d);
    matches = matches.filter(x => trancheDe(x, tranches).id === t.id);
  }
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) return { error: `plusieurs missions portent le nom « ${nom} » : précise tranche ou id (${matches.map(m => m.id).join(', ')}).` };
  return { error: `mission « ${nom} » introuvable.`, absente: true };
}

async function save(request: ToolRequest, proposalId: string, d: Data, specialties: Json[]): Promise<{ error: string } | { enregistree: Json }> {
  // specialties_list est renvoyée telle que lue : le PUT supprime puis réinsère les spécialités.
  const { res, json } = await request(`/api/proposals/${encodeURIComponent(proposalId)}`, 'PUT', {
    fee_distribution: JSON.stringify(d),
    specialties_list: specialties.map(s => ({ id: s.id ?? null, specialty_name: text(s.specialty_name), contact_id: s.contact_id ?? null, ...(s.role ? { role: s.role } : {}) })),
  });
  return res.ok ? { enregistree: json ?? {} } : { error: json?.error || `Enregistrement de la répartition impossible (HTTP ${res.status}).` };
}

function setTranches(d: Data, args: Json): { data: Data; resume: Json; retirees: Tranche[] } | { error: string } {
  if (!Array.isArray(args.tranches)) return { error: 'tranches (liste) est requis pour set_tranches ; une liste vide désactive le mode tranches.' };
  const wanted: Json[] = args.tranches;
  if (wanted.length > MAX_TRANCHES) return { error: `trop de tranches (${MAX_TRANCHES} au plus).` };
  const contrat = text(args.contrat_tranches);
  if (contrat && contrat !== 'ferme' && contrat !== 'toutes') return { error: 'contrat_tranches doit valoir « ferme » ou « toutes ».' };
  const next: Data = { ...d };

  if (wanted.length === 0) {
    const retirees = tranchesActives(d) ? d.tranches!.filter(t => t.type === 'conditionnelle') : [];
    delete next.tranches;
    delete next.contrat_tranches;
    next.missions = d.missions.map(({ tranche_id: _t, ...m }) => m as Mission);
    return { data: next, resume: { mode_tranches: 'désactivé' }, retirees };
  }

  const existing = listeTranches(d);
  const wasActive = tranchesActives(d);
  const used = new Set<string>();
  const out: Tranche[] = [];
  for (const w of wanted) {
    const label = text(w.label);
    const type = w.type;
    if (!label) return { error: 'chaque tranche exige un libellé.' };
    if (type !== 'ferme' && type !== 'conditionnelle') return { error: `type de tranche invalide pour « ${label} » (ferme ou conditionnelle).` };
    const byLabel = wasActive ? existing.filter(t => norm(t.label) === norm(label) && !used.has(t.id)) : [];
    const found = text(w.id) ? existing.find(t => t.id === text(w.id)) : (byLabel.length === 1 ? byLabel[0] : undefined);
    if (text(w.id) && !found && wasActive) return { error: `tranche d'identifiant « ${text(w.id)} » introuvable : omets id pour en créer une nouvelle.` };
    const id = found && wasActive ? found.id : nouvelId('tranche', new Set([...(wasActive ? existing.map(t => t.id) : []), ...out.map(t => t.id)]));
    if (used.has(id)) return { error: `la tranche « ${label} » est citée deux fois.` };
    used.add(id);
    const cond = type === 'conditionnelle' ? (w.condition !== undefined ? text(w.condition) : found?.condition ?? '') : undefined;
    out.push({ id, label, type, ...(cond !== undefined ? { condition: cond } : {}) });
  }
  if (!out.some(t => t.type === 'ferme')) return { error: 'au moins une tranche ferme est requise.' };

  // Missions d'une tranche retirée (ou, mode tranches jusque-là inactif, toutes les missions) : première tranche ferme.
  const cible = trancheParDefaut(out);
  const keep = new Set(out.map(t => t.id));
  const retirees = wasActive ? existing.filter(t => !keep.has(t.id)) : [];
  next.tranches = out;
  next.missions = d.missions.map(m => ({ ...m, tranche_id: wasActive && m.tranche_id && keep.has(m.tranche_id) ? m.tranche_id : cible.id }));
  if (contrat) next.contrat_tranches = contrat;
  return { data: next, resume: { tranches: out.map(t => ({ id: t.id, libelle: t.label, type: t.type })) }, retirees };
}

export async function manageFeeDistribution(baseUrl: string, auth: InternalAuth, args: Json): Promise<Result> {
  const proposalId = text(args.proposal_id);
  const action = text(args.action);
  if (!proposalId) return failure('proposal_id est requis (search_records sur proposals).');
  if (!ACTIONS.includes(action)) return failure(`action inconnue : ${action || '(vide)'}. Valeurs : ${ACTIONS.join(', ')}.`);

  const request = makeRequest(baseUrl, auth);
  const { res, json } = await request('/api/proposals');
  if (!res.ok || !Array.isArray(json)) return failure(json?.error || `Lecture de la proposition impossible (HTTP ${res.status}).`);
  const proposal = json.find((x: Json) => String(x.id) === proposalId);
  if (!proposal) return failure('Proposition introuvable pour ce cabinet.');

  const parsed = parseData(proposal.fee_distribution);
  if ('error' in parsed) return failure(parsed.error);
  const specialties: Json[] = Array.isArray(proposal.specialties_list) ? proposal.specialties_list : [];
  const contacts: Json[] = [];
  const cres = await request('/api/contacts');
  if (cres.res.ok && Array.isArray(cres.json)) contacts.push(...cres.json);
  const intervenants = intervenantsDe(specialties, contacts);
  const honoraires = montantOuNull(proposal.amount);
  const precision = Number.isInteger(proposal.decimal_precision) && proposal.decimal_precision >= 0 && proposal.decimal_precision <= 6 ? proposal.decimal_precision : 2;
  const url = buildRecordUrl('proposals', { id: proposalId });
  const base: Data = parsed.data ?? startData();

  if (action === 'list') {
    return {
      response: { proposition: text(proposal.title), url, repartition_enregistree: !!parsed.data, ...snapshot(base, intervenants, honoraires) },
      summary: `Répartition des honoraires de « ${text(proposal.title)} » : ${base.missions.length} mission(s).`,
    };
  }

  const done = async (next: Data, extra: Json, summary: string): Promise<Result> => {
    const r = await save(request, proposalId, next, specialties);
    if ('error' in r) return failure(r.error);
    // Missions et total tels que le serveur les a enregistrés.
    const relue = parseData(r.enregistree.fee_distribution);
    const apres = 'data' in relue && relue.data ? relue.data : next;
    const total = montantOuNull(r.enregistree.amount) ?? honoraires;
    return { response: { ok: true, proposition: text(proposal.title), url, ...extra, honoraires_ht_avant: honoraires, ...snapshot(apres, intervenants, total) }, summary };
  };

  if (action === 'set_tranches') {
    const r = setTranches(base, args);
    if ('error' in r) return failure(r.error);
    const moved = r.retirees.filter(t => base.missions.some(m => m.tranche_id === t.id));
    if (moved.length && args.confirm !== true) {
      return confirmation({ tranches_retirees: moved.map(t => t.label), missions_deplacees_dans_la_tranche_ferme: base.missions.filter(m => moved.some(t => t.id === m.tranche_id)).map(m => m.name) });
    }
    return done(r.data, { ...r.resume, tranches_retirees: r.retirees.map(t => t.label) }, `Tranches de « ${text(proposal.title)} » mises à jour.`);
  }

  // set_missions et remove_missions
  const items: Json[] = Array.isArray(args.missions) ? args.missions : [];
  if (!items.length) return failure('missions (liste non vide) est requis.');
  if (items.length > MAX_ITEMS) return failure(`trop de missions dans un appel (${MAX_ITEMS} au plus).`);
  const next: Data = { ...base, missions: base.missions.map(m => ({ ...m, percentages: { ...(m.percentages || {}) } })) };
  const resolve = createContactResolver(request);

  if (action === 'remove_missions') {
    const ids = new Set<string>();
    for (const it of items) {
      const m = pickMission(next, it);
      if ('error' in m) return failure(m.error);
      ids.add(m.id);
    }
    if (args.confirm !== true) {
      return confirmation({ missions_retirees: next.missions.filter(m => ids.has(m.id)).map(m => ({ id: m.id, nom: m.name, montant_ht: m.amount || 0 })) });
    }
    next.missions = next.missions.filter(m => !ids.has(m.id));
    return done(next, { missions_retirees: [...ids] }, `${ids.size} mission(s) retirée(s) de la répartition.`);
  }

  // set_missions : tout est validé avant la moindre écriture.
  const modifs: Array<{ mission: string; id: string; avant: { montant_ht: number; tranche: string }; apres: { montant_ht: number; tranche: string } }> = [];
  const crees: string[] = [];
  let ecrase = false;
  for (const it of items) {
    let m: Mission;
    const found = pickMission(next, it);
    let destination: Tranche | null = null;
    if (text(it.tranche)) {
      const t = pickTranche(next, text(it.tranche));
      if ('error' in t) return failure(t.error);
      destination = t;
    }
    const montant = it.montant === undefined ? undefined : num(it.montant);
    if (it.montant !== undefined && (montant === null || (montant as number) < 0)) return failure(`montant invalide pour « ${text(it.nom || it.id)} » : un nombre positif ou nul est attendu.`);

    if ('error' in found) {
      if (!found.absente || it.creer !== true || !text(it.nom)) return failure(`${found.error}${found.absente ? ` Pour créer une mission, donne nom et creer: true. Missions existantes : ${next.missions.map(x => x.name).join(', ')}.` : ''}`);
      const categorie = text(it.categorie) || 'Mission base';
      if (!CATEGORIES.includes(categorie)) return failure(`catégorie invalide : ${categorie} (${CATEGORIES.join(', ')}).`);
      m = { id: nouvelId('mission', new Set(next.missions.map(x => x.id))), name: text(it.nom), category: categorie, percentages: { architect: 100 }, amount: 0 };
      if (tranchesActives(next)) m.tranche_id = (destination ?? trancheParDefaut(listeTranches(next))).id;
      next.missions.push(m);
      crees.push(m.name);
    } else if (destination && it.copie === true) {
      const racine = found.id.split('__')[0];
      let id = `${racine}__${destination.id}`;
      let n = 2;
      const ids = new Set(next.missions.map(x => x.id));
      while (ids.has(id)) { id = `${racine}__${destination.id}-${n}`; n += 1; }
      m = { ...found, id, tranche_id: destination.id, amount: 0, percentages: { ...found.percentages } };
      next.missions.splice(next.missions.findIndex(x => x.id === found.id) + 1, 0, m);
      crees.push(`${m.name} (copie sur ${destination.label})`);
    } else {
      m = found;
      if (destination) m.tranche_id = destination.id;
    }
    const avant = { montant_ht: m.amount || 0, tranche: trancheDe(m, listeTranches(next)).label };
    if (montant !== undefined && montant !== null) {
      const nouveau = arrondi(montant, precision);
      if ((m.amount || 0) > 0 && Math.abs((m.amount || 0) - nouveau) > 0.004) ecrase = true;
      m.amount = nouveau;
    }
    if (Array.isArray(it.repartition) && it.repartition.length) {
      for (const r of it.repartition) {
        const pct = num(r?.pct);
        const who = text(r?.intervenant);
        if (pct === null || pct < 0 || pct > 100) return failure(`part invalide pour « ${who} » sur « ${m.name} » : un pourcentage de 0 à 100 est attendu.`);
        let cle: string | null = null;
        if (['architecte', 'architect', 'cabinet', 'agence'].includes(norm(who))) cle = 'architect';
        else {
          const direct = intervenants.find(i => i.cle === who || norm(i.nom) === norm(who) || norm(i.role) === norm(who));
          if (direct) cle = direct.cle;
          else {
            const c = await resolve({ contact_id: /^[0-9a-f-]{16,}$/i.test(who) ? who : undefined, nom: who });
            if (c.ambigu) return failure(`plusieurs contacts correspondent à « ${who} » : précise le contact_id.`, { candidats: c.ambigu });
            cle = c.contact_id && intervenants.some(i => i.cle === c.contact_id) ? c.contact_id : null;
          }
        }
        if (!cle) return failure(`« ${who} » n'est pas un intervenant de cette proposition (disponibles : ${intervenants.map(i => `${i.nom} [${i.cle}]`).join(', ')}). Les cotraitants se règlent à l'écran.`);
        m.percentages[cle] = pct;
      }
      const somme = intervenants.reduce((s, i) => s + (i.cle === 'architect' ? (m.percentages.architect ?? 100) : (m.percentages[i.cle] ?? 0)), 0);
      if (Math.abs(somme - 100) > 0.01) return failure(`les parts de « ${m.name} » totalisent ${arrondi(somme)} % au lieu de 100 : donne toutes les parts modifiées dans le même appel.`);
    }
    modifs.push({ mission: m.name, id: m.id, avant, apres: { montant_ht: m.amount || 0, tranche: trancheDe(m, listeTranches(next)).label } });
  }

  if (ecrase && args.confirm !== true) return confirmation({ modifications: modifs.filter(x => x.avant.montant_ht > 0 && x.avant.montant_ht !== x.apres.montant_ht) });
  return done(next, { missions_creees: crees, modifications: modifs }, `Répartition des honoraires de « ${text(proposal.title)} » mise à jour (${modifs.length} mission(s)).`);
}
