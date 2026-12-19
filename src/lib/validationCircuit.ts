// Moteur des circuits de validation (visas d'abord ; factures et situations ensuite, même moteur).
//
// Un circuit est un graphe dessiné par le cabinet (éditeur React Flow) :
//   - un nœud « debut », des nœuds « etape » (qui valide, règle « un » ou « tous », délai),
//     des nœuds « fin » (issue approuvée ou rejetée) ;
//   - des liens ; ceux qui partent d'une étape portent la poignée « approuve » ou « rejete ».
//
// Sémantique, volontairement simple et prévisible :
//   - plusieurs liens « approuve » qui partent d'un même nœud = étapes en PARALLÈLE ;
//   - une étape marquée « jonction » attend que TOUS ses liens entrants (hors rejet) soient
//     parcourus ; sans jonction, le premier lien qui arrive l'active ;
//   - règle « un » : la première décision tranche ; règle « tous » : l'étape est approuvée quand
//     chaque personne désignée a approuvé, un seul rejet la rejette ;
//   - un rejet annule les étapes en cours et suit le lien « rejete » (retour au rédacteur par
//     exemple) ; sans lien « rejete », le circuit s'arrête, rejeté ;
//   - une fin « rejete » arrête tout ; le circuit est approuvé quand une fin « approuve » a été
//     atteinte et qu'il ne reste plus aucune étape en cours.
//
// L'état n'est jamais stocké comme une vérité : il se recalcule en rejouant les décisions sur le
// graphe figé au lancement (calculerEtat). Le serveur garde seulement une copie (statut, étapes
// actives) pour lister « mes validations » sans tout rejouer.
//
// Fichier pur, partagé par le serveur, l'écran et les tests.

export const DOMAINES_VALIDATION = ['visa', 'facture', 'situation'] as const;
export type DomaineValidation = typeof DOMAINES_VALIDATION[number];

export type TypeNoeud = 'debut' | 'etape' | 'fin';
export type Poignee = 'approuve' | 'rejete';
export type Decision = 'approuve' | 'rejete';
export type RegleEtape = 'un' | 'tous';
export type StatutInstance = 'en_cours' | 'approuve' | 'rejete' | 'annule';

export type Assigne =
  | { type: 'personne'; user_id: string; nom?: string }
  | { type: 'role'; role: string };

export interface DonneesEtape {
  libelle: string;
  assignes: Assigne[];
  regle: RegleEtape;
  /** Jours calendaires avant qu'une étape soit en retard (relance). Facultatif. */
  delai_jours?: number | null;
  /** Attendre toutes les branches entrantes (hors rejet) avant de s'activer. */
  jonction?: boolean;
}

export interface DonneesFin { libelle?: string; issue: Decision }
export interface DonneesDebut { libelle?: string }

export interface NoeudCircuit {
  id: string;
  type: TypeNoeud;
  position: { x: number; y: number };
  data: DonneesEtape | DonneesFin | DonneesDebut | Record<string, unknown>;
}

export interface LienCircuit {
  id: string;
  source: string;
  target: string;
  /** Poignée de sortie : « approuve » ou « rejete » pour une étape, null pour le début. */
  sourceHandle?: string | null;
}

export interface GrapheCircuit { nodes: NoeudCircuit[]; edges: LienCircuit[] }

export interface ActionValidation {
  node_id: string;
  user_id: string;
  decision: Decision;
  created_at: string;
  commentaire?: string | null;
}

export interface EtapeActive {
  node_id: string;
  /** Date d'activation (lancement ou décision qui l'a ouverte). */
  depuis: string;
  /** Personnes ayant déjà approuvé (règle « tous »). */
  approuve_par: string[];
}

export interface EtatCircuit {
  statut: StatutInstance;
  actives: EtapeActive[];
  /** Étapes franchies (approuvées) au moins une fois, pour l'affichage. */
  approuvees: string[];
  /** Étapes rejetées au moins une fois. */
  rejetees: string[];
  termine_at: string | null;
}

export const MAX_NOEUDS = 60;
export const MAX_LIENS = 150;
export const MAX_DELAI_JOURS = 365;

export const estDomaine = (v: unknown): v is DomaineValidation =>
  typeof v === 'string' && (DOMAINES_VALIDATION as readonly string[]).includes(v);

