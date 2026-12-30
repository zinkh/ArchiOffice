// Calendrier prévisionnel des missions d'une proposition : enchaînement par défaut, phases menées en
// parallèle, tranches, réglages manuels. Module pur (sans navigateur) : lu par l'écran, l'export PDF
// de la proposition et le contrat créé à l'acceptation, y compris côté serveur.
import type { PlanningOverride, ProposalPlanning } from './proposalPlanning';

export interface CalendrierItem {
  id: string;
  mission: string;
  dureeJours: number;
  /** Jour de démarrage depuis le début de la mission (0 = premier jour). */
  debutJours: number;
  /** Id de la mission qui précède, '' pour la première. Vide aussi quand la mission est menée en parallèle. */
  apres: string;
  /** Ids des missions avec lesquelles celle-ci est menée en parallèle (VISA, EXE, OPC). */
  avec: string[];
  /** Tranche de la mission, quand la proposition est découpée en tranches. */
  trancheId?: string;
  /** Tâche ou jalon ajouté au planning, absent de la répartition des honoraires. */
  personnalise?: boolean;
  /** Repère sans durée (dépôt, fin d'instruction...), dessiné en losange. */
  jalon?: boolean;
}

type PhaseMop = 'det' | 'aor' | 'visa' | 'exe' | 'opc';

// Reconnaît une phase par son identifiant, par son sigle (« D.E.T. », « (DET) ») ou,
// à défaut, par son intitulé : les missions d'une proposition sont renommables.
function phaseOf(id: string, designation: string): PhaseMop | null {
  const connues: PhaseMop[] = ['det', 'aor', 'visa', 'exe', 'opc'];
  const parId = id.toLowerCase();
  if ((connues as string[]).includes(parId)) return parId as PhaseMop;
  const sigles = (designation.match(/\b(?:[A-Za-z]\.){2,}|\b[A-Z]{2,5}\b/g) ?? []).map(s => s.replace(/\./g, '').toLowerCase());
  const parSigle = connues.find(p => sigles.includes(p));
  if (parSigle) return parSigle;
  if (/direction de l.ex[ée]cution/i.test(designation)) return 'det';
  if (/op[ée]rations de r[ée]ception/i.test(designation)) return 'aor';
  if (/^visa\b/i.test(designation)) return 'visa';
  if (/ordonnancement/i.test(designation)) return 'opc';
  if (/[ée]tudes? d.ex[ée]cution/i.test(designation)) return 'exe';
  return null;
}

/** Durée par défaut d'une mission, en jours : l'architecte l'ajuste ensuite à la main. */
export const DUREE_MISSION_PAR_DEFAUT_JOURS = 15;

/**
 * Enchaînement par défaut des missions : chacune démarre quand la précédente
 * s'achève (APS après ESQ, APD après APS...), sauf quatre qui se mènent pendant le
 * chantier : le VISA démarre avec la DET, l'EXE est mené en parallèle de la DET et
 * l'OPC en parallèle de la DET et de l'AOR (il court du début de la DET à la fin de
 * l'AOR). Sans DET dans la liste, rien n'est parallèle : tout s'enchaîne.
 */
export function planifierCalendrier(
  missions: Array<{ id: string; designation: string }>,
  duree = DUREE_MISSION_PAR_DEFAUT_JOURS,
  reglages: Record<string, PlanningOverride> = {},
): CalendrierItem[] {
  const phases = missions.map(m => phaseOf(m.id, m.designation));
  const detIndex = phases.indexOf('det');
  const parallele = (phase: PhaseMop | null) => detIndex !== -1 && (phase === 'visa' || phase === 'exe' || phase === 'opc');

  const items: CalendrierItem[] = missions.map(m => ({
    id: 'c_' + m.id, mission: m.designation, dureeJours: reglages[m.id]?.duree ?? duree, debutJours: 0, apres: '', avec: [],
  }));

  // La chaîne : toutes les missions qui ne sont pas menées en parallèle, dans l'ordre de la liste.
  let fin = 0;
  let precedent = '';
  items.forEach((item, i) => {
    if (parallele(phases[i])) return;
    const decale = reglages[missions[i].id]?.debut;
    item.debutJours = decale ?? fin;
    // Une mission décalée à la main ne dépend plus de la précédente.
    item.apres = decale !== undefined ? '' : precedent;
    fin = item.debutJours + item.dureeJours;
    precedent = item.id;
  });

  // Les missions parallèles partent avec la DET ; l'OPC court jusqu'à la fin de l'AOR.
  if (detIndex !== -1) {
    const det = items[detIndex];
    const aorIndex = phases.indexOf('aor');
    items.forEach((item, i) => {
      if (!parallele(phases[i])) return;
      item.debutJours = reglages[missions[i].id]?.debut ?? det.debutJours;
      item.avec = [det.id];
      if (phases[i] === 'opc' && reglages[missions[i].id]?.duree === undefined) {
        const aor = aorIndex !== -1 ? items[aorIndex] : null;
        item.dureeJours = Math.max(det.dureeJours, (aor ? aor.debutJours + aor.dureeJours : det.debutJours + det.dureeJours) - det.debutJours);
        if (aor) item.avec = [det.id, aor.id];
      }
    });
  }
  return items;
}