export const donneesEtape = (n: NoeudCircuit): DonneesEtape => {
  const d = (n.data ?? {}) as Partial<DonneesEtape>;
  return {
    libelle: typeof d.libelle === 'string' ? d.libelle : '',
    assignes: Array.isArray(d.assignes) ? d.assignes : [],
    regle: d.regle === 'tous' ? 'tous' : 'un',
    delai_jours: typeof d.delai_jours === 'number' ? d.delai_jours : null,
    jonction: !!d.jonction,
  };
};

export const issueFin = (n: NoeudCircuit): Decision =>
  ((n.data ?? {}) as Partial<DonneesFin>).issue === 'rejete' ? 'rejete' : 'approuve';

/** Poignée effective d'un lien : un lien sorti d'une étape sans poignée vaut « approuve ». */
export const poigneeLien = (l: LienCircuit): Poignee => (l.sourceHandle === 'rejete' ? 'rejete' : 'approuve');

// ---------------------------------------------------------------------------
// Validation du graphe
// ---------------------------------------------------------------------------

/**
 * Erreurs bloquantes d'un circuit, en français, prêtes à afficher. Liste vide = circuit utilisable.
 * Refuse aussi une boucle qui ne passe par aucun rejet : elle tournerait sans fin.
 */
export function validerGraphe(g: GrapheCircuit | null | undefined): string[] {
  const erreurs: string[] = [];
  if (!g || !Array.isArray(g.nodes) || !Array.isArray(g.edges)) return ['Le circuit est vide ou mal formé.'];
  if (g.nodes.length > MAX_NOEUDS) erreurs.push(`${MAX_NOEUDS} nœuds au plus.`);
  if (g.edges.length > MAX_LIENS) erreurs.push(`${MAX_LIENS} liens au plus.`);

  const parId = new Map<string, NoeudCircuit>();
  for (const n of g.nodes) {
    if (!n || typeof n.id !== 'string' || !n.id) { erreurs.push('Un nœud n’a pas d’identifiant.'); continue; }
    if (parId.has(n.id)) erreurs.push(`Identifiant de nœud en double : ${n.id}.`);
    if (!['debut', 'etape', 'fin'].includes(n.type)) erreurs.push(`Type de nœud inconnu : ${String(n.type)}.`);
    parId.set(n.id, n);
  }
  const debuts = g.nodes.filter(n => n.type === 'debut');
  if (debuts.length !== 1) erreurs.push('Le circuit doit avoir exactement un début.');
  if (!g.nodes.some(n => n.type === 'fin' && issueFin(n) === 'approuve')) erreurs.push('Le circuit doit avoir au moins une fin « Approuvé ».');
  if (!g.nodes.some(n => n.type === 'etape')) erreurs.push('Le circuit doit avoir au moins une étape.');

  const vus = new Set<string>();
  for (const l of g.edges) {
    if (!l || !parId.has(l.source) || !parId.has(l.target)) { erreurs.push('Un lien relie un nœud qui n’existe pas.'); continue; }
    const cle = `${l.source}|${poigneeLien(l)}|${l.target}`;
    if (vus.has(cle)) erreurs.push('Deux liens identiques relient les mêmes étapes.');
    vus.add(cle);
    const src = parId.get(l.source)!;
    const dst = parId.get(l.target)!;
    if (src.type === 'fin') erreurs.push('Une fin ne peut pas avoir de lien sortant.');
    if (dst.type === 'debut') erreurs.push('Le début ne peut pas avoir de lien entrant.');
    if (l.source === l.target) erreurs.push('Une étape ne peut pas être reliée à elle-même.');
    if (src.type === 'debut' && l.sourceHandle === 'rejete') erreurs.push('Le début n’a pas de sortie « Rejeté ».');
  }

  for (const n of g.nodes) {
    if (n.type !== 'etape') continue;
    const d = donneesEtape(n);
    const nom = d.libelle.trim() || n.id;
    if (!d.libelle.trim()) erreurs.push(`Une étape n’a pas de nom.`);
    if (d.libelle.length > 120) erreurs.push(`Nom d’étape trop long : ${nom.slice(0, 30)}…`);
    if (d.assignes.length === 0) erreurs.push(`L’étape « ${nom} » n’a personne pour valider.`);
    for (const a of d.assignes) {
      const ok = a && ((a.type === 'personne' && typeof a.user_id === 'string' && a.user_id)
        || (a.type === 'role' && typeof a.role === 'string' && a.role.trim()));
      if (!ok) erreurs.push(`L’étape « ${nom} » désigne un valideur invalide.`);
    }
    if (d.delai_jours !== null && d.delai_jours !== undefined
      && (!Number.isInteger(d.delai_jours) || d.delai_jours < 1 || d.delai_jours > MAX_DELAI_JOURS)) {
      erreurs.push(`Délai invalide pour « ${nom} » : de 1 à ${MAX_DELAI_JOURS} jours.`);
    }
    if (!g.edges.some(l => l.source === n.id && poigneeLien(l) === 'approuve')) erreurs.push(`L’étape « ${nom} » n’a pas de suite « Approuvé ».`);
  }
  if (debuts.length === 1 && !g.edges.some(l => l.source === debuts[0].id)) erreurs.push('Le début n’est relié à aucune étape.');
  if (erreurs.length) return dedoublonner(erreurs);

  // Accessibilité depuis le début, et chaque étape doit pouvoir mener à une fin.
  const atteints = parcourir(debuts[0].id, id => g.edges.filter(l => l.source === id).map(l => l.target));
  for (const n of g.nodes) {
    if (!atteints.has(n.id)) erreurs.push(`« ${libelleNoeud(n)} » n’est pas relié au début.`);
  }
  const versFin = new Set<string>();
  for (const f of g.nodes.filter(n => n.type === 'fin')) {
    for (const id of parcourir(f.id, id => g.edges.filter(l => l.target === id).map(l => l.source))) versFin.add(id);
  }
  for (const n of g.nodes) {
    if (n.type === 'etape' && !versFin.has(n.id)) erreurs.push(`« ${libelleNoeud(n)} » ne mène à aucune fin.`);
  }

  // Boucle sans rejet : interdite (le circuit tournerait sans décision possible pour en sortir).
  const avant = g.edges.filter(l => parId.get(l.source)?.type === 'debut' || poigneeLien(l) === 'approuve');
  if (aUnCycle(g.nodes.map(n => n.id), avant)) erreurs.push('Une boucle ne passe par aucun rejet : retirez-la ou faites-la partir d’une sortie « Rejeté ».');

  // Une jonction doit avoir au moins deux liens entrants hors rejet, sinon elle n’attend rien.
  for (const n of g.nodes) {
    if (n.type !== 'etape' || !donneesEtape(n).jonction) continue;
    if (entrantsAvant(g, n.id).length < 2) erreurs.push(`« ${libelleNoeud(n)} » attend toutes les branches mais n’en reçoit qu’une.`);
  }
  return dedoublonner(erreurs);
}

const dedoublonner = (l: string[]) => [...new Set(l)];

export function libelleNoeud(n: NoeudCircuit): string {
  if (n.type === 'debut') return 'Début';
  if (n.type === 'fin') return ((n.data as DonneesFin)?.libelle) || (issueFin(n) === 'rejete' ? 'Rejeté' : 'Approuvé');
  return donneesEtape(n).libelle.trim() || 'Étape';
}

function parcourir(depart: string, voisins: (id: string) => string[]): Set<string> {
  const vus = new Set<string>([depart]);
  const pile = [depart];
  while (pile.length) {
    const id = pile.pop()!;
    for (const v of voisins(id)) if (!vus.has(v)) { vus.add(v); pile.push(v); }
  }
  return vus;
}

function aUnCycle(ids: string[], liens: LienCircuit[]): boolean {
  const etat = new Map<string, 0 | 1 | 2>(ids.map(id => [id, 0]));
  const sorties = new Map<string, string[]>();
  for (const l of liens) sorties.set(l.source, [...(sorties.get(l.source) ?? []), l.target]);
  const visiter = (id: string): boolean => {
    etat.set(id, 1);
    for (const v of sorties.get(id) ?? []) {
      if (etat.get(v) === 1) return true;
      if (etat.get(v) === 0 && visiter(v)) return true;
    }
    etat.set(id, 2);
    return false;
  };
  return ids.some(id => etat.get(id) === 0 && visiter(id));
}

/** Liens entrants d'un nœud hors rejet (ceux qu'une jonction attend). */
function entrantsAvant(g: GrapheCircuit, id: string): LienCircuit[] {
  const types = new Map(g.nodes.map(n => [n.id, n.type]));
  return g.edges.filter(l => l.target === id && (types.get(l.source) === 'debut' || poigneeLien(l) === 'approuve'));
}

// ---------------------------------------------------------------------------
// Exécution : rejouer les décisions
// ---------------------------------------------------------------------------