/**
 * Planning d'une proposition découpée en tranches : chaque tranche s'enchaîne comme un
 * planning complet (phases parallèles comprises), la tranche suivante démarrant à la fin
 * de la précédente (la conditionnelle après la ferme). Un jour de début réglé à la main
 * reste absolu : il n'est jamais décalé. Sans tranches, identique à `planifierCalendrier`.
 */
export function planifierCalendrierParTranches(
  missions: Array<{ id: string; designation: string; trancheId?: string }>,
  tranches: Array<{ id: string; type: 'ferme' | 'conditionnelle' }>,
  duree = DUREE_MISSION_PAR_DEFAUT_JOURS,
  reglages: Record<string, PlanningOverride> = {},
): CalendrierItem[] {
  if (tranches.length <= 1) return planifierCalendrier(missions, duree, reglages);
  const parDefaut = (tranches.find(t => t.type === 'ferme') ?? tranches[0]).id;
  const connues = new Set(tranches.map(t => t.id));
  const resultat: CalendrierItem[] = [];
  let decalage = 0;
  let derniereChaine = '';
  for (const tranche of tranches) {
    const lignes = missions.filter(m => {
      const id = m.trancheId && connues.has(m.trancheId) ? m.trancheId : parDefaut;
      return id === tranche.id;
    });
    if (lignes.length === 0) continue;
    const items = planifierCalendrier(lignes, duree, reglages);
    let fin = decalage;
    items.forEach((item, i) => {
      const manuel = reglages[lignes[i].id]?.debut !== undefined;
      if (!manuel) item.debutJours += decalage;
      // La première mission de la chaîne succède à la dernière de la tranche précédente.
      if (!manuel && item.apres === '' && item.avec.length === 0 && derniereChaine) item.apres = derniereChaine;
      item.trancheId = tranche.id;
      fin = Math.max(fin, item.debutJours + item.dureeJours);
    });
    const chaine = items.filter(i => i.avec.length === 0);
    if (chaine.length > 0) derniereChaine = chaine[chaine.length - 1].id;
    resultat.push(...items);
    decalage = fin;
  }
  return resultat;
}

/**
 * Calendrier complet d'une proposition : les missions des honoraires (enchaînement et réglages), puis
 * les tâches et jalons ajoutés à la main (durée d'instruction...), qui ne dépendent d'aucune mission
 * et ne déplacent jamais celles-ci.
 */
export function planifierProposition(
  missions: Array<{ id: string; designation: string; trancheId?: string }>,
  tranches: Array<{ id: string; type: 'ferme' | 'conditionnelle' }>,
  planning: ProposalPlanning,
  duree = DUREE_MISSION_PAR_DEFAUT_JOURS,
): CalendrierItem[] {
  const items = planifierCalendrierParTranches(missions, tranches, duree, planning.items);
  const ajouts: CalendrierItem[] = planning.custom.map(c => ({
    id: `x_${c.id}`,
    mission: c.nom.trim() || (c.type === 'jalon' ? 'Jalon' : 'Tâche'),
    dureeJours: c.type === 'jalon' ? 0 : c.duree,
    debutJours: c.debut,
    apres: '',
    avec: [],
    personnalise: true,
    jalon: c.type === 'jalon',
  }));
  return [...items, ...ajouts];
}