/**
 * État d'un circuit lancé à `lanceLe`, après les décisions `actions` (dans l'ordre chronologique).
 * `valideurs` : pour chaque étape, les personnes résolues au lancement (règle « tous »).
 * Une décision sur une étape qui n'est pas en cours est ignorée (le serveur la refuse avant).
 */
export function calculerEtat(
  g: GrapheCircuit,
  actions: ActionValidation[],
  lanceLe: string,
  valideurs: Record<string, string[]> = {},
): EtatCircuit {
  const parId = new Map(g.nodes.map(n => [n.id, n]));
  const actives = new Map<string, EtapeActive>();
  const jetons = new Map<string, Set<string>>();
  const approuvees = new Set<string>();
  const rejetees = new Set<string>();
  let statut: StatutInstance = 'en_cours';
  let finAtteinte = false;
  let termineAt: string | null = null;

  const activer = (id: string, at: string, lien: LienCircuit) => {
    const n = parId.get(id);
    if (!n || statut !== 'en_cours') return;
    if (n.type === 'fin') {
      if (issueFin(n) === 'rejete') { statut = 'rejete'; termineAt = at; actives.clear(); jetons.clear(); }
      else finAtteinte = true;
      return;
    }
    if (n.type !== 'etape') return;
    if (donneesEtape(n).jonction) {
      const attendus = entrantsAvant(g, id).map(l => l.id);
      const recus = jetons.get(id) ?? new Set<string>();
      recus.add(lien.id);
      jetons.set(id, recus);
      if (!attendus.every(a => recus.has(a))) return;
      jetons.delete(id);
    }
    if (!actives.has(id)) actives.set(id, { node_id: id, depuis: at, approuve_par: [] });
  };

  const propager = (id: string, poignee: Poignee, at: string) => {
    const n = parId.get(id);
    const sorties = g.edges.filter(l => l.source === id && (n?.type === 'debut' || poigneeLien(l) === poignee));
    for (const l of sorties) activer(l.target, at, l);
  };

  const debut = g.nodes.find(n => n.type === 'debut');
  if (debut) propager(debut.id, 'approuve', lanceLe);

  const triees = [...actions].sort((a, b) => a.created_at.localeCompare(b.created_at));
  for (const a of triees) {
    if (statut !== 'en_cours') break;
    const active = actives.get(a.node_id);
    if (!active) continue;
    const n = parId.get(a.node_id)!;
    if (a.decision === 'rejete') {
      rejetees.add(a.node_id);
      const retour = g.edges.filter(l => l.source === a.node_id && poigneeLien(l) === 'rejete');
      actives.clear();
      jetons.clear();
      finAtteinte = false;
      if (retour.length === 0) { statut = 'rejete'; termineAt = a.created_at; break; }
      propager(a.node_id, 'rejete', a.created_at);
    } else {
      if (!active.approuve_par.includes(a.user_id)) active.approuve_par = [...active.approuve_par, a.user_id];
      const d = donneesEtape(n);
      const requis = valideurs[a.node_id] ?? [];
      const complete = d.regle === 'un' || requis.length === 0 || requis.every(u => active.approuve_par.includes(u));
      if (!complete) continue;
      actives.delete(a.node_id);
      approuvees.add(a.node_id);
      propager(a.node_id, 'approuve', a.created_at);
    }
    if (statut === 'en_cours' && actives.size === 0 && finAtteinte) { statut = 'approuve'; termineAt = a.created_at; }
  }
  if (statut === 'en_cours' && actives.size === 0 && finAtteinte && !termineAt) { statut = 'approuve'; termineAt = lanceLe; }

  return {
    statut,
    actives: [...actives.values()],
    approuvees: [...approuvees],
    rejetees: [...rejetees],
    termine_at: termineAt,
  };
}

/** Personnes qui peuvent décider sur une étape active (règle « tous » : celles qui n'ont pas encore approuvé). */
export function peutDecider(etape: EtapeActive, valideursEtape: string[], regle: RegleEtape, userId: string): boolean {
  if (!valideursEtape.includes(userId)) return false;
  return regle === 'un' || !etape.approuve_par.includes(userId);
}

/** Date limite d'une étape active (null sans délai). */
export function echeanceEtape(etape: EtapeActive, d: DonneesEtape): string | null {
  if (!d.delai_jours) return null;
  const t = Date.parse(etape.depuis);
  if (Number.isNaN(t)) return null;
  return new Date(t + d.delai_jours * 86_400_000).toISOString();
}

export function enRetard(etape: EtapeActive, d: DonneesEtape, maintenant: Date = new Date()): boolean {
  const e = echeanceEtape(etape, d);
  return !!e && Date.parse(e) < maintenant.getTime();
}

/** Résout les valideurs d'une étape d'après les membres du cabinet (rôle tenu dans CE cabinet). */
export function resoudreValideurs(d: DonneesEtape, membres: { user_id: string; role: string | null }[]): string[] {
  const ids = new Set<string>();
  const presents = new Set(membres.map(m => m.user_id));
  for (const a of d.assignes) {
    if (a.type === 'personne' && presents.has(a.user_id)) ids.add(a.user_id);
    if (a.type === 'role') {
      const r = a.role.trim().toLowerCase();
      for (const m of membres) if ((m.role ?? '').trim().toLowerCase() === r) ids.add(m.user_id);
    }
  }
  return [...ids];
}

/** Circuit proposé à la création : rédacteur, vérification, approbation, retour au rédacteur sur rejet. */
export function circuitParDefaut(): GrapheCircuit {
  return {
    nodes: [
      { id: 'debut', type: 'debut', position: { x: 0, y: 0 }, data: {} },
      { id: 'verif', type: 'etape', position: { x: -20, y: 110 }, data: { libelle: 'Vérification', assignes: [], regle: 'un', delai_jours: 5 } },
      { id: 'appro', type: 'etape', position: { x: -20, y: 260 }, data: { libelle: 'Approbation', assignes: [], regle: 'un', delai_jours: 3 } },
      { id: 'fin_ok', type: 'fin', position: { x: 0, y: 410 }, data: { issue: 'approuve' } },
      { id: 'fin_ko', type: 'fin', position: { x: 260, y: 410 }, data: { issue: 'rejete' } },
    ],
    edges: [
      { id: 'e1', source: 'debut', target: 'verif', sourceHandle: null },
      { id: 'e2', source: 'verif', target: 'appro', sourceHandle: 'approuve' },
      { id: 'e3', source: 'verif', target: 'fin_ko', sourceHandle: 'rejete' },
      { id: 'e4', source: 'appro', target: 'fin_ok', sourceHandle: 'approuve' },
      { id: 'e5', source: 'appro', target: 'verif', sourceHandle: 'rejete' },
    ],
  };
}

/** Copie nettoyée d'un graphe venu de l'écran : seuls les champs connus sont gardés. */
export function nettoyerGraphe(g: any): GrapheCircuit {
  const nodes: NoeudCircuit[] = (Array.isArray(g?.nodes) ? g.nodes : []).map((n: any) => {
    const position = { x: Number(n?.position?.x) || 0, y: Number(n?.position?.y) || 0 };
    const type = n?.type as TypeNoeud;
    let data: NoeudCircuit['data'] = {};
    if (type === 'etape') {
      const d = n?.data ?? {};
      data = {
        libelle: String(d.libelle ?? '').slice(0, 200),
        assignes: (Array.isArray(d.assignes) ? d.assignes : []).slice(0, 30).map((a: any) => (a?.type === 'role'
          ? { type: 'role', role: String(a.role ?? '').slice(0, 80) }
          : { type: 'personne', user_id: String(a?.user_id ?? ''), nom: a?.nom ? String(a.nom).slice(0, 120) : undefined })),
        regle: d.regle === 'tous' ? 'tous' : 'un',
        delai_jours: d.delai_jours === null || d.delai_jours === undefined || d.delai_jours === '' ? null : Number(d.delai_jours),
        jonction: !!d.jonction,
      } as DonneesEtape;
    } else if (type === 'fin') {
      data = { issue: n?.data?.issue === 'rejete' ? 'rejete' : 'approuve', libelle: n?.data?.libelle ? String(n.data.libelle).slice(0, 120) : undefined };
    }
    return { id: String(n?.id ?? ''), type, position, data };
  });
  const edges: LienCircuit[] = (Array.isArray(g?.edges) ? g.edges : []).map((l: any) => ({
    id: String(l?.id ?? ''),
    source: String(l?.source ?? ''),
    target: String(l?.target ?? ''),
    sourceHandle: l?.sourceHandle === 'rejete' ? 'rejete' : l?.sourceHandle === 'approuve' ? 'approuve' : null,
  }));
  return { nodes, edges };
}
